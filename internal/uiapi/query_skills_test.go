// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"context"
	"strings"
	"testing"
)

func TestQuerySkillContext(t *testing.T) {
	s, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	model := &scriptedChatModel{}
	s.SetChatModel(model)
	for _, tc := range []struct {
		message, want string
		n             int
	}{
		{"Check p95 and Loki logs", "LogQL", 2},
		{"Grafana dashboard for checkout", "grafana_dashboard_queries", 2},
		{"Prior conversation for context (JSON): Loki\nCurrent question: hello", "", 0},
		{"Website down", "PromQL", 3},
	} {
		r, err := s.RunChatAgent(context.Background(), ChatAgentRequest{Message: tc.message})
		if err != nil {
			t.Fatal(err)
		}
		if len(r.Skills) != tc.n || !strings.Contains(model.requests[len(model.requests)-1].System, tc.want) {
			t.Errorf("%s: %v", tc.message, r.Skills)
		}
	}
}
