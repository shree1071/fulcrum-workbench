// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/shree1071/fulcrum/internal/forge/github"
	"github.com/shree1071/fulcrum/internal/model/gemini"
	"github.com/shree1071/fulcrum/internal/providers"
	"github.com/shree1071/fulcrum/internal/redact"
)

func TestCurrencyDecision(t *testing.T) {
	for _, reply := range []string{"YES", "NO", "maybe", ""} {
		m := &scriptedChatModel{responses: []providers.CompletionResponse{{Text: reply, Usage: providers.Usage{InputTokens: 78, OutputTokens: 1}}}}
		inv := currencyDecision(context.Background(), m, []string{"experiment applied", "frontend ready", "HTTP 500 currency failure"})
		if len(m.requests) != 1 || len(m.requests[0].Tools) != 0 || len(m.requests[0].Messages[0].Content) > 600 || inv.Usage.InputTokens != 78 || inv.Usage.ModelCalls != 1 {
			t.Fatal("unexpected model budget")
		}
		if (len(inv.RootCauses) > 0) != (reply == "YES") || inv.Verified {
			t.Fatalf("unsafe result for %q", reply)
		}
	}
}

func TestCurrencyPatch(t *testing.T) {
	if _, err := currencyHomepage([]byte("package main")); err == nil {
		t.Fatal("accepted unknown source")
	}
	original := []byte(currencyHandlerFixture)
	if dir := os.Getenv("FULCRUM_TEST_FRONTEND"); dir != "" {
		data, err := os.ReadFile(dir + "/handlers.go")
		if err != nil {
			t.Fatal(err)
		}
		original = data
	}
	patched, err := currencyHomepage(original)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(patched), "currencyUnavailable") || strings.SplitN(string(patched), "func (plat *platformDetails)", 2)[1] != strings.SplitN(string(original), "func (plat *platformDetails)", 2)[1] {
		t.Fatal("unexpected scope")
	}
	if _, err = currencyHomepage(patched); err == nil {
		t.Fatal("double patch")
	}
}

const currencyHandlerFixture = `package main
func (fe *frontendServer) homeHandler() {
	currencies, err := fe.getCurrencies(r.Context())
	if err != nil {
		renderHTTPError(log, r, w, errors.Wrap(err, "could not retrieve currencies"), http.StatusInternalServerError)
		return
	}
	price, err := fe.convertCurrency(r.Context(), p.GetPriceUsd(), currentCurrency(r))
	_ = map[string]bool{"show_currency": true,}
}
func (plat *platformDetails) other() {}
`

func TestCurrencyProbe(t *testing.T) {
	t.Setenv("FULCRUM_GRAPH_KUBE_CONTEXT", labContext)
	t.Setenv("FULCRUM_GRAPH_NAMESPACE", "boutique")
	r := TriggerRequest{Namespace: "boutique", Workload: "currencyservice", AlertName: "BoutiqueStorefrontHTTP500", ExtraAlerts: []string{"source=storefront-probe", "demo_run=test"}}
	if !currencyDemoTrigger(r) {
		t.Fatal("skipped wrapper")
	}
	r.ExtraAlerts = nil
	if currencyDemoTrigger(r) {
		t.Fatal("ordinary question routed to demo")
	}
	const applied = `{"spec":{"action":"pod-failure","mode":"all","selector":{"labelSelectors":{"app":"currencyservice"},"namespaces":["boutique"]}},"status":{"conditions":[{"type":"AllInjected","status":"True"}],"experiment":{"desiredPhase":"Run","containerRecords":[{"id":"boutique/currencyservice-abc","phase":"Injected","events":[{"type":"Succeeded","operation":"Apply","timestamp":"2026-12-28T10:30:00Z"}]}]}}}`
	ev, ok := currencyInjection([]byte(applied))
	if !ok || !strings.Contains(ev, "currencyservice-abc") {
		t.Fatal(ev)
	}
	for _, swap := range [][2]string{{"Run", "Stop"}, {"True", "False"}, {"currencyservice", "frontend"}, {"Succeeded", "Failed"}, {"all", "one"}} {
		if _, ok := currencyInjection([]byte(strings.Replace(applied, swap[0], swap[1], 1))); ok {
			t.Fatal(swap)
		}
	}
	now := time.Now()
	inc := &IncidentRecord{ScenarioID: currencyDemoID, Namespace: "boutique", Steps: []ToolEvent{{Tool: "podchaos", Output: ev, Timestamp: now}}}
	if !matchesCurrencyAlert(inc, "boutique", "currencyservice-abc", "BoutiquePodRestarts", now) || matchesCurrencyAlert(inc, "boutique", "currencyservice-old", "BoutiquePodRestarts", now) || matchesCurrencyAlert(inc, "boutique", "currencyservice", "BoutiqueDeploymentUnavailable", now.Add(6*time.Minute)) {
		t.Fatal("incorrect Grafana target")
	}
	for _, tt := range []struct {
		status int
		body   string
		match  bool
	}{{500, "could not retrieve currencies", true}, {200, "could not retrieve currencies", false}, {500, "unrelated error", false}} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(tt.status)
			_, _ = w.Write([]byte(tt.body))
		}))
		_, match := currencyHTTP(t.Context(), server.URL)
		server.Close()
		if match != tt.match {
			t.Fatal(tt)
		}
	}
}

type currencyForge struct {
	mockCodeFixForge
	branches []string
}

func (f *currencyForge) FileBlob(_ context.Context, _, ref, path string) ([]byte, bool, error) {
	if path != homepagePath || ref != "01616fe000000000000000000000000000000000" {
		return nil, false, nil
	}
	raw := []byte(currencyHandlerFixture)
	if dir := os.Getenv("FULCRUM_TEST_FRONTEND"); dir != "" {
		data, err := os.ReadFile(dir + "/handlers.go")
		return data, true, err
	}
	return raw, true, nil
}
func (f *currencyForge) OpenCodeFixPR(ctx context.Context, repo, base, head, msg, title, body string, labels []string, files []github.FixFileChange) (string, int, error) {
	f.branches = append(f.branches, head)
	return f.mockCodeFixForge.OpenCodeFixPR(ctx, repo, base, head, msg, title, body, labels, files)
}
func TestCurrencyPRAndChat(t *testing.T) {
	s, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	fx := &currencyForge{}
	s.SetGitHubForge(fx, "example/boutique")
	model := &scriptedChatModel{}
	s.SetChatModel(model)
	evidence := []string{currencyRef + " pod-failure AllInjected=True boutique/currencyservice-abc Apply succeeded 2026-12-28T10:30:00Z", "frontend ready 1/1, currencyservice ready 0/1", "GET / HTTP 500 could not retrieve currencies"}
	var calls int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { calls++; w.WriteHeader(429) }))
	defer server.Close()
	m := gemini.New(server.URL, "gemini-3-flash-preview", "test", 32, "minimal")
	m.SingleAttempt = true
	failed := currencyDecision(t.Context(), m, evidence)
	if calls != 1 || failed.Verdict != providers.VerdictInconclusive || len(failed.RootCauses) != 1 {
		t.Fatal("429 needs a local hypothesis for human review", calls, failed.DataGaps)
	}
	for i, id := range []string{"inc-first", "inc-second"} {
		inv := failed
		if i == 1 {
			inv = currencyDecision(t.Context(), &scriptedChatModel{responses: []providers.CompletionResponse{{Text: "YES"}}}, evidence)
		}
		rec := &IncidentRecord{ID: id, ScenarioID: currencyDemoID, Namespace: "boutique", Workload: "currencyservice", AlertName: "BoutiqueStorefrontHTTP500", Title: inv.Title, Status: "completed", Verdict: string(inv.Verdict), RootCauses: mapHypotheses(inv.RootCauses)}
		for j, name := range []string{"podchaos", "deployments", "storefront"} {
			rec.Steps = append(rec.Steps, ToolEvent{Tool: name, Output: redact.Secrets(evidence[j])})
		}
		s.incidents[id] = rec
		blocks, _ := json.Marshal(buildIncidentSlackBlocksWithGrafana(rec, ""))
		if !strings.Contains(string(blocks), "fulcrum_send_currency_pr") || strings.Contains(string(blocks), "fulcrum_open_merge_pr") {
			t.Fatal("unsafe Slack action")
		}
		if i == 1 {
			rec.Verdict = "resolved"
		}
		if i == 0 {
			if _, err := s.SendIncidentPRToGitHub(t.Context(), id, "tester"); err == nil {
				t.Fatal("sent unconfirmed diagnosis")
			}
			if _, err := s.ReviewDiagnosis(id, DiagnosisReview{Status: DiagnosisConfirmed}); err != nil {
				t.Fatal(err)
			}
		}
		for range 2 {
			out, err := s.RunChatAgent(t.Context(), ChatAgentRequest{IncidentID: id, Mode: "agent", Message: "send pr"})
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(out.Answer, "pull/99") || len(model.requests) != 0 {
				t.Fatal(out.Answer)
			}
		}
		if len(fx.branches) != i+1 || !strings.Contains(fx.branches[i], id) || len(fx.openedFiles) != 3 || !strings.Contains(string(fx.openedFiles[1].Content), "TestHomepageCurrencyOutage") || fx.openedFiles[0].Path != homepagePath || fx.openedFiles[0].ExpectedBaseSHA == "" || !strings.Contains(fx.openedBody, id) || !strings.Contains(fx.openedBody, "USD") || strings.Contains(fx.openedBody, "payment-config") {
			t.Fatal("incorrect PR", fx.branches, fx.openedBody)
		}
	}
	_, err = s.RunChatAgent(t.Context(), ChatAgentRequest{IncidentID: "inc-second", Mode: "ask", Message: "How should I test recovery?"})
	if err != nil || len(model.requests) != 1 {
		t.Fatal("ordinary question bypassed model", err)
	}
}

func TestCurrencyPRDescription(t *testing.T) {
	observed := time.Date(2026, 12, 29, 0, 35, 58, 500000000, time.UTC)
	r := &IncidentRecord{
		ID: "inc-current", StartedAt: "2026-12-29T00:35:57Z", AlertName: "BoutiqueStorefrontHTTP500",
		Steps: []ToolEvent{
			{Timestamp: observed, Output: "podchaos/experiment AllInjected=True boutique/currencyservice-current"},
			{Timestamp: observed, Output: "frontend ready 1/1, currencyservice ready 0/1"},
			{Timestamp: observed, Output: "GET / HTTP 500 could not retrieve currencies"},
		},
	}
	r.RootCauses = []HypothesisView{{Evidence: []string{r.Steps[0].Output, r.Steps[1].Output, r.Steps[2].Output}}}
	body := currencyPRBody(r, "base-revision")
	for _, want := range []string{"inc-current", "base-revision", r.AlertName, "2026-12-29T00:35:58.5Z", "currencyservice-current", "currencyservice ready 0/1", "could not retrieve currencies", "GetSupportedCurrencies", "GetPriceUsd", "TestHomepageCurrencyOutage", homepagePath, currencyTestPath, "incidents/inc-current.md", "## Rollback", "- [ ]", "demo-real-attack recover"} {
		if !strings.Contains(body, want) {
			t.Errorf("PR description missing %q", want)
		}
	}
	for _, bad := range []string{"- [x]", "%!", "<no value>", "ready-to-merge", "inc-previous"} {
		if strings.Contains(body, bad) {
			t.Errorf("unexpected %q in PR description", bad)
		}
	}
}

type slowPRNotification struct {
	providers.Notifier
	started chan struct{}
	release chan struct{}
}

func (n *slowPRNotification) DeliverLine(ctx context.Context, _ string) error {
	close(n.started)
	select {
	case <-n.release:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

type pairedCurrencyReads struct {
	currencyForge
	reads   chan string
	release chan struct{}
}

func (f *pairedCurrencyReads) FileBlob(ctx context.Context, repo, ref, path string) ([]byte, bool, error) {
	f.reads <- path
	select {
	case <-f.release:
		return f.currencyForge.FileBlob(ctx, repo, ref, path)
	case <-ctx.Done():
		return nil, false, ctx.Err()
	}
}

func TestCurrencyPRLatency(t *testing.T) {
	s, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	fx := &pairedCurrencyReads{reads: make(chan string, 2), release: make(chan struct{})}
	s.SetGitHubForge(fx, "example/boutique")
	n := &slowPRNotification{started: make(chan struct{}), release: make(chan struct{})}
	defer close(n.release)
	s.SetLiveNotifier(n)
	evidence := []string{"current injection", "current readiness", "current HTTP 500"}
	rec := &IncidentRecord{ID: "inc-latency", ScenarioID: currencyDemoID, Namespace: "boutique", Workload: "currencyservice", AlertName: "BoutiqueStorefrontHTTP500", Title: "Storefront currency lookup failed", Status: "completed", Verdict: string(providers.VerdictActionRequired), RootCauses: []HypothesisView{{Summary: "Currency outage", ChangeRef: currencyRef, Evidence: evidence}}}
	for i, name := range []string{"podchaos", "deployments", "storefront"} {
		rec.Steps = append(rec.Steps, ToolEvent{Tool: name, Output: evidence[i]})
	}
	s.incidents[rec.ID] = rec
	result := make(chan error, 1)
	go func() { _, err := s.SendIncidentPRToGitHub(t.Context(), rec.ID, "tester"); result <- err }()
	for range 2 {
		select {
		case <-fx.reads:
		case <-time.After(time.Second):
			close(fx.release)
			t.Fatal("independent GitHub file reads serialized")
		}
	}
	close(fx.release)
	select {
	case err := <-result:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("slow Slack notification blocked PR response")
	}
	select {
	case <-n.started:
	case <-time.After(time.Second):
		t.Fatal("notification missing")
	}
}
