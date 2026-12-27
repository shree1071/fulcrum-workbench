// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/shree1071/fulcrum/internal/notify"
)

func TestIncidentAlertBeforeInvestigation(t *testing.T) {
	for _, tc := range []struct {
		name          string
		first, second int
		alert, result string
	}{
		{"delivered", 200, 200, "sent", "sent"},
		{"rejected", 403, 200, "failed", ""},
		{"result failure", 200, 500, "sent", "failed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
			if err != nil {
				t.Fatal(err)
			}
			messages := make(chan string, 4)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var msg struct{ Text string }
				if err := json.NewDecoder(r.Body).Decode(&msg); err != nil {
					t.Error(err)
				}
				messages <- msg.Text
				if len(messages) == 1 {
					rows := svc.ListIncidents()
					if len(rows) != 1 || rows[0].Status != "investigating" || len(rows[0].Steps) != 0 || !strings.Contains(msg.Text, rows[0].ID) {
						t.Error("expected incident before research")
					}
					w.WriteHeader(tc.first)
				} else {
					w.WriteHeader(tc.second)
				}
			}))
			defer server.Close()
			svc.SetLiveNotifier(notify.NewSlack(server.URL))
			inc, err := svc.TriggerInvestigation(context.Background(), TriggerRequest{ScenarioID: "gitops-bad-image-tag"})
			if err != nil {
				t.Fatal(err)
			}
			done := waitForIncidentDone(t, svc, inc.ID)
			card := done.SlackCard
			if done.Status != "completed" || card.AlertStatus != tc.alert || card.ResultStatus != tc.result || card.DeliveredLive != (tc.alert == "sent") || card.ThreadLinked || card.MessageTS != "" {
				t.Fatalf("status %s alert %s result %s", done.Status, card.AlertStatus, card.ResultStatus)
			}
			if (tc.alert == "failed" && len(messages) != 1) || (tc.alert == "sent" && len(messages) != 2) {
				t.Fatal("unexpected delivery count", len(messages))
			}
		})
	}
}
