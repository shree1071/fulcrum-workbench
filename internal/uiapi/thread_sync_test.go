// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestThreadSync(t *testing.T) {
	var calls atomic.Int32
	var lookups atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && r.URL.Path == "/conversations.replies" {
			if r.URL.Query().Get("channel") != "C42" || r.URL.Query().Get("ts") != "123.4" {
				t.Error("wrong thread lookup")
			}
			lookups.Add(1)
			_, _ = w.Write([]byte(`{"ok":true,"messages":[]}`))
			return
		}
		if r.Method != http.MethodPost || r.URL.Path != "/chat.postMessage" {
			t.Errorf("unexpected Slack request %s %s", r.Method, r.URL.Path)
		}
		var body map[string]any
		if json.NewDecoder(r.Body).Decode(&body) != nil || body["thread_ts"] != "123.4" || body["channel"] != "C42" {
			t.Error(body)
		}
		calls.Add(1)
		if body["text"] == "fail" {
			_, _ = w.Write([]byte(`{"ok":false,"error":"not_in_channel"}`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()
	withSlackAPIBase(t, srv.URL)
	t.Setenv("SLACK_BOT_TOKEN", "test")
	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	svc.incidents["i"] = &IncidentRecord{ID: "i", SlackCard: &SlackCardState{Channel: "C42", MessageTS: "123.4", DeliveredLive: true}}
	svc.slackThreadMeta["123.4"] = slackThreadInfo{channel: "C42", incidentID: "i"}
	svc.slackThreads["123.4"] = "i"
	h := NewHandler(svc)
	send := func(text string) int {
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, httptest.NewRequest("POST", "/api/slack/interact", strings.NewReader(`{"action":"send_thread_reply","incident_id":"i","thread_ts":"123.4","text":"`+text+`"}`)))
		return rr.Code
	}
	if send("hello") != 200 || calls.Load() != 1 {
		t.Fatal("workbench did not deliver to linked thread")
	}
	if send("fail") == 200 {
		t.Fatal("Slack failure reported as success")
	}
	ch := svc.Subscribe()
	defer svc.Unsubscribe(ch)
	for _, kind := range []string{"message", "app_mention"} {
		svc.handleSocketEvent(t.Context(), "test", "C42", json.RawMessage(`{"event":{"type":"`+kind+`","ts":"123.5","thread_ts":"123.4","channel":"C42","text":"why?","user":"U1"}}`))
	}
	rec, _ := svc.GetIncident("i")
	if lookups.Load() != 1 {
		t.Fatalf("expected one thread lookup, got %d", lookups.Load())
	}
	if len(rec.SlackCard.ThreadReplies) != 3 || calls.Load() != 3 {
		t.Fatalf("replies=%+v posts=%d", rec.SlackCard.ThreadReplies, calls.Load())
	}
	if len(ch) == 0 {
		t.Fatal("missing SSE update")
	}
}
