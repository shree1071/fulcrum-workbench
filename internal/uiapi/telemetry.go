// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// TelemetryEvent is one line of live evidence from the demo stack, normalized
// across services so the dashboard can render a single timeline.
type TelemetryEvent struct {
	ID        string `json:"id"`
	Timestamp string `json:"timestamp"`
	Service   string `json:"service"`
	Level     string `json:"level"` // INFO | WARN | ERROR | FATAL
	Message   string `json:"message"`
	Source    string `json:"source"` // logs | health | container
}

// ServiceBucket holds one 10-second rolling telemetry window for a microservice.
type ServiceBucket struct {
	TS       string  `json:"ts"`
	RPS      float64 `json:"rps"`
	ErrorPct float64 `json:"error_pct"`
	P95Ms    int     `json:"p95_ms"`
	Requests int     `json:"requests"`
	Errors   int     `json:"errors"`
}

// ServiceTelemetry summarizes live request rate, error ratio, p95 latency, and
// 10-bucket history for one service in the topology map.
type ServiceTelemetry struct {
	Name          string          `json:"name"`
	Layer         string          `json:"layer"`  // ENTRY | L1 | DOWNSTREAM
	Role          string          `json:"role"`   // GATEWAY | ORCHESTRATOR | DATA SERVICE
	Status        string          `json:"status"` // healthy | degraded | down | offline
	IsOrigin      bool            `json:"is_origin"`
	RPS           float64         `json:"rps"`
	ErrorPct      float64         `json:"error_pct"`
	PeakErrorPct  float64         `json:"peak_error_pct"`
	P95Ms         int             `json:"p95_ms"`
	BaselineP95Ms int             `json:"baseline_p95_ms"`
	Buckets       []ServiceBucket `json:"buckets"`
}

// ServiceEdge captures directional call-graph traffic and error ratio between two services.
type ServiceEdge struct {
	From     string  `json:"from"`
	To       string  `json:"to"`
	RPS      float64 `json:"rps"`
	ErrorPct float64 `json:"error_pct"`
	Healthy  bool    `json:"healthy"`
}

// TelemetrySnapshot is the live state of the demo stack: container status, the
// storefront health probe, recent log lines, and live service topology metrics.
type TelemetrySnapshot struct {
	CheckedAt  string                  `json:"checked_at"`
	Running    bool                    `json:"running"`
	Healthy    bool                    `json:"healthy"`
	HTTPStatus int                     `json:"http_status"`
	FaultMode  string                  `json:"fault_mode,omitempty"`
	Error      string                  `json:"error,omitempty"`
	Containers []DockerContainerStatus `json:"containers"`
	Events     []TelemetryEvent        `json:"events"`
	Services   []ServiceTelemetry      `json:"services"`
	Edges      []ServiceEdge           `json:"edges"`
}

// Telemetry returns a live snapshot of the demo stack. It is the read-only
// evidence source behind the logs dashboard: container state from docker, the
// storefront health probe, and recent logs from the checkout API.
func (s *Service) Telemetry(ctx context.Context) TelemetrySnapshot {
	st := ProbeDockerEcommerce(ctx)
	snap := TelemetrySnapshot{
		CheckedAt:  time.Now().UTC().Format(time.RFC3339),
		Running:    st.Running,
		Healthy:    st.Healthy,
		HTTPStatus: st.HTTPStatus,
		FaultMode:  st.FaultMode,
		Error:      st.ErrorDetail,
		Containers: st.Containers,
		Events:     []TelemetryEvent{},
	}

	// Container lifecycle events.
	for _, c := range st.Containers {
		level := "INFO"
		if !strings.EqualFold(c.State, "running") {
			level = "ERROR"
		}
		snap.Events = append(snap.Events, TelemetryEvent{
			ID:        "container-" + c.Name,
			Timestamp: snap.CheckedAt,
			Service:   c.Name,
			Level:     level,
			Message:   fmt.Sprintf("state=%s status=%q ports=%s", c.State, c.Status, c.Ports),
			Source:    "container",
		})
	}

	// Storefront health probe.
	healthLevel := "INFO"
	healthMsg := fmt.Sprintf("GET /api/health -> HTTP %d", st.HTTPStatus)
	if !st.Healthy {
		healthLevel = "ERROR"
		if st.ErrorDetail != "" {
			healthMsg += " — " + st.ErrorDetail
		}
	}
	snap.Events = append(snap.Events, TelemetryEvent{
		ID:        "health-storefront",
		Timestamp: snap.CheckedAt,
		Service:   "fulcrum-storefront",
		Level:     healthLevel,
		Message:   healthMsg,
		Source:    "health",
	})

	// Recent checkout-api and storefront logs from their in-process ring buffers (when local compose is active).
	if len(st.Containers) > 0 {
		snap.Events = append(snap.Events, fetchServiceLogs(ctx, defaultCheckoutAPI+"/admin/logs", "fulcrum-checkout-api")...)
		snap.Events = append(snap.Events, fetchServiceLogs(ctx, defaultStorefront+"/admin/logs", "fulcrum-storefront")...)
	}

	// Live rolling 9-service Online Boutique topology & Chaos Mesh event stream.
	syncLiveChaosFault(ctx)
	var boutiqueEvents []TelemetryEvent
	var chaosMode string
	snap.Services, snap.Edges, boutiqueEvents, chaosMode = defaultBoutiqueChaos.buildTopologySnapshot(st.Containers)
	snap.Events = append(snap.Events, boutiqueEvents...)
	if chaosMode != "" && chaosMode != "healthy" {
		snap.FaultMode = chaosMode
		snap.Healthy = false
		snap.HTTPStatus = 503
		snap.Running = true
	} else if len(st.Containers) == 0 {
		snap.Running = true
		snap.Healthy = true
		snap.HTTPStatus = 200
	}

	// Ground the topology map in REAL live Prometheus deployment readiness and storefront HTTP probes
	// so failing services stay visibly red until actually recovered — even if kubectl/Chaos Mesh lags.
	s.applyLiveBoutiqueHealth(ctx, &snap)

	// Newest first, stable for equal timestamps.
	sort.SliceStable(snap.Events, func(i, j int) bool {
		return snap.Events[i].Timestamp > snap.Events[j].Timestamp
	})
	return snap
}

type liveBoutiqueHealthSample struct {
	fetchedAt   time.Time
	unavailable map[string]float64 // deployment -> unavailable replica count
	storeStatus int                // HTTP status of http://127.0.0.1:8081/ (0 if unreachable)
}

var (
	liveHealthMu     sync.Mutex
	liveHealthCached liveBoutiqueHealthSample
)

func resetLiveHealthCache() {
	liveHealthMu.Lock()
	liveHealthCached = liveBoutiqueHealthSample{}
	liveHealthMu.Unlock()
}

func boutiqueDeploymentToNode(dep string) string {
	switch strings.ToLower(strings.TrimSpace(dep)) {
	case "currencyservice":
		return "currency"
	case "paymentservice":
		return "payment"
	case "checkoutservice":
		return "checkout"
	case "cartservice":
		return "cart"
	case "productcatalogservice":
		return "catalog"
	case "shippingservice":
		return "shipping"
	case "recommendationservice":
		return "recommendation"
	case "redis-cart":
		return "inventory"
	case "frontend":
		return "frontend"
	default:
		return strings.TrimSuffix(strings.ToLower(strings.TrimSpace(dep)), "service")
	}
}

func (s *Service) sampleLiveBoutiqueHealth(ctx context.Context) liveBoutiqueHealthSample {
	liveHealthMu.Lock()
	if !liveHealthCached.fetchedAt.IsZero() && time.Since(liveHealthCached.fetchedAt) < 5*time.Second {
		cp := liveHealthCached
		liveHealthMu.Unlock()
		return cp
	}
	liveHealthMu.Unlock()

	sample := liveBoutiqueHealthSample{
		fetchedAt:   time.Now(),
		unavailable: map[string]float64{},
	}
	ns := nonEmpty(strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_NAMESPACE")), "boutique")
	if promURL := s.observabilityConfig().promURL; promURL != "" {
		qctx, cancel := context.WithTimeout(ctx, 2*time.Second)
		endpoint := strings.TrimRight(promURL, "/") + "/api/v1/query?query=" + url.QueryEscape(fmt.Sprintf(`kube_deployment_status_replicas_unavailable{namespace="%s"} > 0`, ns))
		if req, err := http.NewRequestWithContext(qctx, http.MethodGet, endpoint, nil); err == nil {
			if resp, rerr := (&http.Client{Timeout: 2 * time.Second}).Do(req); rerr == nil {
				var payload struct {
					Status string `json:"status"`
					Data   struct {
						Result []struct {
							Metric map[string]string `json:"metric"`
							Value  []any             `json:"value"`
						} `json:"result"`
					} `json:"data"`
				}
				if json.NewDecoder(resp.Body).Decode(&payload) == nil && payload.Status == "success" {
					for _, r := range payload.Data.Result {
						dep := strings.TrimSpace(r.Metric["deployment"])
						if dep == "" || len(r.Value) < 2 {
							continue
						}
						if raw, ok := r.Value[1].(string); ok {
							if v, perr := strconv.ParseFloat(raw, 64); perr == nil && v > 0 {
								sample.unavailable[dep] = v
							}
						}
					}
				}
				_ = resp.Body.Close()
			}
		}
		cancel()
	}

	pctx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	if req, err := http.NewRequestWithContext(pctx, http.MethodGet, "http://127.0.0.1:8081/", nil); err == nil {
		if resp, perr := (&http.Client{Timeout: 1500 * time.Millisecond}).Do(req); perr == nil {
			sample.storeStatus = resp.StatusCode
			_ = resp.Body.Close()
		}
	}
	cancel()

	liveHealthMu.Lock()
	liveHealthCached = sample
	liveHealthMu.Unlock()
	return sample
}

func (s *Service) applyLiveBoutiqueHealth(ctx context.Context, snap *TelemetrySnapshot) {
	if s.observabilityConfig().promURL == "" && strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_KUBE_CONTEXT")) == "" {
		return
	}
	applyLiveHealthOverlay(snap, s.sampleLiveBoutiqueHealth(ctx))
}

func applyLiveHealthOverlay(snap *TelemetrySnapshot, sample liveBoutiqueHealthSample) {
	if len(sample.unavailable) == 0 && sample.storeStatus < 500 {
		return
	}
	downNodes := map[string]bool{}
	for dep, count := range sample.unavailable {
		node := boutiqueDeploymentToNode(dep)
		downNodes[node] = true
		snap.Events = append(snap.Events, TelemetryEvent{
			ID:        "live-unavail-" + dep,
			Timestamp: snap.CheckedAt,
			Service:   dep,
			Level:     "ERROR",
			Message:   fmt.Sprintf("Deployment %s has %.0f unavailable replica(s) — live Prometheus alert active", dep, count),
			Source:    "health",
		})
	}
	if sample.storeStatus >= 500 {
		snap.Healthy = false
		snap.HTTPStatus = sample.storeStatus
		snap.FaultMode = nonEmpty(snap.FaultMode, "live-outage")
		snap.Events = append(snap.Events, TelemetryEvent{
			ID:        "live-storefront-500",
			Timestamp: snap.CheckedAt,
			Service:   "frontend",
			Level:     "ERROR",
			Message:   fmt.Sprintf("GET http://127.0.0.1:8081/ -> HTTP %d (live storefront returning errors)", sample.storeStatus),
			Source:    "health",
		})
	} else if len(downNodes) > 0 {
		snap.Healthy = false
		snap.HTTPStatus = 503
		snap.FaultMode = nonEmpty(snap.FaultMode, "live-outage")
	}

	callersOfDown := map[string]bool{}
	for i := range snap.Edges {
		e := &snap.Edges[i]
		if downNodes[e.To] {
			e.Healthy = false
			e.ErrorPct = 100
			callersOfDown[e.From] = true
		}
	}
	// Mark services calling degraded callers as degraded only one hop further (frontend).
	for i := range snap.Edges {
		e := &snap.Edges[i]
		if callersOfDown[e.To] && e.From == "frontend" && !downNodes[e.From] {
			e.Healthy = false
			if e.ErrorPct < 50 {
				e.ErrorPct = 78
			}
			callersOfDown["frontend"] = true
		}
	}

	for i := range snap.Services {
		sv := &snap.Services[i]
		if downNodes[sv.Name] {
			sv.Status = "down"
			sv.IsOrigin = true
			sv.RPS = 0
			sv.ErrorPct = 100
			sv.PeakErrorPct = 100
			if len(sv.Buckets) > 0 {
				last := &sv.Buckets[len(sv.Buckets)-1]
				last.ErrorPct = 100
				last.RPS = 0
			}
		} else if sv.Name == "frontend" && sample.storeStatus >= 500 {
			sv.Status = "down"
			sv.ErrorPct = 100
			sv.PeakErrorPct = 100
			if len(sv.Buckets) > 0 {
				sv.Buckets[len(sv.Buckets)-1].ErrorPct = 100
			}
		} else if callersOfDown[sv.Name] {
			sv.Status = "degraded"
			if sv.ErrorPct < 75 {
				sv.ErrorPct = 78
			}
			if sv.PeakErrorPct < sv.ErrorPct {
				sv.PeakErrorPct = sv.ErrorPct
			}
			if len(sv.Buckets) > 0 {
				sv.Buckets[len(sv.Buckets)-1].ErrorPct = sv.ErrorPct
			}
		}
	}
}

func fetchServiceLogs(ctx context.Context, url, service string) []TelemetryEvent {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil
	}
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil
	}
	var payload struct {
		Logs []string `json:"logs"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil
	}
	out := make([]TelemetryEvent, 0, len(payload.Logs))
	for i, line := range payload.Logs {
		out = append(out, parseLogLine(i, service, line))
	}
	return out
}

func fetchMetricsBuckets(ctx context.Context, url string) (primary []ServiceBucket, redis []ServiceBucket) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, nil
	}
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		if resp != nil {
			_ = resp.Body.Close()
		}
		return nil, nil
	}
	defer func() { _ = resp.Body.Close() }()
	var payload struct {
		Buckets      []ServiceBucket `json:"buckets"`
		RedisBuckets []ServiceBucket `json:"redis_buckets"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, nil
	}
	return payload.Buckets, payload.RedisBuckets
}

func summarizeService(name, layer, role, containerState string, buckets []ServiceBucket, baseP95 int, degraded bool) ServiceTelemetry {
	s := ServiceTelemetry{
		Name:          name,
		Layer:         layer,
		Role:          role,
		Status:        "healthy",
		BaselineP95Ms: baseP95,
		Buckets:       buckets,
	}
	if len(s.Buckets) == 0 {
		now := time.Now().UTC().Truncate(10 * time.Second)
		for i := 9; i >= 0; i-- {
			s.Buckets = append(s.Buckets, ServiceBucket{TS: now.Add(-time.Duration(i*10) * time.Second).Format(time.RFC3339)})
		}
	}
	for i := len(s.Buckets) - 1; i >= 0; i-- {
		if s.Buckets[i].Requests > 0 {
			s.RPS = s.Buckets[i].RPS
			s.ErrorPct = s.Buckets[i].ErrorPct
			s.P95Ms = s.Buckets[i].P95Ms
			break
		}
	}
	for _, b := range s.Buckets {
		if b.ErrorPct > s.PeakErrorPct {
			s.PeakErrorPct = b.ErrorPct
		}
	}
	if containerState == "offline" {
		s.Status = "offline"
	} else if containerState != "running" {
		s.Status = "down"
		s.ErrorPct = 100
		if s.PeakErrorPct < 100 {
			s.PeakErrorPct = 100
		}
	} else if degraded || s.ErrorPct >= 20 {
		s.Status = "degraded"
	}
	return s
}

func containerStateByName(list []DockerContainerStatus, name string) string {
	for _, c := range list {
		if c.Name == name {
			return strings.ToLower(c.State)
		}
	}
	return "offline"
}

func buildServiceTopology(ctx context.Context, st DockerEcommerceStatus) ([]ServiceTelemetry, []ServiceEdge) {
	sfBuckets, _ := fetchMetricsBuckets(ctx, defaultStorefront+"/admin/metrics")
	coBuckets, rdBuckets := fetchMetricsBuckets(ctx, defaultCheckoutAPI+"/admin/metrics")

	sfState := containerStateByName(st.Containers, "fulcrum-storefront")
	coState := containerStateByName(st.Containers, "fulcrum-checkout-api")
	rdState := containerStateByName(st.Containers, "fulcrum-redis")

	fault := st.FaultMode != "" && st.FaultMode != "healthy"
	sf := summarizeService("storefront", "ENTRY", "GATEWAY", sfState, sfBuckets, 18, sfState == "running" && !st.Healthy)
	co := summarizeService("checkout-api", "L1", "ORCHESTRATOR", coState, coBuckets, 14, fault || (coState == "running" && !st.Healthy && rdState == "running"))
	rd := summarizeService("redis", "DOWNSTREAM", "DATA SERVICE", rdState, rdBuckets, 5, st.FaultMode == "redis_unreachable")

	// Identify the failure origin closest to downstream dependency.
	if rd.Status == "down" || rd.Status == "degraded" {
		rd.IsOrigin = true
	} else if co.Status == "down" || co.Status == "degraded" {
		co.IsOrigin = true
	} else if sf.Status == "down" || sf.Status == "degraded" {
		sf.IsOrigin = true
	}

	edges := []ServiceEdge{
		{From: "storefront", To: "checkout-api", RPS: co.RPS, ErrorPct: co.ErrorPct, Healthy: co.Status == "healthy"},
		{From: "checkout-api", To: "redis", RPS: rd.RPS, ErrorPct: rd.ErrorPct, Healthy: rd.Status == "healthy"},
	}
	return []ServiceTelemetry{sf, co, rd}, edges
}

// parseLogLine extracts the timestamp and level from the demo services' log
// format: "2026-12-12T22:00:00.000Z [ERROR] checkout-api(v2.4.1): message".
func parseLogLine(idx int, service, line string) TelemetryEvent {
	ev := TelemetryEvent{
		ID:      fmt.Sprintf("log-%s-%d", service, idx),
		Service: service,
		Level:   "INFO",
		Message: line,
		Source:  "logs",
	}
	rest := line
	// Only treat the first token as a timestamp when it actually parses as
	// RFC3339; otherwise a log line that starts with an ordinary word would
	// lose it (and get a fabricated "now" timestamp).
	if sp := strings.Index(rest, " "); sp > 0 {
		if ts, err := time.Parse(time.RFC3339Nano, rest[:sp]); err == nil {
			ev.Timestamp = ts.UTC().Format(time.RFC3339Nano)
			rest = strings.TrimSpace(rest[sp+1:])
		}
	}
	if strings.HasPrefix(rest, "[") {
		if end := strings.Index(rest, "]"); end > 0 {
			ev.Level = strings.ToUpper(rest[1:end])
			rest = strings.TrimSpace(rest[end+1:])
		}
	}
	if ev.Timestamp == "" {
		ev.Timestamp = time.Now().UTC().Format(time.RFC3339)
	}
	ev.Message = rest
	return ev
}
