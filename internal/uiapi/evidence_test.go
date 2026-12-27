// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestChatRetainsGraphEvidence(t *testing.T) {
	now := time.Now().Unix()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"status":"success","data":{"result":[{"metric":{"job":"db"},"values":[[%d,"1"],[%d,"0"]]}]}}`, now-20, now)
	}))
	defer srv.Close()
	t.Setenv("FULCRUM_GRAPH_PROMETHEUS_URL", srv.URL)
	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	model := &scriptedChatModel{}
	svc.SetChatModel(model)
	var req ChatAgentRequest
	if err := json.Unmarshal([]byte(`{"message":"why","workload":"web","graph":{"nodes":["web","db"],"edges":[["web","db"]]}}`), &req); err != nil {
		t.Fatal(err)
	}
	res, err := svc.RunChatAgent(t.Context(), req)
	if err != nil || len(res.Steps) != 1 || res.Steps[0].EvidenceID != "EV-001" {
		t.Fatalf("%+v %v", res, err)
	}
	output := res.Steps[0].Output
	if !strings.Contains(output, fmt.Sprintf(`"db":[[%d,1],[%d,0]]`, now-20, now)) || !strings.Contains(model.requests[0].Messages[0].Content, "[EV-001] "+output) {
		t.Fatal(output)
	}
}

func TestChatResearchScopedIncident(t *testing.T) {
	svc := &Service{forceOffline: true, incidents: map[string]*IncidentRecord{"i": {ID: "i", Title: "Checkout outage", Workload: "checkout", Steps: []ToolEvent{{Step: 1, Tool: "query_logs", Output: "timeout"}}}}}
	var req ChatAgentRequest
	if err := json.Unmarshal([]byte(`{"message":"Research issue","incident_id":"i"}`), &req); err != nil {
		t.Fatal(err)
	}
	res, err := svc.RunChatAgent(t.Context(), req)
	if err != nil || res.Status != "completed" || !strings.Contains(res.Answer, "Checkout outage") || len(res.Steps) != 1 || !strings.Contains(res.Answer, "[EV-001]") {
		t.Fatalf("%+v %v", res, err)
	}
}

func TestChatReportArtifact(t *testing.T) {
	svc := &Service{forceOffline: true, incidents: map[string]*IncidentRecord{"inc": {ID: "inc", Title: "Checkout outage", Workload: "checkout", Steps: []ToolEvent{{Tool: "query_logs", Output: "connection refused"}}}}}
	res, err := svc.RunChatAgent(t.Context(), ChatAgentRequest{IncidentID: "inc", Message: "Research issue"})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(res)
	var payload struct {
		Report string `json:"report_md"`
	}
	if json.Unmarshal(raw, &payload) != nil || !strings.Contains(payload.Report, "connection refused") || !strings.Contains(payload.Report, "[EV-001]") || payload.Report == res.Answer {
		t.Fatal(string(raw))
	}
}
