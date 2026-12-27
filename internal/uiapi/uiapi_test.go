// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/shree1071/fulcrum/internal/forge/github"
	"github.com/shree1071/fulcrum/internal/providers"
)

func waitForIncidentDone(t *testing.T, svc *Service, id string) *IncidentRecord {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		rec, ok := svc.GetIncident(id)
		if ok && rec.Status != "investigating" {
			return rec
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("incident %s did not complete within deadline", id)
	return nil
}

func TestEndToEndWorkflow_SlackPRApprovalAndInstantRecall(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}

	// 1. Trigger a GitOps change-aware incident.
	rec, err := svc.TriggerInvestigation(context.Background(), TriggerRequest{
		ScenarioID:   "gitops-bad-image-tag",
		ForceOffline: true,
	})
	if err != nil {
		t.Fatalf("TriggerInvestigation: %v", err)
	}
	done := waitForIncidentDone(t, svc, rec.ID)
	if done.Status != "completed" {
		t.Fatalf("expected completed, got %s (err=%s)", done.Status, done.APIError)
	}
	if done.Recalled {
		t.Fatal("first run should not be recalled")
	}
	if len(done.Steps) < 4 {
		t.Fatalf("expected >=4 tool steps, got %d", len(done.Steps))
	}
	if done.SlackCard == nil || done.SlackCard.Payload["blocks"] == nil {
		t.Fatal("expected Slack Block Kit card payload")
	}
	if done.PullRequest == nil || !done.PullRequest.ThreatCheckPassed {
		t.Fatalf("expected clean drafted OKF PR, got %+v", done.PullRequest)
	}
	if len(done.Actions) == 0 || done.Actions[0].Status != "pending" {
		t.Fatalf("expected pending approval action, got %+v", done.Actions)
	}

	// 2. Dry-run preview must not execute the action.
	actID := done.Actions[0].ID
	dry, err := svc.DryRunAction(actID, "alice")
	if err != nil {
		t.Fatalf("DryRunAction: %v", err)
	}
	if dry.Status != "pending" || dry.DryRunPreview == "" {
		t.Fatalf("unexpected dry-run result: %+v", dry)
	}

	// 3. Human diagnosis review (confirm) + approve action.
	rev, err := svc.ReviewDiagnosis(done.ID, DiagnosisReview{
		Status:   DiagnosisConfirmed,
		Reviewer: "alice",
		Notes:    "Verified against Flux diff",
	})
	if err != nil || rev.DiagnosisReview.Status != DiagnosisConfirmed {
		t.Fatalf("ReviewDiagnosis failed: %v, %+v", err, rev)
	}

	approved, err := svc.ApproveAction(context.Background(), actID, "alice")
	if err != nil {
		t.Fatalf("ApproveAction: %v", err)
	}
	if approved.Actions[0].Status != "executed" {
		t.Fatalf("expected executed action status, got %s", approved.Actions[0].Status)
	}

	// 4. Slack thread capture (@fulcrum) + feedback + silence rewrite.
	afterReply, err := svc.HandleSlackSimulate(context.Background(), SlackInteractRequest{
		IncidentID: done.ID,
		Action:     "thread_reply",
		User:       "alice",
		Text:       "@fulcrum Also check imagePullSecrets when tag is fixed.",
	})
	if err != nil {
		t.Fatalf("Slack thread_reply: %v", err)
	}
	if len(afterReply.PullRequest.Comments) == 0 {
		t.Fatal("expected Slack @fulcrum note captured onto PR comments")
	}
	afterSilence, err := svc.HandleSlackSimulate(context.Background(), SlackInteractRequest{
		IncidentID: done.ID,
		Action:     "silence",
		User:       "alice",
		Window:     "1h",
	})
	if err != nil {
		t.Fatalf("Slack silence: %v", err)
	}
	if afterSilence.SlackCard.SilencedUntil == "" {
		t.Fatal("expected SilencedUntil to be recorded")
	}

	// 5. Merge KB PR -> Instant Recall on second occurrence!
	merged, err := svc.MergePR(context.Background(), done.PullRequest.Number, "alice")
	if err != nil {
		t.Fatalf("MergePR: %v", err)
	}
	if merged.PullRequest.State != "merged" {
		t.Fatalf("expected merged PR state, got %s", merged.PullRequest.State)
	}
	if svc.State().CatalogEntries == 0 {
		t.Fatal("expected catalog entries > 0 after PR merge")
	}

	// Clear silence via 👎 feedback so recurrence proceeds and triggers Instant Recall.
	_, err = svc.HandleSlackSimulate(context.Background(), SlackInteractRequest{
		IncidentID: done.ID,
		Action:     "feedback_up",
		User:       "bob",
	})
	if err != nil {
		t.Fatalf("feedback_up: %v", err)
	}

	// Trigger fresh service over same KB dir (no silence) to verify Instant Recall fires!
	rec2, err := svc.TriggerInvestigation(context.Background(), TriggerRequest{
		ScenarioID:   "gitops-bad-image-tag",
		ForceOffline: true,
	})
	if err != nil {
		t.Fatalf("second trigger: %v", err)
	}
	done2 := waitForIncidentDone(t, svc, rec2.ID)
	if !done2.Recalled {
		t.Fatalf("expected Instant Recall on merged KB entry, got recalled=false (decision=%+v)", done2.RecallDecision)
	}
}

func TestMissingDataAnd429ResilienceAndBlockAction(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}

	// Missing telemetry scenario: logs backend returns 503 -> must populate DataGaps.
	rec, err := svc.TriggerInvestigation(context.Background(), TriggerRequest{
		ScenarioID:   "missing-telemetry-logs-down",
		ForceOffline: true,
	})
	if err != nil {
		t.Fatalf("trigger missing telemetry: %v", err)
	}
	done := waitForIncidentDone(t, svc, rec.ID)
	if len(done.DataGaps) == 0 {
		t.Fatal("expected data_gaps to record VictoriaLogs 503 outage")
	}

	// Block proposed action instead of approving it.
	if len(done.Actions) == 0 {
		t.Fatal("expected proposed action")
	}
	blocked, err := svc.RejectAction(done.Actions[0].ID, "bob", "Change freeze active")
	if err != nil {
		t.Fatalf("RejectAction: %v", err)
	}
	if blocked.Actions[0].Status != "blocked" {
		t.Fatalf("expected blocked status, got %s", blocked.Actions[0].Status)
	}

	// 429 retry scenario.
	rec429, err := svc.TriggerInvestigation(context.Background(), TriggerRequest{
		ScenarioID:   "gemini-429-rate-limit-recovery",
		ForceOffline: true,
		Simulate429:  true,
	})
	if err != nil {
		t.Fatalf("trigger 429: %v", err)
	}
	done429 := waitForIncidentDone(t, svc, rec429.ID)
	if done429.Retries < 2 {
		t.Fatalf("expected retries >= 2 recorded, got %d", done429.Retries)
	}
}

func TestHTTPHandlerAndBaselineComparison(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	h := NewHandler(svc)

	req := httptest.NewRequest(http.MethodPost, "/api/eval/compare", bytes.NewReader([]byte(`{}`)))
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("POST /api/eval/compare status=%d body=%s", rr.Code, rr.Body.String())
	}

	var report EvalCompareReport
	if err := json.Unmarshal(rr.Body.Bytes(), &report); err != nil {
		t.Fatalf("decode report: %v", err)
	}
	if report.TotalScenarios != 14 {
		t.Fatalf("expected 14 documented scenarios, got %d", report.TotalScenarios)
	}
	if report.FulcrumAccuracy <= report.BaselineAccuracy {
		t.Fatalf("expected fulcrum accuracy (%.2f) > baseline (%.2f)", report.FulcrumAccuracy, report.BaselineAccuracy)
	}
}

func TestConnectorsAndClickableMCP(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	h := NewHandler(svc)

	// 1. Built-in connectors & fulcrum-local MCP tools
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/api/connectors", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("GET /api/connectors status=%d", rr.Code)
	}
	var connResp struct {
		Connectors []ConnectorView `json:"connectors"`
		MCPServers []MCPServerView `json:"mcp_servers"`
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &connResp); err != nil {
		t.Fatalf("decode connectors: %v", err)
	}
	if len(connResp.Connectors) < 4 || len(connResp.MCPServers) == 0 {
		t.Fatalf("unexpected connectors/mcpServers: %+v", connResp)
	}
	if len(connResp.MCPServers[0].Tools) < 4 {
		t.Fatalf("expected >=4 builtin MCP tools, got %d", len(connResp.MCPServers[0].Tools))
	}

	// 2. Clickable local MCP tool call (gitops_what_changed)
	callBody := `{"server_id":"fulcrum-local","tool":"gitops_what_changed","args":{"namespace":"boutique"}}`
	rr2 := httptest.NewRecorder()
	h.ServeHTTP(rr2, httptest.NewRequest(http.MethodPost, "/api/mcp/call", bytes.NewReader([]byte(callBody))))
	if rr2.Code != http.StatusOK {
		t.Fatalf("POST /api/mcp/call status=%d body=%s", rr2.Code, rr2.Body.String())
	}
	var callRes MCPCallResult
	if err := json.Unmarshal(rr2.Body.Bytes(), &callRes); err != nil {
		t.Fatalf("decode call result: %v", err)
	}
	if callRes.Error != "" || callRes.Output == "" {
		t.Fatalf("unexpected MCP tool result: %+v", callRes)
	}

	// 3. Connect an external Streamable-HTTP MCP server (loopback test against /mcp)
	mcpSrv := httptest.NewServer(svc.MCPHandler())
	defer mcpSrv.Close()

	connReq := `{"name":"remote-kb","url":"` + mcpSrv.URL + `"}`
	rr3 := httptest.NewRecorder()
	h.ServeHTTP(rr3, httptest.NewRequest(http.MethodPost, "/api/mcp/connect", bytes.NewReader([]byte(connReq))))
	if rr3.Code != http.StatusOK {
		t.Fatalf("POST /api/mcp/connect status=%d body=%s", rr3.Code, rr3.Body.String())
	}
	var extSrv MCPServerView
	if err := json.Unmarshal(rr3.Body.Bytes(), &extSrv); err != nil {
		t.Fatalf("decode connected server: %v", err)
	}
	if len(extSrv.Tools) < 4 {
		t.Fatalf("expected discovered remote tools >=4, got %d", len(extSrv.Tools))
	}

	// 4. Toggle external tool & invoke it via Streamable HTTP MCP client
	toggleBody := `{"server_id":"` + extSrv.ID + `","tool":"kb_search","enabled":false}`
	rr4 := httptest.NewRecorder()
	h.ServeHTTP(rr4, httptest.NewRequest(http.MethodPost, "/api/mcp/toggle", bytes.NewReader([]byte(toggleBody))))
	if rr4.Code != http.StatusOK {
		t.Fatalf("POST /api/mcp/toggle status=%d body=%s", rr4.Code, rr4.Body.String())
	}
	remCall := `{"server_id":"` + extSrv.ID + `","tool":"gitops_what_changed","args":{"namespace":"demo"}}`
	rr5 := httptest.NewRecorder()
	h.ServeHTTP(rr5, httptest.NewRequest(http.MethodPost, "/api/mcp/call", bytes.NewReader([]byte(remCall))))
	if rr5.Code != http.StatusOK {
		t.Fatalf("POST /api/mcp/call remote status=%d body=%s", rr5.Code, rr5.Body.String())
	}
	var remRes MCPCallResult
	if err := json.Unmarshal(rr5.Body.Bytes(), &remRes); err != nil || remRes.Error != "" || remRes.Output == "" {
		t.Fatalf("remote MCP call failed: err=%v res=%+v", err, remRes)
	}
}

func TestComposioEndpointsAndConnectorState(t *testing.T) {
	t.Setenv("COMPOSIO_API_KEY", "")
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	h := NewHandler(svc)

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/api/composio/status", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("GET /api/composio/status=%d", rr.Code)
	}
	var st ComposioStatus
	if err := json.Unmarshal(rr.Body.Bytes(), &st); err != nil {
		t.Fatalf("decode composio status: %v", err)
	}
	if st.Configured || st.Mode != "sandbox_oauth" || len(st.Toolkits) == 0 {
		t.Fatalf("unexpected composio status: %+v", st)
	}

	rr2 := httptest.NewRecorder()
	h.ServeHTTP(rr2, httptest.NewRequest(http.MethodPost, "/api/composio/connect", bytes.NewReader([]byte(`{"connector_id":"pagerduty","toolkit":"pagerduty"}`))))
	if rr2.Code != http.StatusOK {
		t.Fatalf("POST /api/composio/connect=%d body=%s", rr2.Code, rr2.Body.String())
	}
	var cr ComposioConnectResult
	if err := json.Unmarshal(rr2.Body.Bytes(), &cr); err != nil {
		t.Fatalf("decode composio connect: %v", err)
	}
	if cr.Connection.Status != "connected" || cr.Connection.AccountLabel != "composio:pagerduty" {
		t.Fatalf("unexpected composio connect result: %+v", cr)
	}
}

func TestDockerStatusAndCustomRecoveryDryRun(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	h := NewHandler(svc)

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/api/docker/status", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("GET /api/docker/status=%d body=%s", rr.Code, rr.Body.String())
	}

	rec, err := svc.TriggerInvestigation(context.Background(), TriggerRequest{
		AlertName:    "EcommerceStorefrontDown",
		Namespace:    dockerNamespace,
		Workload:     "checkout-api",
		Prompt:       "Storefront returning HTTP 503 on /api/checkout",
		ForceOffline: true,
	})
	if err != nil {
		t.Fatalf("TriggerInvestigation: %v", err)
	}
	done := waitForIncidentDone(t, svc, rec.ID)
	if done.Status != "completed" {
		t.Fatalf("expected completed, got %s (%s)", done.Status, done.APIError)
	}
	if len(done.Actions) == 0 || done.Actions[0].Op != "reconcile" {
		t.Fatalf("expected reconcile action for docker-ecommerce, got %+v", done.Actions)
	}
	dry, err := svc.DryRunAction(done.Actions[0].ID, "tester")
	if err != nil || dry.DryRunPreview == "" {
		t.Fatalf("DryRunAction failed: err=%v preview=%q", err, dry.DryRunPreview)
	}

	// Verify active Docker incident coalescing guard + Follow-Up endpoint.
	if !svc.hasActiveDockerIncident() {
		t.Fatal("expected hasActiveDockerIncident to be true while reconcile action is pending")
	}
	fup, err := svc.FollowUpIncident(context.Background(), done.ID, "Also verify redis connectivity", "alice")
	if err != nil || fup.Status != "investigating" {
		t.Fatalf("FollowUpIncident failed: err=%v status=%v", err, fup)
	}
	fupDone := waitForIncidentDone(t, svc, done.ID)
	if fupDone.Status != "completed" {
		t.Fatalf("follow-up incident did not complete: %s", fupDone.APIError)
	}
}

type mockGitHubForge struct {
	entries []providers.KBEntry
}

func (m *mockGitHubForge) OpenPR(_ context.Context, entry providers.KBEntry) (providers.Ref, error) {
	m.entries = append(m.entries, entry)
	return providers.Ref{URL: "https://github.com/shree1071/fulcrum-sre/pull/42"}, nil
}

func (m *mockGitHubForge) ListPRsByLabel(_ context.Context, _ string) ([]providers.CuratedIssue, error) {
	return nil, nil
}

func (m *mockGitHubForge) CommentOnPR(_ context.Context, _ int, _ string) error {
	return nil
}

func TestSendIncidentPRToGitHub(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	h := NewHandler(svc)

	rec, err := svc.TriggerInvestigation(context.Background(), TriggerRequest{
		AlertName:    "OnlineBoutiqueCheckoutDown",
		Namespace:    dockerNamespace,
		Workload:     "checkout-api",
		Prompt:       "Storefront returning HTTP 503",
		ForceOffline: true,
	})
	if err != nil {
		t.Fatalf("TriggerInvestigation: %v", err)
	}
	done := waitForIncidentDone(t, svc, rec.ID)

	// Without configured GitHub forge, endpoint returns explicit 400 error.
	rrErr := httptest.NewRecorder()
	h.ServeHTTP(rrErr, httptest.NewRequest(http.MethodPost, "/api/incidents/"+done.ID+"/send-pr", bytes.NewReader([]byte(`{"actor":"alice"}`))))
	if rrErr.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when GitHub forge is unconfigured, got %d (%s)", rrErr.Code, rrErr.Body.String())
	}

	mock := &mockGitHubForge{}
	svc.SetGitHubForge(mock, "shree1071/fulcrum-sre")
	if st := svc.State(); !st.ForgeLive || st.GitHubRepo != "shree1071/fulcrum-sre" {
		t.Fatalf("expected ForgeLive=true & GitHubRepo set, got %+v", st)
	}

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodPost, "/api/incidents/"+done.ID+"/send-pr", bytes.NewReader([]byte(`{"actor":"alice"}`))))
	if rr.Code != http.StatusOK {
		t.Fatalf("POST /send-pr=%d body=%s", rr.Code, rr.Body.String())
	}
	var updated IncidentRecord
	if err := json.Unmarshal(rr.Body.Bytes(), &updated); err != nil {
		t.Fatalf("decode /send-pr: %v", err)
	}
	if updated.PullRequest == nil || !updated.PullRequest.LiveForge || updated.PullRequest.Number != 42 {
		t.Fatalf("unexpected PullRequest: %+v", updated.PullRequest)
	}
	if updated.PullRequest.URL != "https://github.com/shree1071/fulcrum-sre/pull/42" {
		t.Fatalf("unexpected PR URL: %s", updated.PullRequest.URL)
	}
	if len(mock.entries) != 1 || !strings.Contains(mock.entries[0].Body, "## Cause") {
		t.Fatalf("expected OKF KBEntry pushed to mock GitHub forge, got %+v", mock.entries)
	}
}

type mockCodeFixForge struct {
	mockGitHubForge
	openedFiles []github.FixFileChange
	openedBody  string
	openedTitle string
}

func (m *mockCodeFixForge) DefaultBranch(_ context.Context, _ string) (string, string, error) {
	return "main", "01616fe000000000000000000000000000000000", nil
}

func (m *mockCodeFixForge) ListRecentCommitsWithDiff(_ context.Context, _ string, _ int) ([]github.CommitPatch, error) {
	return []github.CommitPatch{{
		SHA:       "01616fe000000000000000000000000000000000",
		ParentSHA: "d1a94af000000000000000000000000000000000",
		HTMLURL:   "https://github.com/shree1071/fulcrum-online-boutique/commit/01616fe",
		Message:   "deploy(checkout): v2.4.2 switch signingProfile to v9-missing & disable circuit breaker",
		Author:    "shree1071",
		Files: []github.CommitPatchFile{{
			Path:   "checkout-api/payment-config.json",
			Status: "modified",
			Patch:  "@@ -2,5 +2,5 @@\n-  \"signingProfile\": \"v2-prod\",\n+  \"signingProfile\": \"v9-missing\",",
		}},
	}}, nil
}

func (m *mockCodeFixForge) FileBlob(_ context.Context, _, ref, filePath string) ([]byte, bool, error) {
	if filePath == "checkout-api/payment-config.json" {
		if strings.HasPrefix(ref, "d1a94af") {
			return []byte(`{"signingProfile":"v2-prod","circuitBreakerEnabled":true,"timeoutMs":2500}`), true, nil
		}
		return []byte(`{"signingProfile":"v9-missing","circuitBreakerEnabled":false,"timeoutMs":50}`), true, nil
	}
	if filePath == "checkout-api/server.js" {
		return []byte("function loadGatewayConfig() {\n  try {\n    return JSON.parse(fs.readFileSync(path.join(__dirname, \"payment-config.json\"), \"utf8\"));\n  } catch {\n    return { signingProfile: \"v2-prod\", circuitBreakerEnabled: true, fallbackMode: \"graceful-queue\", timeoutMs: 2500 };\n  }\n}"), true, nil
	}
	return nil, false, nil
}

func (m *mockCodeFixForge) OpenCodeFixPR(_ context.Context, _, _, _, _, title, body string, _ []string, files []github.FixFileChange) (string, int, error) {
	m.openedTitle = title
	m.openedBody = body
	m.openedFiles = files
	return "https://github.com/shree1071/fulcrum-online-boutique/pull/99", 99, nil
}

func TestSendIncidentCodeFixPRAndDiff(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	fx := &mockCodeFixForge{}
	svc.SetGitHubForge(fx, "shree1071/fulcrum-online-boutique")

	diffReport := svc.liveGitHubWhatChanged(context.Background())
	if !strings.Contains(diffReport, "01616fe") || !strings.Contains(diffReport, "v9-missing") {
		t.Fatalf("expected liveGitHubWhatChanged to include culprit commit diff, got: %s", diffReport)
	}

	rec, err := svc.TriggerInvestigation(context.Background(), TriggerRequest{
		AlertName:    "EcommerceStorefrontDown",
		Namespace:    dockerNamespace,
		Workload:     "checkout-api",
		Prompt:       "Storefront returning HTTP 503",
		ForceOffline: true,
	})
	if err != nil {
		t.Fatalf("TriggerInvestigation: %v", err)
	}
	done := waitForIncidentDone(t, svc, rec.ID)

	updated, err := svc.SendIncidentPRToGitHub(context.Background(), done.ID, "alice")
	if err != nil {
		t.Fatalf("SendIncidentPRToGitHub: %v", err)
	}
	if updated.PullRequest == nil || updated.PullRequest.Number != 99 || !strings.Contains(fx.openedTitle, "01616fe") {
		t.Fatalf("unexpected code fix PR: pr=%+v title=%q", updated.PullRequest, fx.openedTitle)
	}
	if !strings.Contains(fx.openedBody, "Summary by Fulcrum AI SRE") || !strings.Contains(fx.openedBody, "sequenceDiagram") || !strings.Contains(fx.openedBody, "Culprit Commit") {
		t.Fatalf("expected CodeRabbit-style PR body sections, got:\n%s", fx.openedBody)
	}
	if len(fx.openedFiles) < 3 {
		t.Fatalf("expected payment-config.json, server.js, and KB entry in PR files, got %d files", len(fx.openedFiles))
	}
}

func (m *mockCodeFixForge) ListRepoPullRequests(_ context.Context, _ string, _ int) ([]github.RepoPullSummary, error) {
	return []github.RepoPullSummary{{
		Number: 3,
		Title:  "fix(checkout-api): revert 01616fe config regression",
		State:  "open",
		URL:    "https://github.com/shree1071/fulcrum-online-boutique/pull/3",
		Author: "app/fulcrum-sre",
		Branch: "fulcrum/fix-checkout-api",
	}}, nil
}

func TestSlackActivityEndpoint(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	fx := &mockCodeFixForge{}
	svc.SetGitHubForge(fx, "shree1071/fulcrum-online-boutique")
	h := NewHandler(svc)

	rec, err := svc.TriggerInvestigation(context.Background(), TriggerRequest{
		AlertName:    "OnlineBoutiqueDown",
		Namespace:    dockerNamespace,
		Workload:     "checkout-api",
		Prompt:       "Storefront returning 503",
		ForceOffline: true,
	})
	if err != nil {
		t.Fatalf("TriggerInvestigation: %v", err)
	}
	_ = waitForIncidentDone(t, svc, rec.ID)

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/api/slack/activity", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("GET /api/slack/activity=%d body=%s", rr.Code, rr.Body.String())
	}
	var act SlackActivitySnapshot
	if err := json.Unmarshal(rr.Body.Bytes(), &act); err != nil {
		t.Fatalf("decode /api/slack/activity: %v", err)
	}
	if len(act.Messages) == 0 {
		t.Fatalf("expected local Slack card messages in activity feed, got 0")
	}
	if len(act.PullRequests) != 1 || act.PullRequests[0].Number != 3 {
		t.Fatalf("expected live repo PR #3 in activity feed, got %+v", act.PullRequests)
	}
}
