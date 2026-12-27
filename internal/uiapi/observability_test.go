// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/shree1071/fulcrum/internal/providers"
)

func TestObservabilityConfigureAndStatus(t *testing.T) {
	promSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/status/buildinfo":
			_, _ = w.Write([]byte(`{"status":"success","data":{"version":"2.53.0"}}`))
		case "/api/v1/query":
			_, _ = w.Write([]byte(`{"status":"success","data":{"resultType":"vector","result":[{"metric":{"job":"api"},"value":[1700000000,"1"]}]}}`))
		case "/api/v1/rules":
			_, _ = w.Write([]byte(`{"status":"success","data":{"groups":[{"name":"alerts","file":"a.yml","rules":[{"type":"alerting","name":"HighErrors","query":"rate(err[5m]) > 0.1","state":"firing","health":"ok"}]}]}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer promSrv.Close()

	grafSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer secret-graf-token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/health":
			_, _ = w.Write([]byte(`{"version":"11.2.0"}`))
		case "/api/datasources":
			_, _ = w.Write([]byte(`[{"uid":"prom-main","type":"prometheus","isDefault":true}]`))
		case "/api/search":
			_, _ = w.Write([]byte(`[{"uid":"fulcrum-1","title":"Fulcrum Overview","url":"/d/fulcrum-1/overview","folderTitle":"SRE","tags":["sre"]}]`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer grafSrv.Close()

	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}

	if _, err := svc.ConfigureObservability(context.Background(), ObservabilityConfigureRequest{
		PrometheusURL: "ftp://bad-scheme",
	}); err == nil {
		t.Fatal("expected invalid scheme error")
	}

	st, err := svc.ConfigureObservability(context.Background(), ObservabilityConfigureRequest{
		PrometheusURL: promSrv.URL,
		GrafanaURL:    grafSrv.URL,
		GrafanaToken:  "secret-graf-token",
	})
	if err != nil {
		t.Fatalf("ConfigureObservability: %v", err)
	}
	raw, _ := json.Marshal(st)
	if strings.Contains(string(raw), "secret-graf-token") {
		t.Fatalf("token leaked in status JSON: %s", string(raw))
	}
	if !st.PrometheusReachable || st.PrometheusFlavor != "prometheus" || st.PrometheusAlerts != 1 || st.PrometheusFiring != 1 {
		t.Fatalf("unexpected prom status: %+v", st)
	}
	if !st.GrafanaReachable || st.GrafanaVersion != "11.2.0" || st.GrafanaDatasourceUID != "prom-main" {
		t.Fatalf("unexpected grafana status: %+v", st)
	}
	if !strings.Contains(st.SampleExploreURL, grafSrv.URL+"/explore?") || !strings.Contains(st.SampleExploreURL, "prom-main") {
		t.Fatalf("unexpected explore url: %q", st.SampleExploreURL)
	}

	// Verify /api/graph picks up the UI-configured Prometheus URL too.
	rr := httptest.NewRecorder()
	NewHandler(svc).ServeHTTP(rr, httptest.NewRequest("POST", "/api/graph", strings.NewReader(`{"nodes":["api"],"edges":[],"source":"prometheus"}`)))
	if rr.Code != 200 || !strings.Contains(rr.Body.String(), `"source":"prometheus"`) {
		t.Fatalf("graph handler did not use configured prom url: %d %s", rr.Code, rr.Body.String())
	}

	// Verify Grafana dashboard search tool returns clickable full URLs.
	var dashTool chatTool
	for _, tool := range svc.ChatTools() {
		if tool.Name() == "grafana_dashboards" {
			dashTool = tool
		}
	}
	if dashTool == nil {
		t.Fatal("grafana_dashboards tool missing")
	}
	out, err := dashTool.Call(context.Background(), `{"query":"fulcrum"}`)
	if err != nil || !strings.Contains(out, grafSrv.URL+"/d/fulcrum-1/overview") {
		t.Fatalf("grafana_dashboards = %q err=%v", out, err)
	}
}

func TestCaptureMetricSnapshotAndChatDigest(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Minute)
	start := now.Add(-60 * time.Minute)
	// Build 150 points so downsampling triggers; place a sharp spike of 27 at index 110.
	values := make([]string, 0, 150)
	peakTS := start.Add(110 * 24 * time.Second).Unix()
	for i := 0; i < 150; i++ {
		v := "2"
		if i == 110 {
			v = "27"
		}
		values = append(values, fmt.Sprintf(`[%d,"%s"]`, start.Add(time.Duration(i)*24*time.Second).Unix(), v))
	}
	promSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/query_range" {
			http.NotFound(w, r)
			return
		}
		fmt.Fprintf(w, `{"status":"success","data":{"resultType":"matrix","result":[{"metric":{"service":"checkout","__name__":"errors"},"values":[%s]}]}}`, strings.Join(values, ","))
	}))
	defer promSrv.Close()

	t.Setenv("PROMETHEUS_URL", promSrv.URL)
	t.Setenv("GRAFANA_URL", "http://127.0.0.1:3000")

	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	model := &scriptedChatModel{
		responses: []providers.CompletionResponse{
			{
				ToolCalls: []providers.ToolCall{{
					ID:   "c1",
					Name: "prometheus_query_range",
					Args: `{"query":"sum(rate(errors[5m]))","title":"Checkout error spike","unit":"errors/s","window_minutes":60}`,
				}},
			},
			{Text: "Errors spiked sharply to 27 errors/s around checkout [EV-001]. Please include a report."},
		},
	}
	svc.SetChatModel(model)

	res, err := svc.RunChatAgent(context.Background(), ChatAgentRequest{
		Message: "Give me a report on the checkout error spike",
	})
	if err != nil || res.Status != "completed" {
		t.Fatalf("RunChatAgent: %+v err=%v", res, err)
	}
	if len(res.Steps) != 1 {
		t.Fatalf("steps = %d, want 1", len(res.Steps))
	}

	var snap MetricSnapshot
	if err := json.Unmarshal([]byte(res.Steps[0].Output), &snap); err != nil {
		t.Fatalf("output not MetricSnapshot JSON: %v", err)
	}
	if snap.Kind != "metric_snapshot" || len(snap.Series) != 1 {
		t.Fatalf("unexpected snapshot: %+v", snap)
	}
	ser := snap.Series[0]
	if ser.Baseline != 2 || ser.Peak != 27 || ser.PeakTS != peakTS {
		t.Fatalf("stats mismatch: baseline=%v peak=%v peakTS=%d want=%d", ser.Baseline, ser.Peak, ser.PeakTS, peakTS)
	}
	if len(ser.Points) > maxSnapshotPoints {
		t.Fatalf("points not downsampled: %d", len(ser.Points))
	}
	foundPeak := false
	for _, p := range ser.Points {
		if p.TS == peakTS && p.Value == 27 {
			foundPeak = true
		}
	}
	if !foundPeak {
		t.Fatal("downsampling dropped the exact peak point")
	}
	if !strings.Contains(snap.GrafanaURL, "http://127.0.0.1:3000/explore?") {
		t.Fatalf("missing Grafana Explore link: %q", snap.GrafanaURL)
	}

	// Ensure LLM saw compact digest, not raw JSON array of points.
	var toolMsg string
	for _, m := range model.requests[1].Messages {
		if m.Role == "tool" {
			toolMsg = m.Content
		}
	}
	if !strings.Contains(toolMsg, "Metric snapshot: Checkout error spike") || strings.Contains(toolMsg, `"points":[`) {
		t.Fatalf("expected compact digest for LLM, got: %s", toolMsg)
	}

	// Ensure report markdown includes the formatted snapshot summary and Grafana link.
	if !strings.Contains(res.ReportMD, "Checkout error spike") || !strings.Contains(res.ReportMD, "Open in Grafana Explore") {
		t.Fatalf("report missing snapshot details: %s", res.ReportMD)
	}
}

func TestGrafanaDashboardQueriesPrefetchedAndLinked(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Minute)
	const expr = `sum by (pod) (container_memory_working_set_bytes{namespace="boutique"}) / 1024 / 1024`
	promSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"status":"success","data":{"resultType":"matrix","result":[{"metric":{"pod":"cartservice"},"values":[[%d,"40"],[%d,"52"]]}]}}`, now.Add(-time.Minute).Unix(), now.Unix())
	}))
	defer promSrv.Close()

	grafSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/search":
			_, _ = w.Write([]byte(`[{"uid":"google-online-boutique","title":"Google Online Boutique Microservices","url":"/d/google-online-boutique/google-online-boutique-microservices","folderTitle":"Online Boutique"}]`))
		case "/api/dashboards/uid/google-online-boutique":
			fmt.Fprintf(w, `{"dashboard":{"panels":[{"id":6,"title":"Memory Working Set by Service","type":"timeseries","fieldConfig":{"defaults":{"unit":"decmbytes"}},"targets":[{"expr":%q}]}]}}`, expr)
		default:
			http.NotFound(w, r)
		}
	}))
	defer grafSrv.Close()

	t.Setenv("PROMETHEUS_URL", promSrv.URL)
	t.Setenv("GRAFANA_URL", grafSrv.URL)

	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	model := &scriptedChatModel{
		responses: []providers.CompletionResponse{
			{
				ToolCalls: []providers.ToolCall{
					{ID: "c1", Name: "prometheus_query_range", Args: fmt.Sprintf(`{"query":%q,"title":"Memory","window_minutes":15}`, expr)},
				},
			},
			{Text: "Done [EV-001]."},
		},
	}
	svc.SetChatModel(model)

	res, err := svc.RunChatAgent(context.Background(), ChatAgentRequest{Message: "Check boutique memory", Namespace: "boutique"})
	if err != nil || res.Status != "completed" {
		t.Fatalf("RunChatAgent: %+v err=%v", res, err)
	}
	// System prompt must already contain the real Grafana panel query.
	if !strings.Contains(model.requests[0].System, expr) || !strings.Contains(model.requests[0].System, "Memory Working Set by Service") {
		t.Fatalf("system prompt missing prefetched Grafana query: %s", model.requests[0].System)
	}
	// Snapshot deep-link must jump directly to viewPanel=6 with exact from/to timestamps!
	var snap MetricSnapshot
	if err := json.Unmarshal([]byte(res.Steps[0].Output), &snap); err != nil {
		t.Fatal(err)
	}
	wantPrefix := grafSrv.URL + "/d/google-online-boutique/google-online-boutique-microservices?viewPanel=6&from="
	if !strings.HasPrefix(snap.GrafanaURL, wantPrefix) || !strings.Contains(snap.GrafanaURL, "&to=") {
		t.Fatalf("GrafanaURL = %q, want prefix %q with &to=", snap.GrafanaURL, wantPrefix)
	}
}

func TestObservabilityNestedRowsAndTokenClearedOnHostChange(t *testing.T) {
	// Nested collapsible row panel (like deploy/observability/grafana/fulcrum.json).
	panels := extractGrafanaPanels([]rawGrafanaPanel{
		{
			ID:    1,
			Title: "Row",
			Type:  "row",
			Panels: []rawGrafanaPanel{
				{
					ID:    42,
					Title: "Error Rate",
					Type:  "timeseries",
					Targets: []struct {
						Expr string `json:"expr"`
					}{{Expr: "rate(errors[5m])"}},
				},
			},
		},
	}, "http://127.0.0.1:3001/d/abc/test")
	if len(panels) != 1 || panels[0].ID != 42 || !strings.HasSuffix(panels[0].PanelURL, "?viewPanel=42") {
		t.Fatalf("nested row extraction failed: %+v", panels)
	}

	// Changing grafana_url without a new token must clear the old token.
	svc, err := NewService(Options{WorkDir: t.TempDir(), ForceOffline: true})
	if err != nil {
		t.Fatal(err)
	}
	var hostBSawAuth string
	hostB := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hostBSawAuth = r.Header.Get("Authorization")
		_, _ = w.Write([]byte(`{"version":"11.3.0"}`))
	}))
	defer hostB.Close()

	_, _ = svc.ConfigureObservability(context.Background(), ObservabilityConfigureRequest{
		GrafanaURL:   "http://127.0.0.1:19999",
		GrafanaToken: "host-a-secret",
	})
	_, err = svc.ConfigureObservability(context.Background(), ObservabilityConfigureRequest{
		GrafanaURL: hostB.URL,
	})
	if err != nil {
		t.Fatal(err)
	}
	if hostBSawAuth != "" {
		t.Fatalf("bearer token leaked to new Grafana host: %q", hostBSawAuth)
	}
}

func TestApplyLiveHealthOverlayMarksDownAndCallers(t *testing.T) {
	snap := &TelemetrySnapshot{
		CheckedAt: "2026-12-27T18:00:00Z",
		Healthy:   true,
		Services: []ServiceTelemetry{
			{Name: "frontend", Status: "healthy", RPS: 8, Buckets: []ServiceBucket{{ErrorPct: 0, RPS: 8}}},
			{Name: "checkout", Status: "healthy", RPS: 2, Buckets: []ServiceBucket{{ErrorPct: 0, RPS: 2}}},
			{Name: "currency", Status: "healthy", RPS: 18, Buckets: []ServiceBucket{{ErrorPct: 0, RPS: 18}}},
		},
		Edges: []ServiceEdge{
			{From: "frontend", To: "checkout", Healthy: true},
			{From: "checkout", To: "currency", Healthy: true},
		},
	}
	applyLiveHealthOverlay(snap, liveBoutiqueHealthSample{
		unavailable: map[string]float64{"currencyservice": 1},
		storeStatus: 500,
	})
	if snap.Healthy || snap.HTTPStatus != 500 {
		t.Fatalf("expected unhealthy HTTP 500 snapshot, got healthy=%v status=%d", snap.Healthy, snap.HTTPStatus)
	}
	byName := map[string]ServiceTelemetry{}
	for _, sv := range snap.Services {
		byName[sv.Name] = sv
	}
	if byName["currency"].Status != "down" || !byName["currency"].IsOrigin || byName["currency"].ErrorPct != 100 {
		t.Fatalf("expected currency down/origin/100%%, got %+v", byName["currency"])
	}
	if byName["checkout"].Status != "degraded" {
		t.Fatalf("expected checkout degraded, got %+v", byName["checkout"])
	}
	if byName["frontend"].Status != "down" || byName["frontend"].ErrorPct != 100 {
		t.Fatalf("expected frontend down on HTTP 500, got %+v", byName["frontend"])
	}
	if snap.Edges[1].Healthy || snap.Edges[1].ErrorPct != 100 {
		t.Fatalf("expected checkout->currency edge unhealthy/100%%, got %+v", snap.Edges[1])
	}
}
