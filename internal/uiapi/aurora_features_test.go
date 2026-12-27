// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"testing"
	"time"
)

func TestGrafanaWebhookCorrelatesAndAutoResolvesWithoutLLM(t *testing.T) {
	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Format(time.RFC3339)
	svc.mu.Lock()
	svc.incidents["inc-live-1"] = &IncidentRecord{
		ID:        "inc-live-1",
		AlertName: "BoutiqueDeploymentUnavailable",
		Title:     "BoutiqueDeploymentUnavailable",
		Namespace: "boutique",
		Workload:  "currencyservice",
		Status:    "completed",
		Verdict:   "action_required",
		StartedAt: now,
		SlackCard: &SlackCardState{Channel: "C123"},
	}
	svc.order = []string{"inc-live-1"}
	svc.mu.Unlock()

	// Neighboring caller alert within 5m must correlate (score = 0.5*0.8 + 0.3*~1.0 + 0.2*1.0 >= 0.6) and skip LLM.
	evs := svc.ProcessGrafanaWebhook(context.Background(), GrafanaWebhookPayload{
		Status: "firing",
		Alerts: []GrafanaAlert{{
			Status:      "firing",
			Fingerprint: "fp-checkout-1",
			Labels: map[string]string{
				"alertname":  "BoutiqueDeploymentUnavailable",
				"namespace":  "boutique",
				"deployment": "checkoutservice",
				"severity":   "critical",
			},
		}},
	})
	if len(evs) != 1 || evs[0].Action != "correlated" || !evs[0].LLMSkipped || evs[0].IncidentID != "inc-live-1" {
		t.Fatalf("expected correlated skip-LLM event, got %+v", evs)
	}

	// Resolved webhook must match fingerprint, mark resolved, and skip LLM.
	resEvs := svc.ProcessGrafanaWebhook(context.Background(), GrafanaWebhookPayload{
		Status: "resolved",
		Alerts: []GrafanaAlert{{
			Status:      "resolved",
			Fingerprint: "fp-checkout-1",
			Labels: map[string]string{
				"alertname":  "BoutiqueDeploymentUnavailable",
				"namespace":  "boutique",
				"deployment": "checkoutservice",
			},
		}},
	})
	if len(resEvs) != 1 || resEvs[0].Action != "auto_resolved" || !resEvs[0].LLMSkipped {
		t.Fatalf("expected auto_resolved skip-LLM event, got %+v", resEvs)
	}
	inc, ok := svc.GetIncident("inc-live-1")
	if !ok || inc.Verdict != "resolved" {
		t.Fatalf("expected inc-live-1 verdict=resolved, got %+v", inc)
	}
}

func TestRecordMergedPRUpdatesLearningLoopCatalog(t *testing.T) {
	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	before := svc.catalog.Len()
	pr := &PullRequestView{
		Number: 42,
		Title:  "fix(currencyservice): restore port 7000 readiness",
		URL:    "https://github.com/shree1071/online-boutique-chaos/pull/42",
		State:  "merged",
	}
	rec := &IncidentRecord{
		ID:         "inc-42",
		Title:      "BoutiqueDeploymentUnavailable",
		AlertName:  "BoutiqueDeploymentUnavailable",
		Namespace:  "boutique",
		Workload:   "currencyservice",
		Confidence: 0.95,
		RootCauses: []HypothesisView{{Summary: "Readiness probe timed out on port 7000", Evidence: []string{"0/1 ready"}, SuggestedAction: "Restore readiness"}},
	}
	svc.recordMergedPRInCatalog(context.Background(), rec, pr, "test-sre")
	if after := svc.catalog.Len(); after != before+1 {
		t.Fatalf("expected catalog len %d -> %d, got %d", before, before+1, after)
	}
}
