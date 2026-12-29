// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"strings"
	"time"

	"github.com/shree1071/fulcrum/internal/providers"
)

const (
	cartDemoID = "boutique-cart-demo"
	cartNS     = "boutique-cart-demo"
	cartAlert  = "BoutiqueCartHomepageHTTP500"
	cartRef    = "podchaos/fulcrum-cart-pod-failure"
	cartURL    = "http://127.0.0.1:8084/"
	cartQuery  = `kube_deployment_status_replicas_available{namespace="boutique-cart-demo",deployment=~"frontend|cartservice|currencyservice"}`
)

func demoID(id string) bool { return id == currencyDemoID || id == cartDemoID }
func cartDemoTrigger(r TriggerRequest) bool {
	return demoProbe(r) && r.Namespace == cartNS && r.Workload == "cartservice" && r.AlertName == cartAlert
}

// Only retain the timestamp and classified error. Do not store session IDs,
// headers, addresses or arbitrary frontend log text in the PR or Gemini prompt.
func cartLog(data []byte, since time.Time) string {
	for _, line := range strings.Split(strings.TrimSpace(string(data)), "\n") {
		ts, body, ok := strings.Cut(line, " ")
		at, err := time.Parse(time.RFC3339Nano, ts)
		var entry struct{ Error string }
		if !ok || err != nil || at.Before(since) || json.Unmarshal([]byte(body), &entry) != nil {
			continue
		}
		if strings.HasPrefix(entry.Error, "could not retrieve cart: rpc error: code = Unavailable") {
			return ts + " could not retrieve cart (gRPC Unavailable)"
		}
	}
	return "No matching frontend error for this probe"
}

func (s *Service) investigateCart(ctx context.Context, record demoRecorder) providers.Investigation {
	start := time.Now()
	injection, active := demoInjection(labRead(ctx, cartNS, cartRef), cartNS, "cartservice", cartRef)
	record(0, providers.ToolCall{Name: "podchaos", Args: `{"namespace":"boutique-cart-demo","name":"fulcrum-cart-pod-failure"}`}, injection, 0, time.Since(start))
	start = time.Now()
	ready := demoReadiness(labRead(ctx, cartNS, "deployment", "frontend", "cartservice"), "cartservice")
	record(1, providers.ToolCall{Name: "deployments", Args: `{"namespace":"boutique-cart-demo"}`}, ready, 0, time.Since(start))
	probeAt := time.Now()
	status, failed := demoHTTP(ctx, cartURL, "could not retrieve cart")
	record(2, providers.ToolCall{Name: "storefront", Args: `{"url":"http://127.0.0.1:8084/"}`}, status, 0, time.Since(probeAt))
	start = time.Now()
	logs, _ := exec.CommandContext(ctx, "kubectl", "--context", labContext, "-n", cartNS, "logs", "deployment/frontend", "--timestamps", "--tail=80", "--since=15s").Output()
	line := cartLog(logs, probeAt.Add(-time.Second))
	record(3, providers.ToolCall{Name: "frontend_logs", Args: `{"namespace":"boutique-cart-demo","deployment":"frontend","since":"15s"}`}, line, 0, time.Since(start))
	start = time.Now()
	req := SnapshotRequest{Query: cartQuery, Title: "Cart demo · available replicas", Unit: "replicas", WindowMinutes: 5, StepSeconds: 3}
	queryCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	snap, err := s.CaptureMetricSnapshot(queryCtx, req)
	out := "No Prometheus samples for the cart lab"
	if err == nil && snap != nil && len(snap.Series) > 0 {
		if data, e := json.Marshal(snap); e == nil {
			out = string(data)
		}
	}
	args, _ := json.Marshal(req)
	record(4, providers.ToolCall{Name: "prometheus_query_range", Args: string(args)}, out, 0, time.Since(start))
	if !active || !failed || !strings.Contains(line, "gRPC Unavailable") {
		return providers.Investigation{Title: "Cart lookup needs corroboration", Verdict: providers.VerdictInconclusive, DataGaps: []string{"Check active cart PodChaos, homepage HTTP 500 and the frontend gRPC error together."}}
	}
	return demoDecision(ctx, s.demoClient(), []string{injection, ready, status, line}, cartDemoID)
}

func cartMetricSummary(r *IncidentRecord) string {
	var snapshot MetricSnapshot
	if len(r.Steps) < 5 || json.Unmarshal([]byte(r.Steps[4].Output), &snapshot) != nil || snapshot.Query != cartQuery {
		return "Prometheus snapshot unavailable."
	}
	var rows []string
	for _, series := range snapshot.Series {
		dep := series.Labels["deployment"]
		if len(series.Points) == 0 || (dep != "frontend" && dep != "cartservice" && dep != "currencyservice") {
			continue
		}
		last := series.Points[len(series.Points)-1]
		rows = append(rows, fmt.Sprintf("%s %.0f", dep, last.Value))
	}
	if len(rows) == 0 {
		return "No matching Prometheus samples."
	}
	return "Available replicas at " + time.Unix(snapshot.End, 0).UTC().Format(time.RFC3339) + " (scrapes can lag the probe) · " + strings.Join(rows, ", ")
}
