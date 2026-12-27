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

func TestSlackPostMessageToolNotConfigured(t *testing.T) {
	t.Setenv("SLACK_BOT_TOKEN", "")
	t.Setenv("SLACK_WEBHOOK_URL", "")
	t.Setenv("SLACK_CHANNEL", "")

	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	out, err := (slackPostMessageTool{svc: svc}).Call(context.Background(), `{"text":"Boutique healthy"}`)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !strings.Contains(out, `"not_configured"`) || !strings.Contains(out, "Boutique healthy") {
		t.Fatalf("unexpected output: %s", out)
	}
}

func TestSlackPostMessageToolBotAPI(t *testing.T) {
	var gotAuth, gotChannel, gotText, gotThread string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		gotChannel = body["channel"]
		gotText = body["text"]
		gotThread = body["thread_ts"]
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()

	prevBase := slackAPIBase
	slackAPIBase = srv.URL
	defer func() { slackAPIBase = prevBase }()

	t.Setenv("SLACK_BOT_TOKEN", "xoxb-test-token")
	t.Setenv("SLACK_CHANNEL", "C12345")
	t.Setenv("SLACK_WEBHOOK_URL", "")

	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	out, err := (slackPostMessageTool{svc: svc}).Call(context.Background(), `{"text":"All clear","thread_ts":"123.456"}`)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if gotAuth != "Bearer xoxb-test-token" || gotChannel != "C12345" || gotText != "All clear" || gotThread != "123.456" {
		t.Fatalf("unexpected request: auth=%q ch=%q text=%q ts=%q", gotAuth, gotChannel, gotText, gotThread)
	}
	if !strings.Contains(out, `"sent"`) {
		t.Fatalf("expected sent status, got %s", out)
	}
}

func TestChatToolsExposeAllWorkbenchTools(t *testing.T) {
	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]bool{}
	for _, tool := range svc.ChatTools() {
		names[tool.Name()] = true
	}
	for _, want := range []string{
		"slack_post_message",
		"slack_read_channel",
		"github_list_prs",
		"k8s_cluster_status",
		"list_connectors",
		"search_runbooks",
		"prometheus_alerts",
		"grafana_dashboards",
	} {
		if !names[want] {
			t.Errorf("ChatTools missing %q", want)
		}
	}
}

func TestRecordChatInvestigationPromotesOnSendPR(t *testing.T) {
	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	res := &ChatAgentResult{
		ID:        "chat-1",
		Question:  "Check Online Boutique health",
		Answer:    "### Working Theory\n**Confidence:** High\n**Frontend deployment unavailable due to unready container**\nReadiness probe EOF.",
		Model:     "gemini-2.5-flash",
		StartedAt: "2026-12-25T13:00:00Z",
		Steps: []ToolEvent{
			{Step: 1, EvidenceID: "EV-001", Tool: "k8s_cluster_status", Output: `{"cluster":"kind-fulcrum-test / boutique"}`},
			{Step: 2, EvidenceID: "EV-002", Tool: "prometheus_alerts", Output: `{"firing":2}`},
		},
	}
	svc.recordChatInvestigation(ChatAgentRequest{Message: res.Question}, res)

	svc.mu.RLock()
	got := svc.lastChatInc
	svc.mu.RUnlock()
	if got == nil {
		t.Fatal("expected lastChatInc to be recorded")
	}
	if got.Workload != "frontend" || got.Title != "Frontend deployment unavailable due to unready container" {
		t.Fatalf("unexpected promoted incident: workload=%q title=%q", got.Workload, got.Title)
	}
	if len(got.RootCauses) != 1 || len(got.RootCauses[0].Evidence) != 2 {
		t.Fatalf("expected 1 root cause with 2 evidence items, got %+v", got.RootCauses)
	}
}
