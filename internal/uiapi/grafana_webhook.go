// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

// GrafanaWebhookPayload matches Grafana Unified Alerting / Alertmanager webhook JSON.
type GrafanaWebhookPayload struct {
	Status       string            `json:"status"` // firing | resolved
	State        string            `json:"state"`  // alerting | ok | pending
	Title        string            `json:"title"`
	Message      string            `json:"message"`
	CommonLabels map[string]string `json:"commonLabels"`
	Alerts       []GrafanaAlert    `json:"alerts"`
}

// GrafanaAlert represents one alert instance inside a Grafana webhook payload.
type GrafanaAlert struct {
	Status      string            `json:"status"` // firing | resolved
	Labels      map[string]string `json:"labels"`
	Annotations map[string]string `json:"annotations"`
	Fingerprint string            `json:"fingerprint"`
	StartsAt    string            `json:"startsAt"`
	EndsAt      string            `json:"endsAt"`
}

// GrafanaWebhookEvent records one processed webhook decision for live UI transparency.
type GrafanaWebhookEvent struct {
	Timestamp   string  `json:"timestamp"`
	Fingerprint string  `json:"fingerprint"`
	AlertName   string  `json:"alert_name"`
	Workload    string  `json:"workload"`
	Namespace   string  `json:"namespace"`
	Status      string  `json:"status"` // firing | resolved
	Action      string  `json:"action"` // opened | correlated | auto_resolved | ignored
	IncidentID  string  `json:"incident_id,omitempty"`
	Score       float64 `json:"score,omitempty"`
	Breakdown   string  `json:"breakdown,omitempty"`
	LLMSkipped  bool    `json:"llm_skipped"`
}

// GrafanaWebhookStats exposes live counters and recent events on the Monitors page.
type GrafanaWebhookStats struct {
	WebhookURL string                `json:"webhook_url"`
	Received   int                   `json:"received"`
	Opened     int                   `json:"opened"`
	Correlated int                   `json:"correlated"`
	Resolved   int                   `json:"resolved"`
	LLMSkipped int                   `json:"llm_skipped"`
	Events     []GrafanaWebhookEvent `json:"events"`
}

type webhookState struct {
	mu           sync.Mutex
	stats        GrafanaWebhookStats
	byFingerprit map[string]string // fingerprint -> incident ID
}

func newWebhookState() *webhookState {
	return &webhookState{
		stats: GrafanaWebhookStats{
			WebhookURL: "http://127.0.0.1:8080/api/webhooks/grafana",
			Events:     []GrafanaWebhookEvent{},
		},
		byFingerprit: map[string]string{},
	}
}

var (
	boutiqueNeighbors = map[string][]string{
		"frontend":       {"checkout", "recommendation", "catalog", "currency"},
		"checkout":       {"frontend", "cart", "payment", "shipping", "currency", "catalog"},
		"catalog":        {"frontend", "recommendation", "checkout", "currency"},
		"cart":           {"checkout", "inventory"},
		"payment":        {"checkout"},
		"shipping":       {"checkout"},
		"recommendation": {"frontend", "catalog"},
		"currency":       {"checkout", "catalog", "frontend"},
		"inventory":      {"cart"},
	}
)

// correlationScore computes Aurora's weighted correlation score:
// 0.5 * topology + 0.3 * time_window(5m) + 0.2 * similarity (threshold >= 0.6).
func correlationScore(aWorkload, aAlert string, aTime time.Time, inc *IncidentRecord) (score float64, breakdown string) {
	if inc == nil {
		return 0, ""
	}
	aNode := boutiqueDeploymentToNode(aWorkload)
	bNode := boutiqueDeploymentToNode(inc.Workload)
	topo := 0.0
	if aNode == bNode {
		topo = 1.0
	} else {
		for _, n := range boutiqueNeighbors[aNode] {
			if n == bNode {
				topo = 0.8
				break
			}
		}
	}

	timeScore := 0.0
	if t, err := time.Parse(time.RFC3339, inc.StartedAt); err == nil {
		diff := aTime.Sub(t)
		if diff < 0 {
			diff = -diff
		}
		if diff <= 5*time.Minute {
			timeScore = 1.0 - float64(diff)/(5*float64(time.Minute))
			if timeScore < 0.2 {
				timeScore = 0.2
			}
		}
	} else {
		timeScore = 0.5
	}

	sim := 0.0
	la := strings.ToLower(aAlert)
	lb := strings.ToLower(inc.AlertName + " " + inc.Title)
	if la != "" && (strings.Contains(lb, la) || strings.Contains(la, strings.ToLower(inc.AlertName))) {
		sim = 1.0
	} else if aNode == bNode {
		sim = 0.6
	}

	score = 0.5*topo + 0.3*timeScore + 0.2*sim
	breakdown = fmt.Sprintf("topo=%.2f×0.5 + time=%.2f×0.3 + sim=%.2f×0.2", topo, timeScore, sim)
	return score, breakdown
}

func alertFingerprint(a GrafanaAlert, alertName, ns, workload string) string {
	if fp := strings.TrimSpace(a.Fingerprint); fp != "" {
		return fp
	}
	sum := sha256.Sum256([]byte(strings.ToLower(alertName + "|" + ns + "|" + workload)))
	return hex.EncodeToString(sum[:6])
}

func (s *Service) ensureWebhookState() *webhookState {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.webhook == nil {
		s.webhook = newWebhookState()
	}
	return s.webhook
}

// GetGrafanaWebhookStats returns live webhook counters and recent decisions.
func (s *Service) GetGrafanaWebhookStats() GrafanaWebhookStats {
	ws := s.ensureWebhookState()
	ws.mu.Lock()
	defer ws.mu.Unlock()
	cp := ws.stats
	cp.Events = append([]GrafanaWebhookEvent(nil), ws.stats.Events...)
	return cp
}

// ProcessGrafanaWebhook ingests Grafana Unified Alerting webhooks with fingerprint
// dedup, weighted Topology+Time+Similarity correlation, and zero-LLM resolved handling.
func (s *Service) ProcessGrafanaWebhook(ctx context.Context, payload GrafanaWebhookPayload) []GrafanaWebhookEvent {
	ws := s.ensureWebhookState()
	alerts := payload.Alerts
	if len(alerts) == 0 {
		alerts = []GrafanaAlert{{
			Status:      nonEmpty(payload.Status, mapGrafanaState(payload.State)),
			Labels:      payload.CommonLabels,
			Annotations: map[string]string{"summary": nonEmpty(payload.Title, payload.Message)},
		}}
	}

	out := make([]GrafanaWebhookEvent, 0, len(alerts))
	now := time.Now().UTC()
	for _, a := range alerts {
		labels := a.Labels
		if labels == nil {
			labels = payload.CommonLabels
		}
		status := strings.ToLower(firstNonEmpty(a.Status, payload.Status, mapGrafanaState(payload.State)))
		if status == "ok" {
			status = "resolved"
		}
		if status != "resolved" {
			status = "firing"
		}
		alertName := firstNonEmpty(labels["alertname"], labels["alert_name"], payload.Title, "GrafanaAlert")
		ns := firstNonEmpty(labels["namespace"], "boutique")
		workload := firstNonEmpty(labels["deployment"], labels["service"], labels["workload"], labels["pod"], "currencyservice")
		severity := firstNonEmpty(strings.ToLower(labels["severity"]), "critical")
		summary := firstNonEmpty(a.Annotations["summary"], a.Annotations["description"], payload.Message, alertName+" on "+workload)
		fp := alertFingerprint(a, alertName, ns, workload)

		ev := GrafanaWebhookEvent{
			Timestamp:   now.Format(time.RFC3339),
			Fingerprint: fp,
			AlertName:   alertName,
			Workload:    workload,
			Namespace:   ns,
			Status:      status,
		}

		ws.mu.Lock()
		ws.stats.Received++
		existingID := ws.byFingerprit[fp]
		ws.mu.Unlock()

		if status == "resolved" {
			targetID := existingID
			if targetID == "" {
				s.mu.RLock()
				for _, id := range s.order {
					rec := s.incidents[id]
					if rec != nil && strings.EqualFold(rec.Workload, workload) && (rec.PullRequest == nil || rec.PullRequest.State != "merged") {
						targetID = id
						break
					}
				}
				s.mu.RUnlock()
			}
			ev.Action = "auto_resolved"
			ev.IncidentID = targetID
			ev.LLMSkipped = true
			if targetID != "" {
				s.mu.Lock()
				if rec, ok := s.incidents[targetID]; ok {
					rec.Status = "completed"
					if rec.Verdict == "" || rec.Verdict == "action_required" {
						rec.Verdict = "resolved"
					}
					if rec.SlackCard != nil {
						rec.SlackCard.ThreadReplies = append(rec.SlackCard.ThreadReplies, SlackThreadReply{
							ID:        newRandID("msg"),
							Author:    "Fulcrum",
							Role:      "fulcrum",
							Text:      fmt.Sprintf("✅ Grafana sent `resolved` for `%s` (%s/%s) — matched fingerprint `%s`, auto-closed with zero LLM call.", alertName, ns, workload, fp),
							Timestamp: now.Format(time.RFC3339),
						})
					}
				}
				s.mu.Unlock()
				if updated, ok := s.GetIncident(targetID); ok {
					s.emit("incident_updated", targetID, updated)
				}
			}
			s.audit.Record("grafana-webhook", "alert_resolved", fmt.Sprintf("%s/%s:%s", ns, workload, alertName), "resolved", fp)
			ws.mu.Lock()
			ws.stats.Resolved++
			ws.stats.LLMSkipped++
			delete(ws.byFingerprit, fp)
			ws.stats.Events = prependWebhookEvent(ws.stats.Events, ev)
			ws.mu.Unlock()
			out = append(out, ev)
			continue
		}

		// Firing alert: try weighted Aurora-style correlation against open incidents first.
		bestID := ""
		bestScore := 0.0
		bestBreak := ""
		s.mu.RLock()
		for _, id := range s.order {
			rec := s.incidents[id]
			if rec != nil && matchesCurrencyAlert(rec, ns, workload, alertName, now) {
				bestID, bestScore, bestBreak = id, 1, "same currency experiment target"
				break
			}
			if rec == nil || demoID(rec.ScenarioID) || (rec.PullRequest != nil && rec.PullRequest.State == "merged") || rec.Verdict == "resolved" {
				continue
			}
			sc, br := correlationScore(workload, alertName, now, rec)
			if sc > bestScore {
				bestScore = sc
				bestID = id
				bestBreak = br
			}
		}
		s.mu.RUnlock()

		if bestID != "" && bestScore >= 0.6 {
			s.mu.Lock()
			if rec, ok := s.incidents[bestID]; ok {
				tag := fmt.Sprintf("%s:%s", workload, alertName)
				exists := false
				for _, c := range rec.CoalescedWorkloads {
					if c == tag {
						exists = true
						break
					}
				}
				if !exists {
					rec.CoalescedWorkloads = append(rec.CoalescedWorkloads, tag)
				}
			}
			s.mu.Unlock()
			ev.Action = "correlated"
			ev.IncidentID = bestID
			ev.Score = float64(int(bestScore*100)) / 100
			ev.Breakdown = bestBreak
			ev.LLMSkipped = true
			if updated, ok := s.GetIncident(bestID); ok {
				s.emit("incident_updated", bestID, updated)
			}
			s.audit.Record("grafana-webhook", "alert_correlated", fmt.Sprintf("%s/%s:%s", ns, workload, alertName), "correlated", fmt.Sprintf("%s (score=%.2f)", bestID, ev.Score))
			ws.mu.Lock()
			ws.byFingerprit[fp] = bestID
			ws.stats.Correlated++
			ws.stats.LLMSkipped++
			ws.stats.Events = prependWebhookEvent(ws.stats.Events, ev)
			ws.mu.Unlock()
			out = append(out, ev)
			continue
		}

		inc, err := s.TriggerInvestigation(ctx, TriggerRequest{
			AlertName:   alertName,
			Namespace:   ns,
			Workload:    workload,
			Severity:    severity,
			Prompt:      fmt.Sprintf("Grafana alert %s firing for %s/%s: %s", alertName, ns, workload, summary),
			ExtraAlerts: []string{fmt.Sprintf("%s:fingerprint=%s", alertName, fp)},
		})
		if err == nil && inc != nil {
			ev.Action = "opened"
			ev.IncidentID = inc.ID
			ws.mu.Lock()
			ws.byFingerprit[fp] = inc.ID
			ws.stats.Opened++
			ws.stats.Events = prependWebhookEvent(ws.stats.Events, ev)
			ws.mu.Unlock()
		} else {
			ev.Action = "ignored"
		}
		out = append(out, ev)
	}
	return out
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func mapGrafanaState(state string) string {
	switch strings.ToLower(strings.TrimSpace(state)) {
	case "ok", "resolved", "normal":
		return "resolved"
	default:
		return "firing"
	}
}

func prependWebhookEvent(list []GrafanaWebhookEvent, ev GrafanaWebhookEvent) []GrafanaWebhookEvent {
	out := append([]GrafanaWebhookEvent{ev}, list...)
	if len(out) > 12 {
		out = out[:12]
	}
	return out
}

func (h *Handler) handleGrafanaWebhook(w http.ResponseWriter, r *http.Request) {
	var payload GrafanaWebhookPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeError(w, http.StatusBadRequest, fmt.Errorf("invalid grafana webhook json: %w", err))
		return
	}
	events := h.svc.ProcessGrafanaWebhook(r.Context(), payload)
	writeJSON(w, http.StatusOK, map[string]any{
		"events": events,
		"stats":  h.svc.GetGrafanaWebhookStats(),
	})
}

func (h *Handler) handleGrafanaWebhookStatus(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, h.svc.GetGrafanaWebhookStats())
}
