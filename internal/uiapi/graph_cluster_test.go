// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestGraphHTTPSeparatesProbes(t *testing.T) {
	data := []byte(`{"http.req.path":"/_healthz","http.resp.status":200,"http.resp.took_ms":1}
{"http.req.path":"/cart","http.resp.status":500,"http.resp.took_ms":71}
{"http.req.path":"/cart","http.resp.status":200,"http.resp.took_ms":6}
{"message":"request started"}`)
	h := frontendHTTP(data)
	if h.Requests != 2 || h.Probes != 1 || h.Errors != 1 || h.P95 != 71 {
		t.Fatal(h)
	}
}

func TestGraphImpactStopsAtScaledCallers(t *testing.T) {
	g := serviceGraph{Edges: [][]string{{"job", "db"}, {"web", "job"}, {"api", "db"}}}
	s := graphSnapshot{Health: map[string]string{"job": "scaled", "db": "down", "web": "up", "api": "up"}, Impact: map[string][]string{}}
	s.calculateImpact(g)
	if strings.Join(s.Impact["db"], ",") != "api" {
		t.Fatal(s.Impact)
	}
}

func TestGraphCluster(t *testing.T) {
	data := []byte(`{"items":[
 {"kind":"Deployment","metadata":{"name":"web"},"spec":{"replicas":1,"template":{"spec":{"containers":[{"env":[{"name":"DB_ADDR","value":"db:123"},{"name":"PASSWORD","value":"never-emit"}]}]}}},"status":{"readyReplicas":1}},
 {"kind":"Deployment","metadata":{"name":"db"},"spec":{"replicas":1}},
 {"kind":"Deployment","metadata":{"name":"worker"},"spec":{"replicas":0}},
 {"kind":"Pod","metadata":{"labels":{"app":"web"}},"status":{"containerStatuses":[{"restartCount":3}]}}
 ]}`)
	c, err := clusterGraph(data)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(c)
	if len(c.Graph.Edges) != 1 || c.Snapshot.Health["worker"] != "scaled" || c.Snapshot.Health["db"] != "down" || strings.Join(c.Snapshot.Impact["db"], "") != "web" || c.Snapshot.Runtime["web"].Restarts != 3 || !strings.Contains(string(raw), "DB_ADDR") || strings.Contains(string(raw), "never-emit") {
		t.Fatal(string(raw))
	}
}
