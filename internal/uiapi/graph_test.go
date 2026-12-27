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

func TestGraphUpdates(t *testing.T) {
	up := "0"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"status":"success","data":{"result":[{"metric":{"job":"db"},"values":[[%d,"%s"]]},{"metric":{"job":"web"},"values":[[1,"1"]]}]}}`, time.Now().Unix(), up)
	}))
	defer srv.Close()
	t.Setenv("FULCRUM_GRAPH_PROMETHEUS_URL", srv.URL)
	h := NewHandler(&Service{})
	for _, state := range []string{"down", "up"} {
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, httptest.NewRequest("POST", "/api/graph", strings.NewReader(`{"nodes":["web","api","db"],"edges":[["web","api"],["api","db"],["api","web"]]}`)))
		var snapshot struct {
			Health map[string]string
			Impact map[string][]string
		}
		if rr.Code != 200 || json.Unmarshal(rr.Body.Bytes(), &snapshot) != nil || snapshot.Health["db"] != state || snapshot.Health["web"] != "unknown" {
			t.Fatal(rr.Body.String())
		}
		if (state == "down" && strings.Join(snapshot.Impact["db"], ",") != "api,web") || (state == "up" && len(snapshot.Impact) > 0) {
			t.Fatal(snapshot)
		}
		up = "1"
	}
}
func TestGraphInvestigation(t *testing.T) {
	t.Setenv("FULCRUM_GRAPH_PROMETHEUS_URL", "")
	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	model := &scriptedChatModel{}
	svc.SetChatModel(model)
	rr := httptest.NewRecorder()
	NewHandler(svc).ServeHTTP(rr, httptest.NewRequest("POST", "/api/chat", strings.NewReader(`{"message":"Investigate api","workload":"api","graph":{"nodes":["web","api","db","cache"],"edges":[["web","api"],["api","db"],["db","cache"]],"source":"prometheus"}}`)))
	if rr.Code != 200 || len(model.requests) != 1 {
		t.Fatal(rr.Body.String())
	}
	req := model.requests[0]
	for _, want := range []string{`"dependencies":["db","cache"]`, `"callers":["web"]`, `"api":"unknown"`} {
		if !strings.Contains(req.Messages[0].Content, want) {
			t.Fatal(req.Messages[0].Content)
		}
	}
	for _, tool := range req.Tools {
		if tool.Name == "send_github_pr" || tool.Name == "pod_status" {
			t.Fatal(tool.Name)
		}
	}
}

func TestOfflineGraphSimulation(t *testing.T) {
	svc := &Service{forceOffline: true}
	var req ChatAgentRequest
	if err := json.Unmarshal([]byte(`{"message":"Trace web","workload":"web","graph":{"nodes":["web","api","db"],"edges":[["web","api"],["api","db"]],"simulation":"db"}}`), &req); err != nil {
		t.Fatal(err)
	}
	res, err := svc.RunChatAgent(t.Context(), req)
	if err != nil || res.Status != "completed" || !strings.Contains(res.Answer, "Simulation") || !strings.Contains(res.Answer, "web -> api -> db") || len(res.Steps) != 1 {
		t.Fatalf("%+v %v", res, err)
	}
}
