// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestRunbooksSeededChecksAndCookbooks(t *testing.T) {
	resetRunbookStoreForTest()
	t.Cleanup(resetRunbookStoreForTest)

	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}

	items := svc.ListRunbooks()
	byID := make(map[string]RunbookEntry, len(items))
	for _, rb := range items {
		byID[rb.ID] = rb
	}

	runbookIDs := []string{"rb-payment-signing", "rb-redis-cart-stress", "rb-shipping-partition"}
	for _, id := range runbookIDs {
		rb, ok := byID[id]
		if !ok {
			t.Fatalf("missing seeded runbook %s", id)
		}
		if rb.Kind != "runbook" {
			t.Fatalf("%s kind = %q, want runbook", id, rb.Kind)
		}
		if len(rb.Checks) == 0 {
			t.Fatalf("%s has no PromQL checks", id)
		}
		if rb.Uses != 0 || rb.LastUsedAt != "" {
			t.Fatalf("%s should start with 0 uses and empty last_used_at, got %d / %q", id, rb.Uses, rb.LastUsedAt)
		}
		for _, c := range rb.Checks {
			if c.DashboardUID != "google-online-boutique" || c.PanelID <= 0 {
				t.Fatalf("%s check %q has invalid dashboard/panel: %+v", id, c.Label, c)
			}
			if !strings.Contains(c.Query, `namespace="boutique"`) {
				t.Fatalf("%s check %q missing boutique namespace selector: %q", id, c.Label, c.Query)
			}
		}
	}

	expectedCookbooks := map[string][]int{
		"rb-boutique-restarts-cookbook":  {7, 4},
		"rb-boutique-cpu-mem-cookbook":   {5, 6},
		"rb-boutique-readiness-cookbook": {2, 8},
	}
	for id, wantPanels := range expectedCookbooks {
		cb, ok := byID[id]
		if !ok {
			t.Fatalf("missing seeded cookbook %s", id)
		}
		if cb.Kind != "cookbook" {
			t.Fatalf("%s kind = %q, want cookbook", id, cb.Kind)
		}
		if len(cb.Checks) != len(wantPanels) {
			t.Fatalf("%s checks count = %d, want %d", id, len(cb.Checks), len(wantPanels))
		}
		for i, wantPanel := range wantPanels {
			if cb.Checks[i].PanelID != wantPanel || cb.Checks[i].DashboardUID != "google-online-boutique" {
				t.Fatalf("%s check[%d] = %+v, want panel %d on google-online-boutique", id, i, cb.Checks[i], wantPanel)
			}
			if strings.TrimSpace(cb.Checks[i].Query) == "" {
				t.Fatalf("%s check[%d] query is empty", id, i)
			}
		}
	}
}

func TestRunbooksPersistenceAddDeleteReload(t *testing.T) {
	resetRunbookStoreForTest()
	t.Cleanup(resetRunbookStoreForTest)

	dir := t.TempDir()
	svc1, err := NewService(Options{WorkDir: dir})
	if err != nil {
		t.Fatalf("NewService(1): %v", err)
	}

	created, err := svc1.AddRunbook(AddRunbookRequest{
		Title:        "CartService Latency Check Cookbook",
		Service:      "cartservice",
		FaultPattern: "latency > 200ms",
		Risk:         "Safe",
		Kind:         "cookbook",
		Author:       "cart-oncall@team",
		Content:      "## Steps\n1. Run CPU check\n2. Inspect Redis memory",
		Checks: []RunbookCheck{
			{Label: "Empty ignored", Query: "   "},
			{
				Label:         "Unavailable Replicas",
				Query:         `sum(kube_deployment_status_replicas_unavailable{namespace="boutique"})`,
				Unit:          "replicas",
				PanelID:       2,
				WindowMinutes: 30,
			},
		},
	})
	if err != nil {
		t.Fatalf("AddRunbook: %v", err)
	}
	if created.Kind != "cookbook" {
		t.Fatalf("created kind = %q, want cookbook", created.Kind)
	}
	if len(created.Checks) != 1 || created.Checks[0].DashboardUID != "google-online-boutique" {
		t.Fatalf("unexpected normalized checks: %+v", created.Checks)
	}

	if !svc1.DeleteRunbook("rb-shipping-partition") {
		t.Fatal("expected DeleteRunbook(rb-shipping-partition) to return true")
	}

	persistFile := filepath.Join(dir, "runbooks.json")
	if _, err := os.Stat(persistFile); err != nil {
		t.Fatalf("expected persisted runbooks file at %s: %v", persistFile, err)
	}

	// Simulate process restart against the same workDir.
	resetRunbookStoreForTest()
	svc2, err := NewService(Options{WorkDir: dir})
	if err != nil {
		t.Fatalf("NewService(2): %v", err)
	}

	reloaded := svc2.ListRunbooks()
	foundCreated := false
	for _, rb := range reloaded {
		if rb.ID == "rb-shipping-partition" {
			t.Fatal("deleted runbook rb-shipping-partition reappeared after reload")
		}
		if rb.ID == created.ID {
			foundCreated = true
			if rb.Kind != "cookbook" || len(rb.Checks) != 1 || rb.Checks[0].PanelID != 2 {
				t.Fatalf("reloaded cookbook mismatch: %+v", rb)
			}
		}
	}
	if !foundCreated {
		t.Fatalf("created cookbook %s missing after reload", created.ID)
	}
}

func TestRunbooksSearchIncrementsUsesAndLastUsedAt(t *testing.T) {
	resetRunbookStoreForTest()
	t.Cleanup(resetRunbookStoreForTest)

	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}

	out := svc.searchRunbooksText("CrashLoopBackOff")
	if !strings.Contains(out, "rb-boutique-restarts-cookbook") {
		t.Fatalf("expected restarts cookbook in output, got %q", out)
	}
	out2 := svc.searchRunbooksText("CrashLoopBackOff")
	if !strings.Contains(out2, "rb-boutique-restarts-cookbook") {
		t.Fatalf("expected restarts cookbook on second search, got %q", out2)
	}

	// Non-matching query must not falsely increment uses on unrelated runbooks.
	_ = svc.searchRunbooksText("completely-nonexistent-token-xyz")

	checkState := func(label string, s *Service) {
		t.Helper()
		for _, rb := range s.ListRunbooks() {
			if rb.ID == "rb-boutique-restarts-cookbook" {
				if rb.Uses != 2 {
					t.Fatalf("%s: restarts cookbook Uses = %d, want 2", label, rb.Uses)
				}
				if _, err := time.Parse(time.RFC3339, rb.LastUsedAt); err != nil {
					t.Fatalf("%s: invalid LastUsedAt %q: %v", label, rb.LastUsedAt, err)
				}
			}
			if rb.ID == "rb-shipping-partition" {
				if rb.Uses != 0 || rb.LastUsedAt != "" {
					t.Fatalf("%s: unrelated runbook modified: Uses=%d LastUsedAt=%q", label, rb.Uses, rb.LastUsedAt)
				}
			}
		}
	}

	checkState("in-memory", svc)

	// Verify real usage counts survive a reload from disk.
	resetRunbookStoreForTest()
	reloadedSvc, err := NewService(Options{WorkDir: dir})
	if err != nil {
		t.Fatalf("NewService(reload): %v", err)
	}
	checkState("reloaded", reloadedSvc)
}
