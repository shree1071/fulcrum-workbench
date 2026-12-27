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

func withSlackAPIBase(t *testing.T, url string) {
	t.Helper()
	prev := slackAPIBase
	slackAPIBase = url
	t.Cleanup(func() { slackAPIBase = prev })
}

func TestSlackPostJSONSurfacesLogicalError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer xoxb-test" {
			t.Errorf("authorization = %q", r.Header.Get("Authorization"))
		}
		w.Header().Set("Content-Type", "application/json")
		// Slack returns HTTP 200 with ok:false for logical failures.
		_, _ = w.Write([]byte(`{"ok":false,"error":"not_in_channel"}`))
	}))
	defer srv.Close()
	withSlackAPIBase(t, srv.URL)

	err := slackPostJSON(context.Background(), "xoxb-test", "chat.postMessage", map[string]any{"text": "hi"})
	if err == nil || !strings.Contains(err.Error(), "not_in_channel") {
		t.Fatalf("expected not_in_channel error, got %v", err)
	}
}

func TestSlackPostJSONSuccess(t *testing.T) {
	var gotPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["text"] != "hello" {
			t.Errorf("text = %v", body["text"])
		}
		_, _ = w.Write([]byte(`{"ok":true,"ts":"123.456"}`))
	}))
	defer srv.Close()
	withSlackAPIBase(t, srv.URL)

	if err := slackPostJSON(context.Background(), "xoxb-test", "chat.postMessage", map[string]any{"text": "hello"}); err != nil {
		t.Fatalf("slackPostJSON: %v", err)
	}
	if gotPath != "/chat.postMessage" {
		t.Fatalf("path = %q", gotPath)
	}
}

func TestSlackPostJSONHTTPError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "rate limited", http.StatusTooManyRequests)
	}))
	defer srv.Close()
	withSlackAPIBase(t, srv.URL)

	err := slackPostJSON(context.Background(), "xoxb-test", "chat.postMessage", map[string]any{})
	if err == nil || !strings.Contains(err.Error(), "429") {
		t.Fatalf("expected HTTP 429 error, got %v", err)
	}
}

func TestStripSlackMention(t *testing.T) {
	cases := map[string]string{
		"<@U123> why is checkout failing?": "why is checkout failing?",
		"@fulcrum status":                  "status",
		"@Fulcrum investigate":             "investigate",
		"plain question":                   "plain question",
		"  <@U123>   spaced  ":             "spaced",
	}
	for in, want := range cases {
		if got := stripSlackMention(in); got != want {
			t.Errorf("stripSlackMention(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestTruncateSlackText(t *testing.T) {
	if got := truncateSlackText("short", 10); got != "short" {
		t.Fatalf("short = %q", got)
	}
	long := strings.Repeat("a", 50)
	got := truncateSlackText(long, 10)
	if len([]rune(got)) != 10 || !strings.HasSuffix(got, "…") {
		t.Fatalf("truncated = %q (runes=%d)", got, len([]rune(got)))
	}
}

func TestDeterministicAnswerGroundedInProbe(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	qctx := slackQAContext{
		Probe: DockerEcommerceStatus{
			Running:    true,
			Healthy:    false,
			HTTPStatus: 503,
			Containers: []DockerContainerStatus{{Name: "fulcrum-checkout", State: "running", Ports: "4000/tcp"}},
		},
		Hits: []kbHit{{Title: "Bad image tag", Path: "incidents/bad-image.md", Body: "ImagePullBackOff\nmore detail"}},
	}
	answer := svc.deterministicAnswer("is the site healthy?", qctx)
	for _, want := range []string{"HTTP 503", "healthy=false", "Bad image tag", "ImagePullBackOff"} {
		if !strings.Contains(answer, want) {
			t.Errorf("answer missing %q:\n%s", want, answer)
		}
	}
}

func TestRecordSlackQAMirrorsToIncident(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	rec, err := svc.TriggerInvestigation(context.Background(), TriggerRequest{ScenarioID: "gitops-bad-image-tag", ForceOffline: true})
	if err != nil {
		t.Fatalf("TriggerInvestigation: %v", err)
	}
	done := waitForIncidentDone(t, svc, rec.ID)
	if done.SlackCard == nil {
		t.Fatal("expected a Slack card")
	}
	before := len(done.SlackCard.ThreadReplies)
	svc.recordSlackQA(done.ID, "U1", "why?", "because")
	after, _ := svc.GetIncident(done.ID)
	if len(after.SlackCard.ThreadReplies) != before+2 {
		t.Fatalf("thread replies = %d, want %d", len(after.SlackCard.ThreadReplies), before+2)
	}
}

func TestIncidentByThreadOrTrigger(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(Options{WorkDir: dir, ForceOffline: true})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	rec, err := svc.TriggerInvestigation(context.Background(), TriggerRequest{ScenarioID: "gitops-bad-image-tag", ForceOffline: true})
	if err != nil {
		t.Fatalf("TriggerInvestigation: %v", err)
	}
	done := waitForIncidentDone(t, svc, rec.ID)

	svc.mu.Lock()
	svc.slackThreads["111.222"] = done.ID
	svc.mu.Unlock()

	if got := svc.incidentByThreadOrTrigger("111.222", ""); got != done.ID {
		t.Fatalf("by thread = %q, want %q", got, done.ID)
	}
	if got := svc.incidentByThreadOrTrigger("", done.TriggerKey); got != done.ID {
		t.Fatalf("by trigger = %q, want %q", got, done.ID)
	}
	if got := svc.incidentByThreadOrTrigger("nope", "nope"); got != "" {
		t.Fatalf("unknown = %q, want empty", got)
	}
}
