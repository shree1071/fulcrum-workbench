// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// ChaosExperiment describes one reproducible Chaos Mesh (chaos-mesh.org/v1alpha1)
// fault experiment targeting the Google Cloud Online Boutique microservices stack.
type ChaosExperiment struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"` // PodChaos | NetworkChaos | StressChaos | HTTPChaos | DNSChaos
	Name       string `json:"name"`
	Target     string `json:"target"`
	OriginNode string `json:"origin_node"`
	Manifest   string `json:"manifest"`
	Summary    string `json:"summary"`
	CRDSnippet string `json:"crd_snippet"`
}

// BoutiqueChaosStatus reports the active Chaos Mesh state across the 9 Online Boutique services.
type BoutiqueChaosStatus struct {
	Namespace        string            `json:"namespace"`
	Repo             string            `json:"repo"`
	ClusterReachable bool              `json:"cluster_reachable"`
	ActiveFault      string            `json:"active_fault"`
	ActiveCRD        string            `json:"active_crd,omitempty"`
	ActiveKind       string            `json:"active_kind,omitempty"`
	TargetService    string            `json:"target_service,omitempty"`
	Healthy          bool              `json:"healthy"`
	TotalRPS         float64           `json:"total_rps"`
	FailingCount     int               `json:"failing_count"`
	OriginService    string            `json:"origin_service,omitempty"`
	WorstService     string            `json:"worst_service,omitempty"`
	WorstErrorPct    float64           `json:"worst_error_pct"`
	Experiments      []ChaosExperiment `json:"experiments"`
	CheckedAt        string            `json:"checked_at"`
}

var boutiqueChaosCatalog = []ChaosExperiment{
	{
		ID:         "pod-kill",
		Kind:       "PodChaos",
		Name:       "Kill paymentservice pods",
		Target:     "paymentservice",
		OriginNode: "payment",
		Manifest:   "01-payment-pod-kill.yaml",
		Summary:    "Terminates paymentservice pods immediately (gracePeriod: 0), cascading 95% errors through checkout to frontend.",
		CRDSnippet: "apiVersion: chaos-mesh.org/v1alpha1\nkind: PodChaos\nmetadata:\n  name: online-boutique-payment-pod-kill\n  namespace: boutique\nspec:\n  action: pod-kill\n  mode: all\n  selector:\n    labelSelectors: { app: paymentservice }",
	},
	{
		ID:         "network-delay",
		Kind:       "NetworkChaos",
		Name:       "Inject 450ms checkout->payment delay",
		Target:     "paymentservice",
		OriginNode: "payment",
		Manifest:   "02-checkout-payment-network-delay.yaml",
		Summary:    "Adds 450ms +- 50ms latency between checkoutservice and paymentservice, tripping 50ms timeout budgets.",
		CRDSnippet: "apiVersion: chaos-mesh.org/v1alpha1\nkind: NetworkChaos\nmetadata:\n  name: online-boutique-checkout-payment-delay\n  namespace: boutique\nspec:\n  action: delay\n  delay: { latency: \"450ms\", jitter: \"50ms\" }",
	},
	{
		ID:         "partition",
		Kind:       "NetworkChaos",
		Name:       "Isolate shippingservice",
		Target:     "shippingservice",
		OriginNode: "shipping",
		Manifest:   "03-shipping-network-partition.yaml",
		Summary:    "Applies a symmetric network partition blocking gRPC quotes between checkoutservice and shippingservice.",
		CRDSnippet: "apiVersion: chaos-mesh.org/v1alpha1\nkind: NetworkChaos\nmetadata:\n  name: online-boutique-shipping-partition\n  namespace: boutique\nspec:\n  action: partition\n  direction: both",
	},
	{
		ID:         "cpu-stress",
		Kind:       "StressChaos",
		Name:       "Saturate redis-cart CPU & RAM",
		Target:     "redis-cart",
		OriginNode: "inventory",
		Manifest:   "04-redis-cart-cpu-stress.yaml",
		Summary:    "Spawns 2 CPU stressors (95% load) + 128MB memory pressure on redis-cart, stalling cart & catalog lookups.",
		CRDSnippet: "apiVersion: chaos-mesh.org/v1alpha1\nkind: StressChaos\nmetadata:\n  name: online-boutique-redis-cart-cpu-stress\n  namespace: boutique\nspec:\n  stressors: { cpu: { workers: 2, load: 95 }, memory: { size: \"128MB\" } }",
	},
	{
		ID:         "http-abort",
		Kind:       "HTTPChaos",
		Name:       "Abort frontend HTTP requests (503)",
		Target:     "frontend",
		OriginNode: "frontend",
		Manifest:   "05-frontend-http-abort.yaml",
		Summary:    "Aborts HTTP requests at the Online Boutique frontend Envoy/HTTP layer (:8080), making http://localhost:3000 fail immediately.",
		CRDSnippet: "apiVersion: chaos-mesh.org/v1alpha1\nkind: HTTPChaos\nmetadata:\n  name: online-boutique-frontend-http-abort\n  namespace: boutique\nspec:\n  target: Request\n  port: 8080\n  abort: true",
	},
	{
		ID:         "dns-fail",
		Kind:       "DNSChaos",
		Name:       "Corrupt currencyservice DNS",
		Target:     "currencyservice",
		OriginNode: "currency",
		Manifest:   "06-currency-dns-chaos.yaml",
		Summary:    "Returns NXDOMAIN errors for currencyservice* lookups from checkoutservice, breaking quote formatting.",
		CRDSnippet: "apiVersion: chaos-mesh.org/v1alpha1\nkind: DNSChaos\nmetadata:\n  name: online-boutique-currency-dns-error\n  namespace: boutique\nspec:\n  action: error\n  patterns: [\"currencyservice*\"]",
	},
}

type serviceProfile struct {
	name       string
	deployment string
	layer      string
	role       string
	baseRPS    float64
	baseP95    int
}

var boutiqueProfiles = []serviceProfile{
	{name: "frontend", deployment: "frontend", layer: "ENTRY", role: "GATEWAY", baseRPS: 8.05, baseP95: 724},
	{name: "checkout", deployment: "checkoutservice", layer: "L1", role: "ORCHESTRATOR", baseRPS: 1.96, baseP95: 420},
	{name: "recommendation", deployment: "recommendationservice", layer: "L1", role: "SERVICE", baseRPS: 8.11, baseP95: 241},
	{name: "cart", deployment: "cartservice", layer: "L2", role: "SERVICE", baseRPS: 10.22, baseP95: 24},
	{name: "payment", deployment: "paymentservice", layer: "L2", role: "INTEGRATION", baseRPS: 1.96, baseP95: 24},
	{name: "shipping", deployment: "shippingservice", layer: "L2", role: "INTEGRATION", baseRPS: 0.07, baseP95: 90},
	{name: "catalog", deployment: "productcatalogservice", layer: "L2", role: "SERVICE", baseRPS: 18.02, baseP95: 212},
	{name: "currency", deployment: "currencyservice", layer: "DOWNSTREAM", role: "SHARED SERVICE", baseRPS: 18.27, baseP95: 24},
	{name: "inventory", deployment: "redis-cart", layer: "DOWNSTREAM", role: "DATA SERVICE", baseRPS: 18.38, baseP95: 24},
}

type boutiqueChaosState struct {
	mu          sync.Mutex
	activeFault string
	lastTick    time.Time
	tickSeq     int
	history     map[string][]ServiceBucket
	events      []TelemetryEvent
}

func newBoutiqueChaosState() *boutiqueChaosState {
	st := &boutiqueChaosState{
		activeFault: "healthy",
		history:     make(map[string][]ServiceBucket, len(boutiqueProfiles)),
		events:      make([]TelemetryEvent, 0, 64),
	}
	now := time.Now().UTC().Truncate(10 * time.Second)
	for i := 9; i >= 0; i-- {
		ts := now.Add(-time.Duration(i*10) * time.Second)
		st.appendSampleLocked(ts, i)
	}
	st.lastTick = time.Now().UTC()
	st.appendLogLocked("chaos-mesh-controller", "INFO", "Online Boutique (microservices-demo) topology ready: 9 services monitored in namespace boutique", "health")
	return st
}

var defaultBoutiqueChaos = newBoutiqueChaosState()

func normalizeChaosFaultName(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "healthy", "recover", "none", "clear":
		return "healthy"
	case "pod-kill", "http_500", "crash", "payment-pod-kill":
		return "pod-kill"
	case "network-delay", "latency", "delay":
		return "network-delay"
	case "partition", "shipping-partition":
		return "partition"
	case "cpu-stress", "db_timeout", "stop_redis", "redis-stress":
		return "cpu-stress"
	case "http-abort", "bad_config", "abort":
		return "http-abort"
	case "dns-fail", "dns":
		return "dns-fail"
	default:
		return strings.ToLower(strings.TrimSpace(raw))
	}
}

func experimentByID(id string) (ChaosExperiment, bool) {
	for _, exp := range boutiqueChaosCatalog {
		if exp.ID == id {
			return exp, true
		}
	}
	return ChaosExperiment{}, false
}

func computeServiceSample(prof serviceProfile, fault string, tick int) (rps float64, errPct float64, p95 int) {
	wave := math.Sin(float64(tick)*0.55+float64(len(prof.name))) * 0.06
	rps = math.Max(0.05, prof.baseRPS*(1+wave))
	errPct = 0
	p95 = prof.baseP95

	switch fault {
	case "pod-kill":
		switch prof.name {
		case "payment":
			errPct, p95 = 95.0, 5
		case "checkout":
			errPct, p95 = 95.0, 249
		case "frontend":
			errPct, p95 = 23.0, 724
		}
	case "network-delay":
		switch prof.name {
		case "payment":
			errPct, p95 = 42.0, 465
		case "checkout":
			errPct, p95 = 38.0, 512
		case "frontend":
			errPct, p95 = 12.0, 940
		}
	case "partition":
		switch prof.name {
		case "shipping":
			errPct, p95 = 100.0, 2500
		case "checkout":
			errPct, p95 = 84.0, 820
		case "frontend":
			errPct, p95 = 19.0, 890
		}
	case "cpu-stress":
		switch prof.name {
		case "inventory":
			errPct, p95 = 76.0, 380
		case "cart":
			errPct, p95 = 88.0, 440
		case "checkout":
			errPct, p95 = 64.0, 610
		case "frontend":
			errPct, p95 = 18.0, 860
		}
	case "http-abort":
		if prof.name == "frontend" {
			errPct, p95 = 68.0, 610
		}
	case "dns-fail":
		switch prof.name {
		case "currency":
			errPct, p95 = 100.0, 0
		case "checkout":
			errPct, p95 = 78.0, 620
		case "catalog":
			errPct, p95 = 31.0, 490
		case "frontend":
			errPct, p95 = 21.0, 880
		}
	}
	return math.Round(rps*100) / 100, math.Round(errPct*10) / 10, p95
}

func (st *boutiqueChaosState) appendSampleLocked(ts time.Time, jitterSeed int) {
	tsStr := ts.UTC().Format(time.RFC3339)
	for _, prof := range boutiqueProfiles {
		rps, errPct, p95 := computeServiceSample(prof, st.activeFault, st.tickSeq+jitterSeed)
		reqs := max(1, int(math.Round(rps*10)))
		errs := int(math.Round(float64(reqs) * errPct / 100.0))
		bucket := ServiceBucket{
			TS:       tsStr,
			RPS:      rps,
			ErrorPct: errPct,
			P95Ms:    p95,
			Requests: reqs,
			Errors:   errs,
		}
		buf := append(st.history[prof.name], bucket)
		if len(buf) > 10 {
			buf = buf[len(buf)-10:]
		}
		st.history[prof.name] = buf
	}
}

func (st *boutiqueChaosState) appendLogLocked(service, level, msg, source string) {
	ev := TelemetryEvent{
		ID:        fmt.Sprintf("ev-%d-%d", time.Now().UnixNano(), len(st.events)),
		Timestamp: time.Now().UTC().Format(time.RFC3339Nano),
		Service:   service,
		Level:     level,
		Message:   msg,
		Source:    source,
	}
	st.events = append([]TelemetryEvent{ev}, st.events...)
	if len(st.events) > 80 {
		st.events = st.events[:80]
	}
}

func (st *boutiqueChaosState) maybeTickLocked() {
	now := time.Now().UTC()
	if !st.lastTick.IsZero() && now.Sub(st.lastTick) < 1800*time.Millisecond {
		return
	}
	st.tickSeq++
	st.lastTick = now
	st.appendSampleLocked(now, 0)

	switch st.activeFault {
	case "pod-kill":
		st.appendLogLocked("paymentservice", "ERROR", "chaos-mesh PodChaos/online-boutique-payment-pod-kill: gRPC UNAVAILABLE (signingProfile=v9-missing)", "logs")
		st.appendLogLocked("checkoutservice", "ERROR", "rpc error: code = Unavailable desc = Charge(paymentservice:50051) failed after 50ms", "logs")
	case "network-delay":
		st.appendLogLocked("checkoutservice", "WARN", "NetworkChaos delay 450ms detected calling paymentservice:50051 (timeoutMs=50 exceeded)", "logs")
	case "partition":
		st.appendLogLocked("shippingservice", "ERROR", "NetworkChaos partition: gRPC GetQuote timed out from checkoutservice", "logs")
	case "cpu-stress":
		st.appendLogLocked("redis-cart", "ERROR", "StressChaos CPU throttling (95% load): HGETALL command latency p95=380ms", "logs")
	case "http-abort":
		st.appendLogLocked("frontend", "ERROR", "HTTPChaos abort POST /cart/checkout -> HTTP 503 Service Unavailable", "logs")
	case "dns-fail":
		st.appendLogLocked("currencyservice", "ERROR", "DNSChaos NXDOMAIN resolving currencyservice.boutique.svc.cluster.local", "logs")
	default:
		if st.tickSeq%4 == 0 {
			st.appendLogLocked("frontend", "INFO", "GET /cart/checkout 200 OK (loadgenerator synthetic check healthy)", "health")
		}
	}
}

func (st *boutiqueChaosState) buildTopologySnapshot(k8sContainers []DockerContainerStatus) ([]ServiceTelemetry, []ServiceEdge, []TelemetryEvent, string) {
	st.mu.Lock()
	defer st.mu.Unlock()
	st.maybeTickLocked()

	exp, hasExp := experimentByID(st.activeFault)
	svcs := make([]ServiceTelemetry, 0, len(boutiqueProfiles))
	byName := make(map[string]ServiceTelemetry, len(boutiqueProfiles))

	for _, prof := range boutiqueProfiles {
		buckets := append([]ServiceBucket(nil), st.history[prof.name]...)
		latest := ServiceBucket{}
		peakErr := 0.0
		if len(buckets) > 0 {
			latest = buckets[len(buckets)-1]
			for _, b := range buckets {
				if b.ErrorPct > peakErr {
					peakErr = b.ErrorPct
				}
			}
		}
		status := "healthy"
		if latest.ErrorPct >= 15 {
			status = "down"
		} else if latest.ErrorPct >= 5 || latest.P95Ms > int(float64(prof.baseP95)*1.45) {
			status = "degraded"
		}
		// Match live k8s pod status if real Online Boutique pods exist in cluster.
		for _, c := range k8sContainers {
			if strings.Contains(c.Name, prof.deployment) && !strings.EqualFold(c.State, "running") {
				status = "down"
				latest.ErrorPct = 100
				peakErr = 100
			}
		}
		svcItem := ServiceTelemetry{
			Name:          prof.name,
			Layer:         prof.layer,
			Role:          prof.role,
			Status:        status,
			IsOrigin:      hasExp && exp.OriginNode == prof.name,
			RPS:           latest.RPS,
			ErrorPct:      latest.ErrorPct,
			PeakErrorPct:  peakErr,
			P95Ms:         latest.P95Ms,
			BaselineP95Ms: prof.baseP95,
			Buckets:       buckets,
		}
		svcs = append(svcs, svcItem)
		byName[prof.name] = svcItem
	}

	edgeDef := []struct {
		from string
		to   string
		rps  float64
	}{
		{"frontend", "checkout", 2.0},
		{"frontend", "recommendation", 8.1},
		{"frontend", "catalog", 7.2},
		{"checkout", "cart", 3.6},
		{"checkout", "payment", 2.0},
		{"checkout", "shipping", 3.9},
		{"checkout", "currency", 2.0},
		{"recommendation", "catalog", 7.0},
		{"cart", "inventory", 10.2},
		{"catalog", "inventory", 18.0},
		{"catalog", "currency", 18.0},
	}

	edges := make([]ServiceEdge, 0, len(edgeDef))
	for _, e := range edgeDef {
		toSvc := byName[e.to]
		fromSvc := byName[e.from]
		isErrPath := (toSvc.ErrorPct >= 5 || toSvc.Status != "healthy") &&
			(fromSvc.ErrorPct >= 5 || fromSvc.IsOrigin || toSvc.IsOrigin || e.to == "payment" || e.from == "frontend")
		if toSvc.Status == "healthy" && fromSvc.Status == "healthy" {
			isErrPath = false
		}
		edgeErr := 0.0
		if isErrPath {
			edgeErr = toSvc.ErrorPct
		}
		edges = append(edges, ServiceEdge{
			From:     e.from,
			To:       e.to,
			RPS:      e.rps,
			ErrorPct: edgeErr,
			Healthy:  !isErrPath,
		})
	}

	evs := append([]TelemetryEvent(nil), st.events...)
	return svcs, edges, evs, st.activeFault
}

func findChaosExperimentDir() string {
	candidates := []string{
		filepath.Join("deploy", "online-boutique-chaos", "chaos-mesh", "experiments"),
		filepath.Join("..", "deploy", "online-boutique-chaos", "chaos-mesh", "experiments"),
		filepath.Join("..", "..", "deploy", "online-boutique-chaos", "chaos-mesh", "experiments"),
	}
	for _, p := range candidates {
		if abs, err := filepath.Abs(p); err == nil {
			if _, statErr := os.Stat(abs); statErr == nil {
				return abs
			}
		}
	}
	return ""
}

func (s *Service) InjectChaosFault(ctx context.Context, req DockerFaultRequest) (map[string]any, error) {
	mode := normalizeChaosFaultName(req.Fault)
	exp, hasExp := experimentByID(mode)
	if mode != "healthy" && !hasExp {
		return nil, fmt.Errorf("unsupported chaos-mesh experiment %q", req.Fault)
	}

	k8sApplied := false
	k8sDetail := "telemetry mesh simulation (no local k8s cluster reachable)"
	expDir := findChaosExperimentDir()
	if expDir != "" && !s.forceOffline {
		if mode == "healthy" {
			if _, err := runQuickCmd(ctx, 4*time.Second, "kubectl", "delete", "-n", "boutique", "-f", expDir, "--ignore-not-found"); err == nil {
				k8sApplied = true
				k8sDetail = "kubectl delete -n boutique chaos-mesh experiments succeeded"
			}
		} else {
			yamlPath := filepath.Join(expDir, exp.Manifest)
			if _, err := runQuickCmd(ctx, 4*time.Second, "kubectl", "apply", "--validate=false", "-f", yamlPath); err == nil {
				k8sApplied = true
				k8sDetail = "kubectl apply -f " + yamlPath
			}
		}
	}

	defaultBoutiqueChaos.mu.Lock()
	defaultBoutiqueChaos.activeFault = mode
	defaultBoutiqueChaos.tickSeq++
	defaultBoutiqueChaos.lastTick = time.Now().UTC()
	defaultBoutiqueChaos.appendSampleLocked(defaultBoutiqueChaos.lastTick, 0)
	if mode == "healthy" {
		defaultBoutiqueChaos.appendLogLocked("chaos-mesh-controller", "INFO", "Cleared all Chaos Mesh experiments in namespace boutique; Online Boutique healthy", "health")
	} else {
		defaultBoutiqueChaos.appendLogLocked(exp.Target, "ERROR", fmt.Sprintf("Applied Chaos Mesh %s (%s): %s", exp.Kind, exp.Manifest, exp.Summary), "logs")
	}
	defaultBoutiqueChaos.mu.Unlock()

	chaosSt := s.GetBoutiqueChaosStatus(ctx)
	res := map[string]any{
		"status":      ProbeDockerEcommerce(ctx),
		"chaos":       chaosSt,
		"fault":       mode,
		"k8s_applied": k8sApplied,
		"k8s_detail":  k8sDetail,
	}

	if req.AutoTrigger && mode != "healthy" {
		prompt := fmt.Sprintf("Online Boutique service %s is degraded in namespace boutique: %s. Inspect Kubernetes readiness, Prometheus/Grafana metrics, logs, and recent %s commits to diagnose root cause and propose a reversible fix.",
			exp.Target, exp.Summary, nonEmpty(s.githubRepo, "shree1071/online-boutique-chaos"))
		inc, err := s.TriggerInvestigation(ctx, TriggerRequest{
			AlertName:   fmt.Sprintf("ServiceDegraded_%s", exp.OriginNode),
			Namespace:   "boutique",
			Workload:    exp.Target,
			Severity:    "critical",
			Prompt:      prompt,
			ExtraAlerts: []string{"frontend:/cart/checkout=503", exp.Target + ":health=degraded"},
		})
		if err != nil {
			res["trigger_error"] = err.Error()
		} else {
			res["incident"] = inc
		}
	}
	return res, nil
}

// activeChaosSummary captures one live Chaos Mesh CRD in the target namespace.
type activeChaosSummary struct {
	Kind        string `json:"kind"`
	Name        string `json:"name"`
	Phase       string `json:"phase,omitempty"`
	AllInjected bool   `json:"all_injected"`
	Terminating bool   `json:"terminating,omitempty"`
}

var (
	liveChaosMu    sync.Mutex
	liveChaosAt    time.Time
	liveChaosItems []activeChaosSummary
	liveChaosOK    bool
)

// liveActiveChaos queries kubectl for live Chaos Mesh CRDs with a short 5s cache.
func liveActiveChaos(ctx context.Context) ([]activeChaosSummary, bool) {
	liveChaosMu.Lock()
	if !liveChaosAt.IsZero() && time.Since(liveChaosAt) < 10*time.Second {
		items := append([]activeChaosSummary(nil), liveChaosItems...)
		ok := liveChaosOK
		liveChaosMu.Unlock()
		return items, ok
	}
	liveChaosMu.Unlock()

	ns := nonEmpty(strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_NAMESPACE")), "boutique")
	args := []string{"-n", ns, "get", "podchaos,networkchaos,stresschaos,httpchaos,dnschaos", "-o", "json", "--request-timeout=6s"}
	if kctx := strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_KUBE_CONTEXT")); kctx != "" {
		args = append([]string{"--context", kctx}, args...)
	}
	qctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	raw, err := exec.CommandContext(qctx, "kubectl", args...).Output()
	if err != nil {
		liveChaosMu.Lock()
		liveChaosAt = time.Now()
		liveChaosOK = false
		liveChaosItems = nil
		liveChaosMu.Unlock()
		return nil, false
	}
	var list struct {
		Items []struct {
			Kind     string `json:"kind"`
			Metadata struct {
				Name              string `json:"name"`
				DeletionTimestamp string `json:"deletionTimestamp"`
			} `json:"metadata"`
			Status struct {
				Conditions []struct {
					Type   string `json:"type"`
					Status string `json:"status"`
				} `json:"conditions"`
				Experiment struct {
					DesiredPhase string `json:"desiredPhase"`
				} `json:"experiment"`
			} `json:"status"`
		} `json:"items"`
	}
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, false
	}
	items := make([]activeChaosSummary, 0, len(list.Items))
	for _, it := range list.Items {
		injected := false
		for _, c := range it.Status.Conditions {
			if c.Type == "AllInjected" && strings.EqualFold(c.Status, "True") {
				injected = true
			}
		}
		items = append(items, activeChaosSummary{
			Kind:        it.Kind,
			Name:        it.Metadata.Name,
			Phase:       it.Status.Experiment.DesiredPhase,
			AllInjected: injected,
			Terminating: it.Metadata.DeletionTimestamp != "",
		})
	}
	liveChaosMu.Lock()
	liveChaosAt = time.Now()
	liveChaosOK = true
	liveChaosItems = items
	liveChaosMu.Unlock()
	return append([]activeChaosSummary(nil), items...), true
}

func mapChaosCRDToFaultID(name string) string {
	low := strings.ToLower(name)
	switch {
	case strings.Contains(low, "cpu-stress") || strings.Contains(low, "redis-cart"):
		return "cpu-stress"
	case strings.Contains(low, "pod-kill") || strings.Contains(low, "payment-pod"):
		return "pod-kill"
	case strings.Contains(low, "network-delay") || strings.Contains(low, "payment-delay"):
		return "network-delay"
	case strings.Contains(low, "shipping") && strings.Contains(low, "partition"):
		return "partition"
	case strings.Contains(low, "http-abort"):
		return "http-abort"
	case strings.Contains(low, "dns") || strings.Contains(low, "currency"):
		return "dns-fail"
	default:
		return ""
	}
}

// syncLiveChaosFault updates defaultBoutiqueChaos.activeFault from live Chaos Mesh CRDs
// when a Kubernetes context is configured (cached for 5s so polling stays lightweight).
func syncLiveChaosFault(ctx context.Context) ([]activeChaosSummary, bool) {
	if strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_KUBE_CONTEXT")) == "" {
		return nil, false
	}
	items, reachable := liveActiveChaos(ctx)
	if !reachable {
		return nil, false
	}
	detected := "healthy"
	for _, it := range items {
		if it.Terminating || !it.AllInjected {
			continue
		}
		if fid := mapChaosCRDToFaultID(it.Name); fid != "" {
			detected = fid
			break
		}
	}
	defaultBoutiqueChaos.mu.Lock()
	defaultBoutiqueChaos.activeFault = detected
	defaultBoutiqueChaos.mu.Unlock()
	return items, true
}

// GetBoutiqueChaosStatus summarizes Online Boutique + Chaos Mesh health and available experiments.
func (s *Service) GetBoutiqueChaosStatus(ctx context.Context) BoutiqueChaosStatus {
	_, reachable := syncLiveChaosFault(ctx)
	svcs, _, _, active := defaultBoutiqueChaos.buildTopologySnapshot(nil)
	totalRPS := 0.0
	failing := 0
	origin := ""
	worstSvc := ""
	worstPct := 0.0
	for _, sv := range svcs {
		totalRPS += sv.RPS
		if sv.Status != "healthy" || sv.ErrorPct >= 5 {
			failing++
		}
		if sv.IsOrigin {
			origin = sv.Name
		}
		if sv.ErrorPct >= worstPct {
			worstPct = sv.ErrorPct
			worstSvc = sv.Name
		}
	}
	exp, _ := experimentByID(active)
	return BoutiqueChaosStatus{
		Namespace:        nonEmpty(strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_NAMESPACE")), "boutique"),
		Repo:             nonEmpty(s.githubRepo, "shree1071/online-boutique-chaos"),
		ClusterReachable: reachable,
		ActiveFault:      active,
		ActiveCRD:        exp.Manifest,
		ActiveKind:       exp.Kind,
		TargetService:    exp.Target,
		Healthy:          active == "healthy" || active == "",
		TotalRPS:         math.Round(totalRPS*10) / 10,
		FailingCount:     failing,
		OriginService:    origin,
		WorstService:     worstSvc,
		WorstErrorPct:    worstPct,
		Experiments:      append([]ChaosExperiment(nil), boutiqueChaosCatalog...),
		CheckedAt:        time.Now().UTC().Format(time.RFC3339),
	}
}
