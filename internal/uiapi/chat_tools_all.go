// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/shree1071/fulcrum/internal/httpx"
	"github.com/shree1071/fulcrum/internal/providers"
	"github.com/shree1071/fulcrum/internal/redact"
)

// workbenchChatTools returns integration and live cluster tools for Lory:
// Slack posting/reading, GitHub PR listing, live Kubernetes cluster status,
// and connector visibility.
func workbenchChatTools(svc *Service) []chatTool {
	return []chatTool{
		slackPostMessageTool{svc: svc},
		slackReadChannelTool{svc: svc},
		githubListPRsTool{svc: svc},
		k8sClusterStatusTool{},
		listConnectorsTool{svc: svc},
	}
}

type slackPostMessageTool struct {
	svc *Service
}

func (t slackPostMessageTool) Name() string { return "slack_post_message" }
func (t slackPostMessageTool) Description() string {
	return "Post a status update message directly to the configured Slack channel (or thread) when an engineer explicitly asks to update or notify the Slack team. Never fabricates delivery if Slack credentials are missing."
}
func (t slackPostMessageTool) Schema() string {
	return `{"type":"object","properties":{"text":{"type":"string","description":"Concise Slack update message (secrets are automatically redacted)"},"channel":{"type":"string","description":"Optional Slack channel ID/name (defaults to SLACK_CHANNEL)"},"thread_ts":{"type":"string","description":"Optional Slack thread timestamp to reply in"}},"required":["text"]}`
}
func (t slackPostMessageTool) Call(ctx context.Context, rawArgs string) (string, error) {
	var in struct {
		Text     string `json:"text"`
		Channel  string `json:"channel"`
		ThreadTS string `json:"thread_ts"`
	}
	if err := json.Unmarshal([]byte(rawArgs), &in); err != nil {
		return "", fmt.Errorf("parse slack_post_message args: %w", err)
	}
	text := strings.TrimSpace(redact.Secrets(in.Text))
	if text == "" {
		return "", fmt.Errorf("text is required")
	}

	botToken := strings.TrimSpace(os.Getenv("SLACK_BOT_TOKEN"))
	webhookURL := strings.TrimSpace(os.Getenv("SLACK_WEBHOOK_URL"))
	channel := strings.TrimSpace(in.Channel)
	if channel == "" {
		channel = strings.TrimSpace(os.Getenv("SLACK_CHANNEL"))
	}

	if botToken != "" && channel != "" {
		payload := map[string]any{
			"channel": channel,
			"text":    text,
		}
		if ts := strings.TrimSpace(in.ThreadTS); ts != "" {
			payload["thread_ts"] = ts
		}
		if err := slackPostJSON(ctx, botToken, "chat.postMessage", payload); err != nil {
			t.svc.audit.Record("lory", "slack_post_message", channel, "failed", err.Error())
			return "", err
		}
		t.svc.audit.Record("lory", "slack_post_message", channel, "sent", trimRunes(text, 80))
		out, _ := json.Marshal(map[string]any{
			"status":    "sent",
			"transport": "slack_bot_api",
			"channel":   channel,
			"thread_ts": strings.TrimSpace(in.ThreadTS),
			"text":      text,
		})
		return string(out), nil
	}

	if webhookURL != "" {
		body, _ := json.Marshal(map[string]string{"text": text})
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, webhookURL, bytes.NewReader(body))
		if err != nil {
			return "", err
		}
		req.Header.Set("Content-Type", "application/json")
		resp, err := httpx.SecureClient(10 * time.Second).Do(req)
		if err != nil {
			t.svc.audit.Record("lory", "slack_post_message", "webhook", "failed", httpx.SanitizeURLError(err).Error())
			return "", httpx.SanitizeURLError(err)
		}
		defer func() { httpx.Drain(resp.Body); _ = resp.Body.Close() }()
		if resp.StatusCode/100 != 2 {
			err := fmt.Errorf("slack webhook returned HTTP %d", resp.StatusCode)
			t.svc.audit.Record("lory", "slack_post_message", "webhook", "failed", err.Error())
			return "", err
		}
		target := nonEmpty(channel, "configured-webhook")
		t.svc.audit.Record("lory", "slack_post_message", target, "sent", trimRunes(text, 80))
		out, _ := json.Marshal(map[string]any{
			"status":    "sent",
			"transport": "slack_webhook",
			"channel":   target,
			"text":      text,
		})
		return string(out), nil
	}

	t.svc.audit.Record("lory", "slack_post_message", nonEmpty(channel, "slack"), "blocked", "slack credentials not configured")
	out, _ := json.Marshal(map[string]any{
		"status":  "not_configured",
		"message": "Slack delivery is not configured on this workbench server. Set SLACK_BOT_TOKEN + SLACK_CHANNEL (or SLACK_WEBHOOK_URL) and restart the workbench to enable live posting.",
		"draft":   text,
	})
	return string(out), nil
}

type slackReadChannelTool struct {
	svc *Service
}

func (t slackReadChannelTool) Name() string { return "slack_read_channel" }
func (t slackReadChannelTool) Description() string {
	return "Read recent messages from the configured Slack channel (live history when SLACK_BOT_TOKEN and SLACK_CHANNEL are set, otherwise local incident Slack cards and thread replies)."
}
func (t slackReadChannelTool) Schema() string {
	return `{"type":"object","properties":{"limit":{"type":"integer","description":"Maximum messages to return (default 15)"}}}`
}
func (t slackReadChannelTool) Call(ctx context.Context, rawArgs string) (string, error) {
	var in struct {
		Limit int `json:"limit"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &in)
	if in.Limit <= 0 {
		in.Limit = 15
	}
	snap := t.svc.GetSlackActivity(ctx)
	msgs := snap.Messages
	if len(msgs) > in.Limit {
		msgs = msgs[:in.Limit]
	}
	out, _ := json.MarshalIndent(map[string]any{
		"channel":    snap.Channel,
		"slack_live": snap.SlackLive,
		"count":      len(msgs),
		"messages":   msgs,
	}, "", "  ")
	return string(out), nil
}

type githubListPRsTool struct {
	svc *Service
}

func (t githubListPRsTool) Name() string { return "github_list_prs" }
func (t githubListPRsTool) Description() string {
	return "List recent GitHub Pull Requests on the connected Fulcrum repository (open, merged, or closed)."
}
func (t githubListPRsTool) Schema() string {
	return `{"type":"object","properties":{"limit":{"type":"integer","description":"Maximum pull requests to return (default 10)"}}}`
}
func (t githubListPRsTool) Call(ctx context.Context, rawArgs string) (string, error) {
	var in struct {
		Limit int `json:"limit"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &in)
	if in.Limit <= 0 {
		in.Limit = 10
	}
	snap := t.svc.GetSlackActivity(ctx)
	prs := snap.PullRequests
	if len(prs) > in.Limit {
		prs = prs[:in.Limit]
	}
	out, _ := json.MarshalIndent(map[string]any{
		"github_repo":   snap.GitHubRepo,
		"count":         len(prs),
		"pull_requests": prs,
	}, "", "  ")
	return string(out), nil
}

type k8sClusterStatusTool struct{}

func (t k8sClusterStatusTool) Name() string { return "k8s_cluster_status" }
func (t k8sClusterStatusTool) Description() string {
	return "Inspect the live Kubernetes namespace configured on the workbench (deployments readiness, pod restarts, active Chaos Mesh experiments, dependency edges, and recent frontend HTTP logs/p95)."
}
func (t k8sClusterStatusTool) Schema() string {
	return `{"type":"object","properties":{}}`
}
func (t k8sClusterStatusTool) Call(ctx context.Context, _ string) (string, error) {
	c, err := liveCluster(ctx)
	if err != nil {
		return "", err
	}
	chaosItems, _ := liveActiveChaos(ctx)
	out, _ := json.MarshalIndent(map[string]any{
		"cluster":      c.Label,
		"health":       c.Snapshot.Health,
		"runtime":      c.Snapshot.Runtime,
		"active_chaos": chaosItems,
		"http":         c.Snapshot.HTTP,
		"impact":       c.Snapshot.Impact,
		"evidence":     c.Snapshot.Evidence,
		"edges":        c.Graph.Edges,
		"checked":      c.Snapshot.Checked,
	}, "", "  ")
	return string(out), nil
}

func (s *Service) recordChatInvestigation(req ChatAgentRequest, res *ChatAgentResult) {
	if res == nil || len(res.Steps) == 0 {
		return
	}
	hasDiag := false
	evidence := make([]string, 0, len(res.Steps))
	for _, st := range res.Steps {
		if st.Error != "" {
			continue
		}
		switch st.Tool {
		case "k8s_cluster_status", "prometheus_alerts", "prometheus_query_range", "prometheus_query", "grafana_dashboards", "grafana_dashboard_queries", "query_logs", "pod_status", "what_changed", "kube_events", "network_drops":
			hasDiag = true
		}
		if st.Output != "" && len(evidence) < 6 {
			if strings.Contains(st.Output, `"metric_snapshot"`) {
				var ms struct {
					Title      string `json:"title"`
					Summary    string `json:"summary"`
					GrafanaURL string `json:"grafana_url"`
				}
				if json.Unmarshal([]byte(st.Output), &ms) == nil && ms.Title != "" {
					line := fmt.Sprintf("[%s] %s: %s", st.EvidenceID, ms.Title, ms.Summary)
					if ms.GrafanaURL != "" {
						line += " (" + ms.GrafanaURL + ")"
					}
					evidence = append(evidence, line)
					continue
				}
			}
			first := strings.SplitN(strings.TrimSpace(st.Output), "\n", 2)[0]
			evidence = append(evidence, fmt.Sprintf("[%s] %s: %s", st.EvidenceID, st.Tool, truncateText(first, 140)))
		}
	}
	if !hasDiag {
		return
	}

	headline := extractChatHeadline(res.Answer, res.Question)
	ns := nonEmpty(strings.TrimSpace(req.Namespace), strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_NAMESPACE")))
	if ns == "" {
		ns = "boutique"
	}
	wl := nonEmpty(strings.TrimSpace(req.Workload), guessWorkloadFromText(res.Answer+" "+res.Question))
	if wl == "" {
		wl = "frontend"
	}
	now := time.Now().UTC().Format(time.RFC3339)
	rec := &IncidentRecord{
		ID:          newRandID("inc-lory"),
		Title:       headline,
		AlertName:   "LoryInvestigation",
		Severity:    "high",
		Environment: "live",
		Namespace:   ns,
		Workload:    wl,
		TriggerKey:  fmt.Sprintf("%s/%s/%s", ns, wl, slugify(headline)),
		Status:      "completed",
		Mode:        "live_gemini",
		Model:       res.Model,
		StartedAt:   res.StartedAt,
		CompletedAt: now,
		DurationMs:  res.DurationMs,
		Verified:    true,
		Confidence:  0.85,
		Verdict:     string(providers.VerdictActionRequired),
		RootCauses: []HypothesisView{{
			Summary:         headline,
			Confidence:      0.85,
			Evidence:        evidence,
			SuggestedAction: fmt.Sprintf("Inspect %s/%s and apply reversible fix after human review", ns, wl),
			Reversible:      true,
		}},
		RuledOut:        []string{},
		DataGaps:        []string{},
		Unresolved:      []string{},
		Steps:           append([]ToolEvent(nil), res.Steps...),
		Actions:         []ActionView{},
		DiagnosisReview: DiagnosisReview{Status: DiagnosisPending},
	}

	s.mu.Lock()
	s.lastChatInc = rec
	s.mu.Unlock()
}

func extractChatHeadline(answer, fallback string) string {
	lines := strings.Split(answer, "\n")
	for i, ln := range lines {
		t := strings.TrimSpace(ln)
		if strings.HasPrefix(t, "**") && strings.HasSuffix(t, "**") && len(t) > 6 && !strings.Contains(strings.ToLower(t), "confidence:") && !strings.HasPrefix(strings.ToLower(t), "**problem:") {
			return strings.Trim(t, "* ")
		}
		if i > 0 && strings.Contains(strings.ToLower(lines[i-1]), "working theory") && t != "" && !strings.HasPrefix(t, "#") && !strings.Contains(strings.ToLower(t), "confidence:") {
			return truncateText(strings.Trim(t, "* "), 90)
		}
	}
	return truncateText(strings.TrimSpace(fallback), 90)
}

func guessWorkloadFromText(text string) string {
	low := strings.ToLower(text)
	for _, svc := range []string{"frontend", "redis-cart", "checkoutservice", "paymentservice", "cartservice", "currencyservice", "shippingservice", "productcatalogservice"} {
		if strings.Contains(low, svc) {
			return svc
		}
	}
	return ""
}

type listConnectorsTool struct {
	svc *Service
}

func (t listConnectorsTool) Name() string { return "list_connectors" }
func (t listConnectorsTool) Description() string {
	return "List the live connection status of all Fulcrum integrations (Gemini, Prometheus, Grafana, Kubernetes, GitHub, Slack, Composio, and MCP servers)."
}
func (t listConnectorsTool) Schema() string {
	return `{"type":"object","properties":{}}`
}
func (t listConnectorsTool) Call(_ context.Context, _ string) (string, error) {
	conns, srvs := t.svc.ListConnectors()
	type connSummary struct {
		ID     string `json:"id"`
		Name   string `json:"name"`
		Status string `json:"status"`
		Detail string `json:"detail"`
	}
	rows := make([]connSummary, 0, len(conns))
	for _, c := range conns {
		if c.Status == "connected" || c.Status == "simulated" || c.ID == "slack" || c.ID == "github" || c.ID == "grafana" || c.ID == "kubectl" || c.ID == "composio" {
			rows = append(rows, connSummary{ID: c.ID, Name: c.Name, Status: c.Status, Detail: c.Detail})
		}
	}
	out, _ := json.MarshalIndent(map[string]any{
		"connectors":  rows,
		"mcp_servers": len(srvs),
	}, "", "  ")
	return string(out), nil
}
