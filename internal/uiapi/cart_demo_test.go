// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/shree1071/fulcrum/internal/providers"
)

func TestCartBoundary(t *testing.T) {
	t.Setenv("FULCRUM_GRAPH_KUBE_CONTEXT", labContext)
	t.Setenv("FULCRUM_GRAPH_NAMESPACE", "boutique")
	request := TriggerRequest{Namespace: cartNS, Workload: "cartservice", AlertName: cartAlert, ExtraAlerts: []string{"source=storefront-probe", "demo_run=one"}}
	if !cartDemoTrigger(request) || currencyDemoTrigger(request) {
		t.Fatal("incorrect routing")
	}
	request.Namespace = "boutique"
	if cartDemoTrigger(request) {
		t.Fatal("cart outside sandbox")
	}
	raw := []byte(`{"spec":{"action":"pod-failure","mode":"all","selector":{"namespaces":["boutique-cart-demo"],"labelSelectors":{"app":"cartservice"}}},"status":{"conditions":[{"type":"AllInjected","status":"True"}],"experiment":{"desiredPhase":"Run","containerRecords":[{"id":"boutique-cart-demo/cartservice-abc","phase":"Injected","events":[{"operation":"Apply","type":"Succeeded","timestamp":"2026-12-29T01:29:07Z"}]}]}}}`)
	if _, ok := currencyInjection(raw); ok {
		t.Fatal("misattributed cart to currency")
	}
	if _, ok := demoInjection(raw, cartNS, "cartservice", cartRef); !ok {
		t.Fatal("cart injection not found")
	}
	logs := []byte("2026-12-29T01:29:08.15Z " + `{"error":"could not retrieve cart: rpc error: code = Unavailable desc = private data"}`)
	now := time.Date(2026, 12, 29, 1, 29, 8, 0, time.UTC)
	if got := cartLog(logs, now); !strings.Contains(got, "Unavailable") || strings.Contains(got, "private") {
		t.Fatal(got)
	}
	if got := cartLog(logs, now.Add(time.Minute)); strings.Contains(got, "Unavailable") {
		t.Fatal("stale log")
	}
}

func TestCartPR(t *testing.T) {
	source := []byte(`package main
func (fe *frontendServer) homeHandler() {
	cart, err := fe.getCart(r.Context(), sessionID(r))
	if err != nil {
		renderHTTPError(log, r, w, errors.Wrap(err, "could not retrieve cart"), http.StatusInternalServerError)
		return
	}
	_ = map[string]any{
		"cart_size":     cartSize(cart),
	}
}
func (plat *platformDetails) other() {}
`)
	if dir := os.Getenv("FULCRUM_TEST_FRONTEND"); dir != "" {
		data, err := os.ReadFile(dir + "/handlers.go")
		if err != nil {
			t.Fatal(err)
		}
		source = data
	}
	patched, err := cartHomepage(source)
	if err != nil || !strings.Contains(string(patched), "Cart temporarily unavailable") || strings.Contains(string(patched), "currencyUnavailable") {
		t.Fatal(err)
	}
	if _, err = cartHomepage(patched); err == nil {
		t.Fatal("reapplied")
	}
	evidence := []string{cartRef + " AllInjected=True", "cartservice ready 0/1", "GET / HTTP 500 could not retrieve cart", "frontend log: could not retrieve cart, Unavailable"}
	model := &scriptedChatModel{responses: []providers.CompletionResponse{{Text: "YES"}}}
	inv := demoDecision(t.Context(), model, evidence, cartDemoID)
	if len(model.requests) != 1 || len(model.requests[0].Messages[0].Content) > 600 || inv.RootCauses[0].ChangeRef != cartRef {
		t.Fatal("unexpected model budget or cause")
	}
	s, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	fx := &cartForge{source: source}
	s.SetGitHubForge(fx, "org/shop")
	rec := &IncidentRecord{ID: "inc-cart", ScenarioID: cartDemoID, Namespace: cartNS, Workload: "cartservice", AlertName: cartAlert, Title: inv.Title, Status: "completed", Verdict: string(inv.Verdict), RootCauses: mapHypotheses(inv.RootCauses)}
	for i, name := range []string{"podchaos", "deployments", "storefront", "frontend_logs"} {
		rec.Steps = append(rec.Steps, ToolEvent{Tool: name, Output: evidence[i]})
	}
	rec.Steps = append(rec.Steps, ToolEvent{Tool: "prometheus_query_range", Output: "unavailable"})
	s.incidents[rec.ID] = rec
	if canSendCurrencyPR(rec) {
		t.Fatal("cart approved for currency")
	}
	for range 2 {
		_, err = s.SendIncidentPRToGitHub(t.Context(), rec.ID, "test")
		if err != nil {
			t.Fatal(err)
		}
	}
	if len(fx.branches) != 1 || fx.branches[0] != "fulcrum/cart-inc-cart" || len(fx.openedFiles) != 3 || fx.openedFiles[1].Path != cartTestPath || !strings.Contains(fx.openedBody, "GetCart") || strings.Contains(fx.openedBody, "USD") {
		t.Fatal("incorrect cart PR", fx.branches)
	}
}

type cartForge struct {
	currencyForge
	source []byte
}

func (f *cartForge) FileBlob(_ context.Context, _, _, path string) ([]byte, bool, error) {
	if path == homepagePath {
		return f.source, true, nil
	}
	return nil, false, nil
}
