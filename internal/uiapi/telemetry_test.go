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

func TestParseLogLine(t *testing.T) {
	cases := []struct {
		line    string
		wantTS  string
		wantLvl string
		wantMsg string
	}{
		{
			line:    "2026-12-12T22:00:00.000Z [ERROR] checkout-api(v2.4.1): POST /checkout 500",
			wantTS:  "2026-12-12T22:00:00Z",
			wantLvl: "ERROR",
			wantMsg: "checkout-api(v2.4.1): POST /checkout 500",
		},
		{
			line:    "2026-12-12T22:00:01.000Z [INFO] checkout-api(v2.4.1): Order ORD-0001 processed",
			wantTS:  "2026-12-12T22:00:01Z",
			wantLvl: "INFO",
			wantMsg: "checkout-api(v2.4.1): Order ORD-0001 processed",
		},
		{
			line:    "no timestamp or level here",
			wantLvl: "INFO",
			wantMsg: "no timestamp or level here",
		},
		{
			line:    "2026-12-12T22:00:00.000Z [WARN] checkout-api(v2.4.1): slow query",
			wantTS:  "2026-12-12T22:00:00Z",
			wantLvl: "WARN",
			wantMsg: "checkout-api(v2.4.1): slow query",
		},
	}
	for _, tc := range cases {
		ev := parseLogLine(0, "fulcrum-checkout-api", tc.line)
		if tc.wantTS != "" && ev.Timestamp != tc.wantTS {
			t.Errorf("timestamp = %q, want %q", ev.Timestamp, tc.wantTS)
		}
		if ev.Level != tc.wantLvl {
			t.Errorf("level = %q, want %q", ev.Level, tc.wantLvl)
		}
		if ev.Message != tc.wantMsg {
			t.Errorf("message = %q, want %q", ev.Message, tc.wantMsg)
		}
		if ev.Service != "fulcrum-checkout-api" || ev.Source != "logs" {
			t.Errorf("service/source = %q/%q", ev.Service, ev.Source)
		}
	}
}

func TestTelemetryEndpointReturnsSnapshot(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	h := NewHandler(svc)

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/api/telemetry", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rr.Code, rr.Body.String())
	}
	var snap TelemetrySnapshot
	if err := json.Unmarshal(rr.Body.Bytes(), &snap); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(snap.Services) != 9 || len(snap.Edges) < 10 {
		t.Fatalf("expected 9 Online Boutique services and >=10 edges in topology, got %d / %d", len(snap.Services), len(snap.Edges))
	}
	// Docker is not running in CI: the snapshot must still be well-formed, with
	// the health event present and no fabricated containers.
	if snap.CheckedAt == "" {
		t.Error("checked_at is empty")
	}
	if snap.Events == nil {
		t.Error("events must be a non-nil slice")
	}
	var sawHealth bool
	for _, ev := range snap.Events {
		if ev.Source == "health" {
			sawHealth = true
		}
	}
	if !sawHealth {
		t.Error("expected a storefront health event")
	}
}

func TestTelemetryStreamSendsEvent(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	h := NewHandler(svc)

	srv := httptest.NewServer(h)
	defer srv.Close()

	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/telemetry/stream", nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req = req.WithContext(ctx)

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("stream: %v", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if ct := resp.Header.Get("Content-Type"); !strings.Contains(ct, "text/event-stream") {
		t.Fatalf("content-type = %q", ct)
	}
	buf := make([]byte, 4096)
	n, _ := resp.Body.Read(buf)
	body := string(buf[:n])
	if !strings.Contains(body, "event: telemetry") || !strings.Contains(body, `"checked_at"`) {
		t.Fatalf("first frame = %q", body)
	}
}

func TestRunbooksAndChaosInjectEndpoints(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	h := NewHandler(svc)

	rr := httptest.NewRecorder()
	body := strings.NewReader(`{"title":"Checkout Circuit Breaker SOP","service":"checkoutservice","fault_pattern":"v9-missing","risk":"Guarded","author":"sre-lead","content":"## Steps\n1. Inspect what_changed\n2. Propose rollback PR"}`)
	req := httptest.NewRequest(http.MethodPost, "/api/runbooks", body)
	h.ServeHTTP(rr, req)
	if rr.Code != http.StatusCreated {
		t.Fatalf("add runbook status = %d, body = %s", rr.Code, rr.Body.String())
	}
	if out := svc.searchRunbooksText("checkoutservice"); !strings.Contains(out, "Checkout Circuit Breaker SOP") {
		t.Fatalf("expected custom runbook in search results, got %q", out)
	}

	rrFault := httptest.NewRecorder()
	h.ServeHTTP(rrFault, httptest.NewRequest(http.MethodPost, "/api/chaos/inject", strings.NewReader(`{"fault":"pod-kill","auto_trigger":false}`)))
	if rrFault.Code != http.StatusOK || !strings.Contains(rrFault.Body.String(), `"origin_service":"payment"`) {
		t.Fatalf("chaos inject unexpected = %d %s", rrFault.Code, rrFault.Body.String())
	}
	var injected struct {
		Incident     *IncidentRecord `json:"incident"`
		TriggerError string          `json:"trigger_error"`
	}
	rrTrigger := httptest.NewRecorder()
	h.ServeHTTP(rrTrigger, httptest.NewRequest(http.MethodPost, "/api/chaos/inject", strings.NewReader(`{"fault":"pod-kill","auto_trigger":true}`)))
	if rrTrigger.Code != http.StatusOK {
		t.Fatalf("auto-trigger chaos status = %d, body = %s", rrTrigger.Code, rrTrigger.Body.String())
	}
	if err := json.Unmarshal(rrTrigger.Body.Bytes(), &injected); err != nil {
		t.Fatalf("decode auto-trigger chaos response: %v", err)
	}
	if injected.TriggerError != "" || injected.Incident == nil || injected.Incident.ID == "" {
		t.Fatalf("auto-trigger did not return an incident: error=%q incident=%+v", injected.TriggerError, injected.Incident)
	}
	rrList := httptest.NewRecorder()
	h.ServeHTTP(rrList, httptest.NewRequest(http.MethodGet, "/api/incidents", nil))
	var listed struct {
		Incidents []*IncidentRecord `json:"incidents"`
	}
	if err := json.Unmarshal(rrList.Body.Bytes(), &listed); err != nil {
		t.Fatalf("decode incident list: %v", err)
	}
	found := false
	for _, incident := range listed.Incidents {
		if incident.ID == injected.Incident.ID {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("auto-triggered incident %q is missing from GET /api/incidents", injected.Incident.ID)
	}
	rrRec := httptest.NewRecorder()
	h.ServeHTTP(rrRec, httptest.NewRequest(http.MethodPost, "/api/chaos/inject", strings.NewReader(`{"fault":"recover","auto_trigger":false}`)))
	if rrRec.Code != http.StatusOK || !strings.Contains(rrRec.Body.String(), `"healthy":true`) {
		t.Fatalf("chaos recover unexpected = %d %s", rrRec.Code, rrRec.Body.String())
	}
}
