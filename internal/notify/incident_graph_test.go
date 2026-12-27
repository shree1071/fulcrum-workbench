// SPDX-License-Identifier: Apache-2.0
package notify

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestIncidentGraphLink(t *testing.T) {
	t.Setenv("FULCRUM_WORKBENCH_URL", "https://workbench.example.org/")
	requests := make(chan string, 2)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var msg struct {
			Blocks []struct{ Text struct{ Text string } }
		}
		if err := json.NewDecoder(r.Body).Decode(&msg); err != nil {
			t.Error(err)
		}
		link := ""
		if len(msg.Blocks) == 2 {
			link = msg.Blocks[1].Text.Text
		}
		requests <- link
		_, _ = w.Write([]byte(`{"ok":true,"ts":"1"}`))
	}))
	defer srv.Close()
	bot := NewSlackBot("test", "C1")
	bot.baseURL = srv.URL
	for _, sender := range []*IncidentSlack{{bot: bot}, {hook: NewSlack(srv.URL)}} {
		if _, err := sender.Alert(context.Background(), "inc-23", "failure"); err != nil {
			t.Fatal(err)
		}
		if link := <-requests; !strings.Contains(link, "https://workbench.example.org/?workspace=investigations&incident=inc-23|") {
			t.Fatal(link)
		}
	}
}
