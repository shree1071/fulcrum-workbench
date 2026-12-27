// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/shree1071/fulcrum/internal/providers"
	"github.com/shree1071/fulcrum/internal/redact"
)

// slackQAContext carries everything the two-way Slack agent may ground an
// answer on: the incident that owns the thread (if any), the live Docker
// e-commerce probe, and the OKF catalog hits for the question.
type slackQAContext struct {
	Incident *IncidentRecord
	Probe    DockerEcommerceStatus
	Hits     []kbHit
}

type kbHit struct {
	Title string
	Path  string
	Score float64
	Body  string
}

// AnswerSlackQuestion answers a free-form project question asked in Slack.
// Grounding is deterministic first: the live storefront probe and the OKF
// catalog search always run. When a Gemini key is configured the model
// composes the answer from that evidence; otherwise a deterministic summary
// is returned so the bot still answers offline. Secrets are redacted from
// the question before it reaches the model or the catalog.
func (s *Service) AnswerSlackQuestion(ctx context.Context, question string, incident *IncidentRecord) string {
	q := redact.Secrets(strings.TrimSpace(question))
	if q == "" {
		return "Ask me anything about the project — for example `@fulcrum why is checkout failing?` or `what does the KB say about image tag rollouts?`"
	}

	qctx := slackQAContext{Incident: incident}
	qctx.Probe = ProbeDockerEcommerce(ctx)
	if s.catalog != nil {
		if hits, err := s.catalog.SearchScored(q, 3); err == nil {
			for _, h := range hits {
				body := strings.TrimSpace(h.Entry.Body)
				if len(body) > 900 {
					body = body[:900] + "…"
				}
				qctx.Hits = append(qctx.Hits, kbHit{Title: h.Entry.Title, Path: h.Entry.Path, Score: h.Score, Body: body})
			}
		}
	}

	if s.geminiAPIKey() != "" {
		if ans, err := s.answerWithGemini(ctx, q, qctx); err == nil && strings.TrimSpace(ans) != "" {
			return truncateSlackText(ans, 3500)
		} else if s.log != nil && err != nil {
			s.log.Warn("slack QA gemini fallback", "err", err)
		}
	}
	return truncateSlackText(s.deterministicAnswer(q, qctx), 3500)
}

func (s *Service) answerWithGemini(ctx context.Context, question string, qctx slackQAContext) (string, error) {
	var b strings.Builder
	b.WriteString("You are Fulcrum, the Fulcrum SRE agent inside Slack. Answer the engineer's project question concisely (max ~180 words, Slack mrkdwn allowed). Ground every claim in the evidence below; if the evidence does not cover it, say so plainly instead of guessing. Never invent container names, ports, or file paths.\n\n")
	fmt.Fprintf(&b, "Question: %s\n\n", question)
	st := qctx.Probe
	fmt.Fprintf(&b, "Live probe (%s): storefront HTTP %d, healthy=%t, running=%t, fault_mode=%q, error=%q, containers=%d\n",
		st.CheckedAt, st.HTTPStatus, st.Healthy, st.Running, st.FaultMode, st.ErrorDetail, len(st.Containers))
	for _, c := range st.Containers {
		fmt.Fprintf(&b, "- container %s state=%s status=%s ports=%s\n", c.Name, c.State, c.Status, c.Ports)
	}
	if qctx.Incident != nil {
		inc := qctx.Incident
		fmt.Fprintf(&b, "\nThread incident: %s (status=%s verdict=%s confidence=%.2f namespace=%s workload=%s)\n", inc.Title, inc.Status, inc.Verdict, inc.Confidence, inc.Namespace, inc.Workload)
		for _, rc := range inc.RootCauses {
			fmt.Fprintf(&b, "- root cause: %s\n", rc.Summary)
		}
	}
	if len(qctx.Hits) > 0 {
		b.WriteString("\nKB evidence:\n")
		for _, h := range qctx.Hits {
			fmt.Fprintf(&b, "- %s (%s): %s\n", h.Title, h.Path, h.Body)
		}
	} else {
		b.WriteString("\nKB evidence: none matched.\n")
	}

	client := s.newLiveGeminiClient()
	resp, err := client.Complete(ctx, providers.CompletionRequest{
		System:   "You are Fulcrum, a precise SRE assistant answering in Slack. Be brief and evidence-bound.",
		Messages: []providers.Message{{Role: "user", Content: b.String()}},
	})
	if err != nil {
		return "", err
	}
	return resp.Text, nil
}

func (s *Service) deterministicAnswer(question string, qctx slackQAContext) string {
	var b strings.Builder
	st := qctx.Probe
	lower := strings.ToLower(question)

	healthLine := fmt.Sprintf("storefront `%s/api/health` → HTTP %d, healthy=%t, %d container(s) running", defaultStorefront, st.HTTPStatus, st.Healthy, len(st.Containers))
	if st.Running {
		healthLine += fmt.Sprintf(" (%d total)", len(st.Containers))
	}
	if st.ErrorDetail != "" {
		healthLine += fmt.Sprintf(", error: %s", st.ErrorDetail)
	}

	switch {
	case strings.Contains(lower, "status") || strings.Contains(lower, "healthy") || strings.Contains(lower, "health"):
		fmt.Fprintf(&b, "✅ Site status: %s.", healthLine)
	case strings.Contains(lower, "container") || strings.Contains(lower, "docker"):
		fmt.Fprintf(&b, "🐳 Docker: %s.", healthLine)
		for _, c := range st.Containers {
			fmt.Fprintf(&b, "\n• `%s` — %s (%s)", c.Name, c.State, c.Ports)
		}
		if len(st.Containers) == 0 {
			b.WriteString("\nNo `fulcrum-` containers found. Start the demo stack, then ask again.")
		}
	default:
		fmt.Fprintf(&b, "🔎 On it — live probe: %s.", healthLine)
	}

	if qctx.Incident != nil {
		inc := qctx.Incident
		fmt.Fprintf(&b, "\n\n📌 This thread's incident: *%s* — status `%s`, verdict `%s`, confidence %.0f%%.", inc.Title, inc.Status, inc.Verdict, inc.Confidence*100)
		for _, rc := range inc.RootCauses {
			fmt.Fprintf(&b, "\n• Root cause: %s", rc.Summary)
		}
		if len(inc.RootCauses) == 0 && inc.Verdict != "" {
			fmt.Fprintf(&b, "\n• Verdict: %s", inc.Verdict)
		}
	}

	if len(qctx.Hits) > 0 {
		b.WriteString("\n\n📚 From the KB:")
		for _, h := range qctx.Hits {
			fmt.Fprintf(&b, "\n• *%s* (`%s`)", h.Title, h.Path)
			if h.Body != "" {
				first := strings.SplitN(h.Body, "\n", 2)[0]
				fmt.Fprintf(&b, " — %s", truncateSlackText(strings.TrimSpace(first), 180))
			}
		}
	}

	b.WriteString("\n\n_(Offline replay mode: set `GEMINI_API_KEY` for model-composed answers. Ask about status, containers, incidents, or anything in the KB.)_")
	return b.String()
}

// recordSlackQA appends a Q&A exchange to the incident's thread mirror so the
// dashboard shows the same conversation Slack does.
func (s *Service) recordSlackQA(incidentID, user, question, answer string) {
	if incidentID == "" {
		return
	}
	now := time.Now().UTC().Format(time.RFC3339)
	s.mu.Lock()
	rec, ok := s.incidents[incidentID]
	if !ok || rec.SlackCard == nil {
		s.mu.Unlock()
		return
	}
	if question != "" {
		rec.SlackCard.ThreadReplies = append(rec.SlackCard.ThreadReplies,
			SlackThreadReply{ID: newRandID("msg"), Author: user, Role: "engineer", Text: redact.Secrets(question), Timestamp: now})
	}
	rec.SlackCard.ThreadReplies = append(rec.SlackCard.ThreadReplies,
		SlackThreadReply{ID: newRandID("msg"), Author: "Fulcrum", Role: "fulcrum", Text: redact.Secrets(answer), Timestamp: now})
	updated := cloneIncident(rec)
	s.mu.Unlock()
	s.emit("slack_updated", incidentID, updated)
}

func truncateSlackText(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max-1] + "…"
}

// stripSlackMention removes a leading <@BOTID> mention token (and a bare
// @fulcrum/@fulcrum word) so the remainder reads as the bare question.
func stripSlackMention(text string) string {
	t := strings.TrimSpace(text)
	if strings.HasPrefix(t, "<@") {
		if end := strings.Index(t, ">"); end >= 0 {
			t = strings.TrimSpace(t[end+1:])
		}
	}
	lower := strings.ToLower(t)
	for _, m := range []string{"@fulcrum", "@fulcrum"} {
		if strings.HasPrefix(lower, m) {
			t = strings.TrimSpace(t[len(m):])
			break
		}
	}
	return strings.TrimSpace(t)
}
