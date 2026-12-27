// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestChecksSeededAndAssertions(t *testing.T) {
	resetChecksStoreForTest()
	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	checks := svc.ListChecks()
	if len(checks) != 6 {
		t.Fatalf("expected 6 seeded checks, got %d", len(checks))
	}
	if !evalCheckAssertion(0, CheckAssertion{Op: "eq", Value: 0}) {
		t.Error("expected 0 == 0")
	}
	if evalCheckAssertion(0.12, CheckAssertion{Op: "lt", Value: 0.08}) {
		t.Error("expected 0.12 < 0.08 to fail")
	}
	if !evalCheckAssertion(8, CheckAssertion{Op: "gte", Value: 8}) {
		t.Error("expected 8 >= 8")
	}
	if got := formatCheckNumber(120, "MiB"); got != "120 MiB" {
		t.Fatalf("expected 120 MiB, got %q", got)
	}
}

func TestChecksEvaluateAgainstPrometheus(t *testing.T) {
	resetChecksStoreForTest()
	prom := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query().Get("query")
		w.Header().Set("Content-Type", "application/json")
		if strings.Contains(q, "container_cpu_usage_seconds_total") {
			_, _ = w.Write([]byte(`{"status":"success","data":{"resultType":"vector","result":[
				{"metric":{"pod":"cartservice-abc"},"value":[1700000000,"0.01"]},
				{"metric":{"pod":"redis-cart-xyz"},"value":[1700000000,"0.13"]}
			]}}`))
			return
		}
		_, _ = w.Write([]byte(`{"status":"success","data":{"resultType":"vector","result":[
			{"metric":{},"value":[1700000000,"0"]}
		]}}`))
	}))
	defer prom.Close()

	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir})
	if err != nil {
		t.Fatal(err)
	}
	svc.mu.Lock()
	svc.promURL = prom.URL
	svc.mu.Unlock()

	cpu, err := svc.EvaluateCheck(context.Background(), "chk-boutique-cpu-peak")
	if err != nil {
		t.Fatalf("EvaluateCheck cpu: %v", err)
	}
	if cpu.LastStatus != "fail" || cpu.LastLabel != "redis-cart-xyz" || cpu.FailCount != 1 {
		t.Fatalf("expected fail on redis-cart-xyz, got status=%q label=%q fails=%d", cpu.LastStatus, cpu.LastLabel, cpu.FailCount)
	}
	if len(cpu.History) != 1 || cpu.History[0].Value != 0.13 {
		t.Fatalf("expected sparkline history with 0.13, got %+v", cpu.History)
	}

	unavail, err := svc.EvaluateCheck(context.Background(), "chk-boutique-unavailable")
	if err != nil {
		t.Fatalf("EvaluateCheck unavailable: %v", err)
	}
	if unavail.LastStatus != "pass" {
		t.Fatalf("expected pass, got %q", unavail.LastStatus)
	}

	// Verify persistence across reload.
	resetChecksStoreForTest()
	svc2, err := NewService(Options{WorkDir: dir})
	if err != nil {
		t.Fatal(err)
	}
	loaded := svc2.ListChecks()
	if loaded[0].ID != "chk-boutique-cpu-peak" || loaded[0].LastStatus != "fail" {
		t.Fatalf("expected failing cpu check sorted first after reload, got %+v", loaded[0])
	}

	// Verify Lory check_monitors tool output.
	out, err := (checkMonitorsTool{svc: svc2}).Call(context.Background(), `{"refresh":false}`)
	if err != nil {
		t.Fatalf("check_monitors: %v", err)
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(out), &parsed); err != nil {
		t.Fatalf("decode tool output: %v", err)
	}
	if parsed["failing"] != float64(1) {
		t.Fatalf("expected failing=1, got %v", parsed["failing"])
	}
}

func TestChecksAddToggleDelete(t *testing.T) {
	resetChecksStoreForTest()
	svc, err := NewService(Options{WorkDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	chk, err := svc.AddCheck(AddCheckRequest{
		Title:     "High network receive rate",
		Query:     `sum(rate(container_network_receive_bytes_total{namespace="boutique"}[1m]))`,
		Unit:      "B/s",
		Priority:  "medium",
		PanelID:   8,
		Assertion: CheckAssertion{Op: "<", Value: 500000},
	})
	if err != nil {
		t.Fatalf("AddCheck: %v", err)
	}
	if chk.Assertion.Op != "lt" || chk.DashboardUID != "google-online-boutique" {
		t.Fatalf("unexpected normalized check: %+v", chk)
	}
	paused, ok := svc.ToggleCheck(chk.ID, true)
	if !ok || !paused.Paused {
		t.Fatalf("ToggleCheck failed: ok=%v paused=%v", ok, paused.Paused)
	}
	if !svc.DeleteCheck(chk.ID) {
		t.Fatal("DeleteCheck returned false")
	}
}
