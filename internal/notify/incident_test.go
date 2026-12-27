// SPDX-License-Identifier: Apache-2.0
package notify

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/shree1071/fulcrum/internal/providers"
)

func TestIncidentSlack(t *testing.T) {
	for _, tc := range []struct {
		name, response string
		success        bool
	}{
		{"accepted", `{"ok":true,"ts":"123.45"}`, true},
		{"rejected", `{"ok":false,"error":"not_in_channel"}`, false},
		{"missing receipt", `{"ok":true}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			messages := make(chan map[string]any, 5)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var msg map[string]any
				if r.URL.Path != "/api/chat.postMessage" || json.NewDecoder(r.Body).Decode(&msg) != nil || msg["channel"] != "C42" {
					t.Error("invalid Slack request")
				}
				messages <- msg
				w.Write([]byte(tc.response))
			}))
			defer server.Close()
			bot := NewSlackBot("test", "C42")
			bot.baseURL = server.URL
			bot.http = server.Client()
			slack, _ := SplitSlack(NewMulti(nil, bot))
			ctx := context.Background()
			root, err := slack.Alert(ctx, "inc-42", "Payment down")
			if (err == nil) != tc.success {
				t.Fatalf("receipt %q error %v", root, err)
			}
			if first := <-messages; first["thread_ts"] != nil || first["text"] != "Payment down" {
				t.Fatal(first)
			}
			if !tc.success {
				return
			}
			if err := slack.Result(ctx, root, providers.Investigation{Title: "Payment failed"}); err != nil {
				t.Fatal(err)
			}
			if len(messages) == 0 {
				t.Fatal("missing result")
			}
			for len(messages) > 0 {
				if msg := <-messages; msg["thread_ts"] != "123.45" {
					t.Fatal("result outside alert thread")
				}
			}
		})
	}
}
