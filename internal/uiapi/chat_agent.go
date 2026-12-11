// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/shree1071/fulcrum/internal/mcp"
	"github.com/shree1071/fulcrum/internal/providers"
	"github.com/shree1071/fulcrum/internal/redact"
)

// ChatAgentRequest is one user turn in the workbench chat. The agent answers by
// calling tools (logs, metrics, pod status, KB, GitOps, MCP) and then composing
// a final answer from what those tools actually returned.
type ChatAgentRequest struct {
	Message   string `json:"message"`
	Namespace string `json:"namespace"`
	Workload  string `json:"workload"`
	Provider  string `json:"provider"`
	Mode      string `json:"mode"` // agent | ask
}

// ChatAgentResult is the completed turn: the answer text plus every tool call
// the agent made, in order, so the UI can render the tool trace.
type ChatAgentResult struct {
	ID        string      `json:"id"`
	Question  string      `json:"question"`
	Answer    string      `json:"answer"`
	Steps     []ToolEvent `json:"steps"`
	Model     string      `json:"model"`
	Mode      string      `json:"mode"`
	Status    string      `json:"status"` // completed | failed
	Error     string      `json:"error,omitempty"`
	StartedAt string      `json:"started_at"`
	DurationMs int64      `json:"duration_ms"`
}

const chatAgentSystem = `You are Lory, Fulcrum's SRE agent. You answer infrastructure questions by CALLING TOOLS, not by guessing.

Rules:
- Use the tools to inspect logs, metrics, pod status, events, GitOps changes, and the knowledge base before answering.
- Never invent log lines, metric values, resource names, or errors. If a tool returns nothing, say so and try another tool.
- Prefer read-only tools. You cannot mutate infrastructure from this chat.
- Keep the final answer concise and cite the tool output that supports each claim.
- If the question is outside infrastructure, answer directly without tools.
- Be economical with tool calls: pick the one or two tools most likely to answer the question first, then stop and answer. Do not repeat a call that already returned the same result.
- kb_get requires an exact path returned by kb_search. Never guess a KB path; if kb_search returns no hits, say the KB has no matching entry.
- The live telemetry tools (pod_status, query_logs, query_metrics, kube_events, network_drops) describe the local Docker demo stack, not a Kubernetes cluster. If the question is about a Kubernetes namespace/workload that is not the demo stack, say the live tools do not cover it and answer from GitOps/KB evidence instead.
- Only when an engineer explicitly asks to send, open, or create a GitHub PR for an incident (e.g. "send a pr"), call send_github_pr and include the returned live GitHub PR URL.`

const chatAgentMaxSteps = 8

// chatTool is the subset of investigate.Tool the chat agent needs.
type chatTool interface {
	Name() string
	Description() string
	Schema() string
	Call(ctx context.Context, args string) (string, error)
}

// ChatTools returns the read-only tools the chat agent may call. It combines
// the built-in MCP tools (KB, GitOps, incidents), any enabled external MCP
// tools, and the live Docker telemetry tools when the demo stack is present.
//
// The lock is released before calling enabledExternalMCPTools: that method takes
// its own RLock, and Go's RWMutex deadlocks when a goroutine re-RLocks while a
// writer is queued behind the first read lock.
func (s *Service) ChatTools() []chatTool {
	s.mu.RLock()
	var tools []chatTool
	if srv, ok := s.mcpConns["fulcrum-local"]; ok {
		names := make([]string, 0, len(srv.localTools))
		for name := range srv.localTools {
			names = append(names, name)
		}
		for _, name := range names {
			t := srv.localTools[name]
			tools = append(tools, mcpToolAdapter{tool: t})
		}
	}
	hasGH := s.githubForge != nil
	s.mu.RUnlock()

	for _, t := range s.enabledExternalMCPTools() {
		tools = append(tools, t)
	}
	tools = append(tools, dockerChatTools(s)...)
	tools = append(tools, runbookSearchTool{svc: s})
	if hasGH {
		tools = append(tools, sendGitHubPRTool{svc: s})
	}
	return tools
}

// dockerChatTools exposes the same live Docker telemetry tools the investigation
// loop uses for the demo stack: container status, logs, health metrics, inspect
// events, network probe, and recent GitOps/runtime changes. Without these the
// chat agent can only answer from the KB and GitOps fixtures, which makes
// "why is checkoutservice crash-looping?" unanswerable from live evidence.
func dockerChatTools(svc *Service) []chatTool {
	descs := map[string]string{
		"what_changed":  "Show recent GitHub commits, unified code diffs, and live health for the demo stack.",
		"pod_status":    "List the demo stack's containers with image, status, state, and ports.",
		"kube_events":   "Inspect the demo containers' state: status, exit code, OOMKilled, restart count.",
		"query_metrics": "Probe the storefront /api/health endpoint and report HTTP status and fault mode.",
		"query_logs":    "Read recent logs from the checkout-api, storefront, and redis containers.",
		"network_drops": "Probe storefront-to-checkout-api connectivity and report HTTP status and fault mode.",
	}
	order := []string{"what_changed", "pod_status", "kube_events", "query_metrics", "query_logs", "network_drops"}
	tools := make([]chatTool, 0, len(order))
	for _, name := range order {
		tools = append(tools, dockerLiveTool{
			svc:      svc,
			name:     name,
			desc:     descs[name],
			// These tools only see the local Docker demo stack. When Docker is
			// not running (or the stack is not deployed) say so explicitly —
			// "no records returned" reads as "the workload is healthy/empty"
			// and sends the model down the wrong path.
			fallback: "(no local Docker demo stack detected: Docker is not running or the fulcrum-* containers are not deployed on this host)",
			workload: "checkout-api",
		})
	}
	return tools
}

// mcpToolAdapter adapts an mcp.Tool (Handler-based) to the chatTool interface.
type mcpToolAdapter struct {
	tool mcp.Tool
}

func (a mcpToolAdapter) Name() string        { return a.tool.Name }
func (a mcpToolAdapter) Description() string { return a.tool.Description }
func (a mcpToolAdapter) Schema() string      { return string(a.tool.InputSchema) }
func (a mcpToolAdapter) Call(ctx context.Context, args string) (string, error) {
	return a.tool.Handler(ctx, json.RawMessage(args))
}

// RunChatAgent executes one chat turn: model -> tool calls -> model -> ... until
// the model answers without calling a tool or the step budget is exhausted.
func (s *Service) RunChatAgent(ctx context.Context, req ChatAgentRequest) (*ChatAgentResult, error) {
	started := time.Now()
	res := &ChatAgentResult{
		ID:        newRandID("chat"),
		Question:  strings.TrimSpace(req.Message),
		Model:     s.geminiModel,
		Mode:      req.Mode,
		Status:    "completed",
		StartedAt: started.UTC().Format(time.RFC3339),
		Steps:     []ToolEvent{},
	}
	if res.Question == "" {
		return nil, fmt.Errorf("message is required")
	}

	if s.geminiAPIKey() == "" && !s.hasChatModelOverride() {
		res.Status = "failed"
		res.Error = "GEMINI_API_KEY is not set, so the chat agent cannot call the model. Add it to .env and restart the workbench."
		res.DurationMs = time.Since(started).Milliseconds()
		return res, nil
	}

	model := s.chatModelOrLive()
	tools := s.ChatTools()
	byName := make(map[string]chatTool, len(tools))
	specs := make([]providers.ToolSpec, 0, len(tools))
	for _, t := range tools {
		if req.Mode == "ask" && t.Name() == "send_github_pr" {
			continue
		}
		byName[t.Name()] = t
		specs = append(specs, providers.ToolSpec{
			Name:        t.Name(),
			Description: t.Description(),
			Schema:      t.Schema(),
		})
	}

	system := chatAgentSystem
	if req.Namespace != "" || req.Workload != "" {
		system += fmt.Sprintf("\n\nCurrent target: namespace=%q workload=%q provider=%q.", req.Namespace, req.Workload, req.Provider)
	}
	if req.Mode == "ask" {
		system += "\n\nAsk mode: answer read-only questions only. Do not propose mutations."
	}

	messages := []providers.Message{{Role: "user", Content: res.Question}}
	step := 0
	for step < chatAgentMaxSteps {
		resp, err := model.Complete(ctx, providers.CompletionRequest{
			System:   system,
			Messages: messages,
			Tools:    specs,
		})
		if err != nil {
			res.Status = "failed"
			res.Error = redact.Secrets(err.Error())
			res.DurationMs = time.Since(started).Milliseconds()
			return res, nil
		}
		if len(resp.ToolCalls) == 0 {
			res.Answer = strings.TrimSpace(resp.Text)
			if res.Answer == "" {
				res.Answer = "I couldn't find an answer from the available tools."
			}
			res.DurationMs = time.Since(started).Milliseconds()
			return res, nil
		}

		messages = append(messages, providers.Message{
			Role:      "assistant",
			Content:   resp.Text,
			ToolCalls: resp.ToolCalls,
			Opaque:    resp.Opaque,
		})

		for _, call := range resp.ToolCalls {
			step++
			tool, ok := byName[call.Name]
			start := time.Now()
			var output string
			var callErr error
			if !ok {
				callErr = fmt.Errorf("tool %q is not available", call.Name)
			} else {
				output, callErr = tool.Call(ctx, call.Args)
			}
			ev := ToolEvent{
				Step:       step,
				EvidenceID: fmt.Sprintf("EV-%03d", step),
				Tool:       call.Name,
				Args:       redact.Secrets(call.Args),
				Output:     redact.Secrets(output),
				DurationMs: time.Since(start).Milliseconds(),
				Timestamp:  time.Now().UTC(),
			}
			if callErr != nil {
				ev.Error = redact.Secrets(callErr.Error())
			}
			res.Steps = append(res.Steps, ev)
			s.emit("chat_tool_step", res.ID, ev)

			toolResult := output
			if callErr != nil {
				toolResult = "error: " + callErr.Error()
			}
			messages = append(messages, providers.Message{
				Role:       "tool",
				Content:    toolResult,
				ToolCallID: call.ID,
			})
		}
	}

	// Step budget exhausted. Give the model one final, tool-free turn to compose
// an answer from the evidence it already gathered, rather than returning a
// canned sentence that discards everything the tools returned.
res.Answer = summarizeChatEvidence(ctx, model, system, messages, res.Steps)
	res.DurationMs = time.Since(started).Milliseconds()
	return res, nil
}

// summarizeChatEvidence asks the model for a final answer with tools disabled.
// If that call fails, fall back to a deterministic digest of the tool trace so
// the user still gets the evidence instead of a dead end.
func summarizeChatEvidence(ctx context.Context, model providers.ModelProvider, system string, messages []providers.Message, steps []ToolEvent) string {
	messages = append(messages, providers.Message{
		Role:    "user",
		Content: "Stop calling tools. Using only the tool results above, answer my original question now. If the evidence is insufficient, say exactly what is missing.",
	})
	if resp, err := model.Complete(ctx, providers.CompletionRequest{System: system, Messages: messages}); err == nil {
		if answer := strings.TrimSpace(resp.Text); answer != "" {
			return answer
		}
	}

	var b strings.Builder
	b.WriteString("I reached the tool-call limit before finishing. Here is what the tools returned:\n")
	for _, st := range steps {
		fmt.Fprintf(&b, "\n- %s", st.Tool)
		if st.Error != "" {
			fmt.Fprintf(&b, " (error: %s)", st.Error)
			continue
		}
		out := strings.TrimSpace(st.Output)
		if out == "" {
			out = "(no output)"
		}
		if len(out) > 400 {
			out = out[:400] + "…"
		}
		fmt.Fprintf(&b, ": %s", out)
	}
	return b.String()
}

