// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/shree1071/fulcrum/internal/providers"
)

// scriptedChatModel returns queued responses, recording the requests it saw.
type scriptedChatModel struct {
	responses []providers.CompletionResponse
	requests  []providers.CompletionRequest
}

func (m *scriptedChatModel) Complete(_ context.Context, req providers.CompletionRequest) (providers.CompletionResponse, error) {
	m.requests = append(m.requests, req)
	if len(m.responses) == 0 {
		return providers.CompletionResponse{Text: "done"}, nil
	}
	resp := m.responses[0]
	m.responses = m.responses[1:]
	return resp, nil
}

func TestChatAgentCallsToolsAndAnswers(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}

	model := &scriptedChatModel{
		responses: []providers.CompletionResponse{
			{
				ToolCalls: []providers.ToolCall{
					{ID: "call_1", Name: "kb_search", Args: `{"query":"checkoutservice imagepullbackoff","k":3}`},
				},
			},
			{
				ToolCalls: []providers.ToolCall{
					{ID: "call_2", Name: "fulcrum_incidents", Args: `{"limit":5}`},
				},
			},
			{Text: "checkoutservice is crash-looping because the image tag does not exist."},
		},
	}
	svc.SetChatModel(model)

	res, err := svc.RunChatAgent(context.Background(), ChatAgentRequest{
		Message:   "why is checkoutservice crashing?",
		Namespace: "boutique",
		Workload:  "checkoutservice",
		Mode:      "agent",
	})
	if err != nil {
		t.Fatalf("RunChatAgent: %v", err)
	}
	if res.Status != "completed" {
		t.Fatalf("status = %q, error = %q", res.Status, res.Error)
	}
	if len(res.Steps) != 2 {
		t.Fatalf("steps = %d, want 2", len(res.Steps))
	}
	if res.Steps[0].Tool != "kb_search" || res.Steps[1].Tool != "fulcrum_incidents" {
		t.Fatalf("tools = %q, %q", res.Steps[0].Tool, res.Steps[1].Tool)
	}
	if !strings.Contains(res.Answer, "image tag") {
		t.Fatalf("answer = %q", res.Answer)
	}
	if len(model.requests) != 3 {
		t.Fatalf("model calls = %d, want 3", len(model.requests))
	}
	// The tool result must be fed back to the model.
	last := model.requests[2]
	var sawToolResult bool
	for _, m := range last.Messages {
		if m.Role == "tool" && m.ToolCallID == "call_2" {
			sawToolResult = true
		}
	}
	if !sawToolResult {
		t.Fatal("tool result was not fed back to the model")
	}
}

func TestChatAgentUnknownToolIsReported(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	model := &scriptedChatModel{
		responses: []providers.CompletionResponse{
			{ToolCalls: []providers.ToolCall{{ID: "c1", Name: "does_not_exist", Args: `{}`}}},
			{Text: "I could not run that tool."},
		},
	}
	svc.SetChatModel(model)

	res, err := svc.RunChatAgent(context.Background(), ChatAgentRequest{Message: "test"})
	if err != nil {
		t.Fatalf("RunChatAgent: %v", err)
	}
	if len(res.Steps) != 1 || res.Steps[0].Error == "" {
		t.Fatalf("expected an error step, got %+v", res.Steps)
	}
	if !strings.Contains(res.Steps[0].Error, "not available") {
		t.Fatalf("error = %q", res.Steps[0].Error)
	}
}

func TestChatAgentRequiresMessage(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	if _, err := svc.RunChatAgent(context.Background(), ChatAgentRequest{}); err == nil {
		t.Fatal("expected an error for an empty message")
	}
}

func TestChatToolsIncludeDockerTelemetry(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	names := make(map[string]bool)
	for _, tool := range svc.ChatTools() {
		names[tool.Name()] = true
	}
	for _, want := range []string{
		"kb_search", "kb_get", "gitops_what_changed", "fulcrum_incidents",
		"pod_status", "query_logs", "query_metrics", "kube_events", "network_drops", "what_changed",
	} {
		if !names[want] {
			t.Errorf("ChatTools missing %q (have %v)", want, names)
		}
	}
}

func TestChatAgentStepLimitSummarizesEvidence(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	model := &scriptedChatModel{}
	for i := 0; i < chatAgentMaxSteps; i++ {
		model.responses = append(model.responses, providers.CompletionResponse{
			ToolCalls: []providers.ToolCall{{ID: "c", Name: "kb_search", Args: `{"query":"x"}`}},
		})
	}
	model.responses = append(model.responses, providers.CompletionResponse{Text: "Summary from evidence."})
	svc.SetChatModel(model)

	res, err := svc.RunChatAgent(context.Background(), ChatAgentRequest{Message: "why?"})
	if err != nil {
		t.Fatalf("RunChatAgent: %v", err)
	}
	if len(res.Steps) != chatAgentMaxSteps {
		t.Fatalf("steps = %d, want %d", len(res.Steps), chatAgentMaxSteps)
	}
	if res.Answer != "Summary from evidence." {
		t.Fatalf("answer = %q", res.Answer)
	}
	// The summary turn must be tool-free so the model cannot keep looping.
	last := model.requests[len(model.requests)-1]
	if len(last.Tools) != 0 {
		t.Fatalf("summary request still carried %d tools", len(last.Tools))
	}
}

// toolLoopModel always asks for another tool, and refuses the tool-free summary
// turn, so the deterministic evidence digest is exercised.
type toolLoopModel struct{}

func (m *toolLoopModel) Complete(_ context.Context, req providers.CompletionRequest) (providers.CompletionResponse, error) {
	if len(req.Tools) == 0 {
		return providers.CompletionResponse{}, fmt.Errorf("no tools allowed")
	}
	return providers.CompletionResponse{
		ToolCalls: []providers.ToolCall{{ID: "c", Name: "kb_search", Args: `{"query":"x"}`}},
	}, nil
}

func TestChatAgentStepLimitFallsBackToDigest(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	svc.SetChatModel(&toolLoopModel{})

	res, err := svc.RunChatAgent(context.Background(), ChatAgentRequest{Message: "why?"})
	if err != nil {
		t.Fatalf("RunChatAgent: %v", err)
	}
	if !strings.Contains(res.Answer, "tool-call limit") || !strings.Contains(res.Answer, "kb_search") {
		t.Fatalf("fallback digest = %q", res.Answer)
	}
}

func TestChatAgentDeduplicatesToolCallsAndCapsOutput(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	model := &scriptedChatModel{
		responses: []providers.CompletionResponse{
			{ToolCalls: []providers.ToolCall{{ID: "c1", Name: "kb_search", Args: `{"query":"x"}`}}},
			{ToolCalls: []providers.ToolCall{{ID: "c2", Name: "kb_search", Args: `{ "query" : "x" }`}}},
			{Text: "Done."},
		},
	}
	svc.SetChatModel(model)

	res, err := svc.RunChatAgent(context.Background(), ChatAgentRequest{Message: "check kb"})
	if err != nil {
		t.Fatalf("RunChatAgent: %v", err)
	}
	if res.TokenStats == nil || res.TokenStats.CacheHits != 1 {
		t.Fatalf("expected 1 cache hit, got %+v", res.TokenStats)
	}
	lastReq := model.requests[len(model.requests)-1]
	lastToolMsg := lastReq.Messages[len(lastReq.Messages)-1].Content
	if !strings.Contains(lastToolMsg, "Already fetched above as [EV-001]") {
		t.Fatalf("expected cache pointer message, got %q", lastToolMsg)
	}
}

type flakyAfterToolModel struct {
	calls int
}

func (m *flakyAfterToolModel) Complete(_ context.Context, _ providers.CompletionRequest) (providers.CompletionResponse, error) {
	m.calls++
	if m.calls == 1 {
		return providers.CompletionResponse{
			ToolCalls: []providers.ToolCall{{ID: "c1", Name: "kb_search", Args: `{"query":"x"}`}},
		}, nil
	}
	return providers.CompletionResponse{}, fmt.Errorf("503 high demand")
}

func TestChatAgentRetriesAndPreservesEvidenceOnFailure(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	flaky := &flakyAfterToolModel{}
	svc.SetChatModel(flaky)

	res, err := svc.RunChatAgent(context.Background(), ChatAgentRequest{Message: "check kb"})
	if err != nil {
		t.Fatalf("RunChatAgent: %v", err)
	}
	if flaky.calls != 3 {
		t.Fatalf("expected 1 tool turn + 2 attempts (initial + 1 retry), got %d calls", flaky.calls)
	}
	if res.Status != "failed" {
		t.Fatalf("status = %q, want failed", res.Status)
	}
	if res.TokenStats == nil || res.TokenStats.Retries != 1 || !res.TokenStats.RecoveredEvidence {
		t.Fatalf("unexpected token stats: %+v", res.TokenStats)
	}
	if !strings.Contains(res.Answer, "kb_search") {
		t.Fatalf("expected preserved evidence digest in Answer, got %q", res.Answer)
	}
}

type failingChatModel struct{}

func (m *failingChatModel) Complete(_ context.Context, _ providers.CompletionRequest) (providers.CompletionResponse, error) {
	return providers.CompletionResponse{}, fmt.Errorf("503 high demand")
}

func TestBoutiqueIncidentPreloadsRealGrafanaSnapshots(t *testing.T) {
	promSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		q := r.URL.Query().Get("query")
		metricName := `{"pod":"currencyservice-abc"}`
		val := "1"
		switch {
		case strings.Contains(q, "replicas_unavailable"):
			metricName = `{"deployment":"currencyservice"}`
			val = "1"
		case strings.Contains(q, "memory_working_set"):
			metricName = `{"pod":"currencyservice-abc"}`
			val = "32.5"
		case strings.Contains(q, "network_receive"):
			metricName = `{"pod":"currencyservice-abc"}`
			val = "140.2"
		}
		fmt.Fprintf(w, `{"status":"success","data":{"resultType":"matrix","result":[{"metric":%s,"values":[[1700000000,"%s"],[1700000060,"%s"]]}]}}`, metricName, val, val)
	}))
	defer promSrv.Close()
	t.Setenv("PROMETHEUS_URL", promSrv.URL)
	t.Setenv("GRAFANA_URL", "http://127.0.0.1:3001")

	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	inc := &IncidentRecord{
		ID:        "inc-boutique-500",
		AlertName: "BoutiqueStorefrontHTTP500",
		Namespace: "boutique",
		Workload:  "currencyservice",
		Severity:  "critical",
		Status:    "investigating",
		Title:     "Storefront HTTP 500",
	}
	svc.mu.Lock()
	svc.incidents[inc.ID] = inc
	svc.order = []string{inc.ID}
	svc.mu.Unlock()
	svc.SetChatModel(&failingChatModel{})

	res, err := svc.RunChatAgent(context.Background(), ChatAgentRequest{
		Message:    "why is it failing?",
		IncidentID: inc.ID,
		Mode:       "agent",
	})
	if err != nil {
		t.Fatalf("RunChatAgent: %v", err)
	}
	snapCount := 0
	for _, st := range res.Steps {
		if st.Tool == "prometheus_query_range" {
			snapCount++
			if strings.Contains(strings.ToLower(st.Args), "currencyservice traffic") {
				t.Fatalf("unexpected flat traffic snapshot: %s", st.Args)
			}
		}
	}
	if snapCount != 3 {
		t.Fatalf("expected 3 preloaded Grafana snapshots, got %d (steps=%d)", snapCount, len(res.Steps))
	}
	if res.TokenStats == nil || !res.TokenStats.RecoveredEvidence {
		t.Fatalf("expected recovered evidence digest when model fails, got %+v", res.TokenStats)
	}
	if !strings.Contains(res.Answer, "Unavailable Replicas") || !strings.Contains(res.Answer, "Memory Working Set") {
		t.Fatalf("expected ready snapshot summary in Answer, got %q", res.Answer)
	}
}
