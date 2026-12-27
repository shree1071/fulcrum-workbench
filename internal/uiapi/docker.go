// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/shree1071/fulcrum/internal/investigate"
	"github.com/shree1071/fulcrum/internal/providers"
)

const (
	dockerNamespace    = "docker-ecommerce"
	defaultStorefront  = "http://127.0.0.1:3000"
	defaultCheckoutAPI = "http://127.0.0.1:4000"
)

// demoContainers is the exact set of containers that make up the local demo
// stack. The telemetry probe filters on the "fulcrum-" name prefix, which also
// matches unrelated containers such as a kind control plane.
var demoContainers = map[string]bool{
	"fulcrum-storefront":   true,
	"fulcrum-checkout-api": true,
	"fulcrum-redis":        true,
}

// DockerContainerStatus summarizes one running or exited Docker demo container.
type DockerContainerStatus struct {
	Name   string `json:"name"`
	Status string `json:"status"`
	State  string `json:"state"`
	Ports  string `json:"ports"`
}

// DockerEcommerceStatus reports live HTTP + Docker container health for demo-ecommerce.
type DockerEcommerceStatus struct {
	Running       bool                    `json:"running"`
	Healthy       bool                    `json:"healthy"`
	StorefrontURL string                  `json:"storefront_url"`
	HTTPStatus    int                     `json:"http_status"`
	FaultMode     string                  `json:"fault_mode,omitempty"`
	ErrorDetail   string                  `json:"error_detail,omitempty"`
	Containers    []DockerContainerStatus `json:"containers"`
	CheckedAt     string                  `json:"checked_at"`
}

// DockerFaultRequest injects or clears a fault on the Docker e-commerce stack.
type DockerFaultRequest struct {
	Fault       string `json:"fault"` // http_500 | db_timeout | crash | stop_redis | recover
	AutoTrigger bool   `json:"auto_trigger"`
}

func runQuickCmd(ctx context.Context, timeout time.Duration, name string, args ...string) (string, error) {
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(cctx, name, args...)
	var buf bytes.Buffer
	cmd.Stdout = &buf
	cmd.Stderr = &buf
	err := cmd.Run()
	return strings.TrimSpace(buf.String()), err
}

func findComposePath() string {
	candidates := []string{
		filepath.Join("demo-ecommerce", "docker-compose.yml"),
		filepath.Join("..", "demo-ecommerce", "docker-compose.yml"),
		filepath.Join("..", "..", "demo-ecommerce", "docker-compose.yml"),
	}
	for _, p := range candidates {
		if _, err := os.Stat(p); err == nil {
			abs, err := filepath.Abs(p)
			if err == nil {
				return abs
			}
			return p
		}
	}
	return ""
}

// ProbeDockerEcommerce checks the live Docker e-commerce containers and storefront HTTP health.
func ProbeDockerEcommerce(ctx context.Context) DockerEcommerceStatus {
	st := DockerEcommerceStatus{
		StorefrontURL: defaultStorefront,
		Containers:    []DockerContainerStatus{},
		CheckedAt:     time.Now().UTC().Format(time.RFC3339),
	}

	defaultBoutiqueChaos.mu.Lock()
	activeChaos := defaultBoutiqueChaos.activeFault
	defaultBoutiqueChaos.mu.Unlock()
	if activeChaos != "" && activeChaos != "healthy" {
		st.FaultMode = activeChaos
	}

	out, err := runQuickCmd(ctx, 3*time.Second, "docker", "ps", "-a", "--filter", "name=fulcrum-", "--format", "{{.Names}}|{{.Status}}|{{.State}}|{{.Ports}}")
	if err == nil && out != "" {
		for _, line := range strings.Split(out, "\n") {
			parts := strings.SplitN(strings.TrimSpace(line), "|", 4)
			if len(parts) < 3 {
				continue
			}
			// Only the demo stack's own services. A kind/k3d control-plane
			// container also matches the "fulcrum-" prefix and would otherwise
			// show up as a fourth "service" in the telemetry dashboard.
			if !demoContainers[parts[0]] {
				continue
			}
			ports := ""
			if len(parts) == 4 {
				ports = parts[3]
			}
			st.Containers = append(st.Containers, DockerContainerStatus{
				Name:   parts[0],
				Status: parts[1],
				State:  strings.ToLower(parts[2]),
				Ports:  ports,
			})
			if strings.EqualFold(parts[2], "running") {
				st.Running = true
			}
		}
	}

	client := &http.Client{Timeout: 2500 * time.Millisecond}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, defaultStorefront+"/api/health", nil)
	resp, hErr := client.Do(req)
	if hErr == nil && resp.StatusCode == http.StatusNotFound {
		_ = resp.Body.Close()
		req2, _ := http.NewRequestWithContext(ctx, http.MethodGet, defaultStorefront+"/_healthz", nil)
		resp, hErr = client.Do(req2)
	}
	if hErr != nil {
		st.ErrorDetail = hErr.Error()
		return st
	}
	defer func() { _ = resp.Body.Close() }()
	st.HTTPStatus = resp.StatusCode
	bodyBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 8192))
	var payload struct {
		Status    string `json:"status"`
		FaultMode string `json:"fault_mode"`
		Error     string `json:"error"`
	}
	_ = json.Unmarshal(bodyBytes, &payload)
	if payload.FaultMode != "" {
		st.FaultMode = payload.FaultMode
	}
	if resp.StatusCode == http.StatusOK && (payload.Status == "ok" || strings.TrimSpace(string(bodyBytes)) == "ok") {
		st.Healthy = true
	} else {
		st.ErrorDetail = nonEmpty(payload.Error, fmt.Sprintf("storefront returned HTTP %d", resp.StatusCode))
	}
	return st
}

// InjectDockerFault triggers or clears a fault on the Docker e-commerce stack and optionally launches Fulcrum investigation.
func (s *Service) InjectDockerFault(ctx context.Context, req DockerFaultRequest) (map[string]any, error) {
	fault := strings.TrimSpace(strings.ToLower(req.Fault))
	if fault == "" {
		fault = "http_500"
	}
	composePath := findComposePath()
	client := &http.Client{Timeout: 4 * time.Second}

	switch fault {
	case "recover", "healthy":
		if composePath != "" {
			if out, err := runQuickCmd(ctx, 20*time.Second, "docker", "compose", "-f", composePath, "up", "-d"); err != nil {
				return nil, fmt.Errorf("docker compose up: %w (%s)", err, out)
			}
		}
		// Give checkout-api a brief moment to listen before clearing fault_mode.
		for i := 0; i < 10; i++ {
			b := bytes.NewBufferString(`{"mode":"healthy"}`)
			r, err := http.NewRequestWithContext(ctx, http.MethodPost, defaultCheckoutAPI+"/admin/fault", b)
			if err == nil {
				r.Header.Set("Content-Type", "application/json")
				if resp, derr := client.Do(r); derr == nil {
					_ = resp.Body.Close()
					break
				}
			}
			time.Sleep(300 * time.Millisecond)
		}
	case "stop_redis":
		if out, err := runQuickCmd(ctx, 10*time.Second, "docker", "stop", "fulcrum-redis"); err != nil {
			return nil, fmt.Errorf("docker stop fulcrum-redis: %w (%s)", err, out)
		}
	case "crash", "http_500", "db_timeout", "bad_config":
		payload, _ := json.Marshal(map[string]string{"mode": fault})
		r, _ := http.NewRequestWithContext(ctx, http.MethodPost, defaultCheckoutAPI+"/admin/fault", bytes.NewReader(payload))
		r.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(r)
		if err != nil {
			if fault == "crash" {
				if out, serr := runQuickCmd(ctx, 10*time.Second, "docker", "stop", "fulcrum-checkout-api"); serr != nil {
					return nil, fmt.Errorf("crash checkout-api: %w (%s)", serr, out)
				}
			} else {
				return nil, fmt.Errorf("inject fault %s: %w", fault, err)
			}
		} else {
			_ = resp.Body.Close()
		}
		if fault == "crash" {
			time.Sleep(250 * time.Millisecond)
		}
	default:
		return nil, fmt.Errorf("unsupported docker fault %q", fault)
	}

	st := ProbeDockerEcommerce(ctx)
	res := map[string]any{"status": st, "fault": fault}
	if req.AutoTrigger && fault != "recover" && fault != "healthy" {
		prompt := fmt.Sprintf("Docker E-Commerce outage detected on %s: GET /api/health returned HTTP %d (fault_mode=%s, error=%s). Inspect Docker containers, logs, health probes, and recent demo-ecommerce changes to isolate root cause and propose a reversible recovery action.",
			defaultStorefront, st.HTTPStatus, nonEmpty(st.FaultMode, fault), nonEmpty(st.ErrorDetail, "checkout-api failing"))
		inc, err := s.TriggerInvestigation(ctx, TriggerRequest{
			AlertName: "EcommerceStorefrontDown",
			Namespace: dockerNamespace,
			Workload:  "checkout-api",
			Severity:  "critical",
			Prompt:    prompt,
		})
		if err != nil {
			res["trigger_error"] = err.Error()
		} else {
			res["incident"] = inc
		}
	}
	return res, nil
}

// RecoverDockerEcommerce executes the human-approved recovery against Online Boutique + Chaos Mesh.
func RecoverDockerEcommerce(ctx context.Context) (string, error) {
	defaultBoutiqueChaos.mu.Lock()
	defaultBoutiqueChaos.activeFault = "healthy"
	defaultBoutiqueChaos.tickSeq++
	defaultBoutiqueChaos.lastTick = time.Now().UTC()
	defaultBoutiqueChaos.appendSampleLocked(defaultBoutiqueChaos.lastTick, 0)
	defaultBoutiqueChaos.appendLogLocked("chaos-mesh-controller", "INFO", "Human-approved recovery applied: Chaos Mesh experiments removed in namespace boutique", "health")
	defaultBoutiqueChaos.mu.Unlock()

	ns := nonEmpty(strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_NAMESPACE")), "boutique")
	kctx := strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_KUBE_CONTEXT"))
	kargs := func(rest ...string) []string {
		if kctx != "" {
			return append([]string{"--context", kctx}, rest...)
		}
		return rest
	}
	if expDir := findChaosExperimentDir(); expDir != "" {
		_, _ = runQuickCmd(ctx, 4*time.Second, "kubectl", kargs("delete", "-n", ns, "-f", expDir, "--ignore-not-found", "--wait=false")...)
	}
	_, _ = runQuickCmd(ctx, 4*time.Second, "kubectl", kargs("delete", "-n", ns, "podchaos,networkchaos,stresschaos,httpchaos,dnschaos", "--all", "--ignore-not-found", "--wait=false")...)
	// Invalidate live Chaos Mesh + Prometheus health caches so the Service Graph flips green right away.
	liveChaosMu.Lock()
	liveChaosAt = time.Time{}
	liveChaosItems = nil
	liveChaosMu.Unlock()
	resetLiveHealthCache()

	// Wait for Online Boutique storefront home route (:8081) so currencyservice/paymentservice are back HTTP 200.
	homeURLs := []string{"http://127.0.0.1:8081/", defaultStorefront + "/"}
	homeClient := &http.Client{Timeout: 3 * time.Second}
	for i := 0; i < 16; i++ {
		if i == 3 || i == 6 {
			// Kick any CrashLoopBackOff/unready pod immediately after Chaos Mesh deletion.
			if podsOut, _ := runQuickCmd(ctx, 3*time.Second, "kubectl", kargs("-n", ns, "get", "pods", "--no-headers")...); strings.Contains(podsOut, "CrashLoopBackOff") || strings.Contains(podsOut, "0/1") {
				_, _ = runQuickCmd(ctx, 4*time.Second, "kubectl", kargs("-n", ns, "delete", "pod", "-l", "app=currencyservice", "--force", "--grace-period=0")...)
			}
		}
		healthy := false
		for _, u := range homeURLs {
			if r, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil); err == nil {
				if resp, gerr := homeClient.Do(r); gerr == nil {
					code := resp.StatusCode
					_ = resp.Body.Close()
					if code == http.StatusOK {
						healthy = true
						break
					}
				}
			}
		}
		if healthy {
			break
		}
		time.Sleep(800 * time.Millisecond)
	}

	k8sBoutiqueUp := false
	if _, kerr := runQuickCmd(ctx, 3*time.Second, "kubectl", "-n", "boutique", "get", "svc", "frontend", "--no-headers"); kerr == nil {
		k8sBoutiqueUp = true
	}
	composePath := findComposePath()
	if !k8sBoutiqueUp && composePath != "" {
		if out, err := runQuickCmd(ctx, 25*time.Second, "docker", "compose", "-f", composePath, "up", "-d"); err != nil {
			return "", fmt.Errorf("docker compose up: %w (%s)", err, out)
		}
	}
	client := &http.Client{Timeout: 3 * time.Second}
	for i := 0; i < 15; i++ {
		r, _ := http.NewRequestWithContext(ctx, http.MethodPost, defaultCheckoutAPI+"/admin/fault", bytes.NewBufferString(`{"mode":"healthy"}`))
		r.Header.Set("Content-Type", "application/json")
		if resp, err := client.Do(r); err == nil {
			_ = resp.Body.Close()
			break
		}
		time.Sleep(300 * time.Millisecond)
	}
	consec := 0
	for i := 0; i < 16; i++ {
		st := ProbeDockerEcommerce(ctx)
		if st.Healthy {
			consec++
			if consec >= 3 {
				return fmt.Sprintf("Verified recovery (3/3 HTTP 200 probes on %s/api/health, containers=%d)", defaultStorefront, len(st.Containers)), nil
			}
		} else {
			consec = 0
		}
		time.Sleep(350 * time.Millisecond)
	}
	st := ProbeDockerEcommerce(ctx)
	return fmt.Sprintf("Recovery attempted: HTTP %d, verified %d/3 probes (%s)", st.HTTPStatus, consec, st.ErrorDetail), nil
}

// StartDockerWatchdog polls the local Docker e-commerce stack every 5 seconds.
// If at least one demo container has been created and /api/health fails twice in
// a row, it opens a single coalesced Fulcrum incident (unless one is already
// active or triggered within the cooldown window).
func (s *Service) StartDockerWatchdog(ctx context.Context) {
	if strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_KUBE_CONTEXT")) != "" {
		return
	}
	go func() {
		ticker := time.NewTicker(5 * time.Second)
		defer ticker.Stop()

		failStreak := 0
		var lastTriggered time.Time

		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}

			st := ProbeDockerEcommerce(ctx)
			if len(st.Containers) == 0 {
				failStreak = 0
				continue
			}
			if st.Healthy {
				failStreak = 0
				continue
			}

			failStreak++
			if failStreak < 2 {
				continue
			}
			if time.Since(lastTriggered) < 45*time.Second || s.hasActiveDockerIncident() {
				continue
			}
			lastTriggered = time.Now()
			prompt := fmt.Sprintf(
				"Docker Watchdog detected outage on %s: GET /api/health returned HTTP %d across %d consecutive checks (fault_mode=%s, error=%s). Inspect Docker containers, logs, health probes, and recent demo-ecommerce changes to isolate root cause and propose a reversible recovery action.",
				defaultStorefront, st.HTTPStatus, failStreak, nonEmpty(st.FaultMode, "container_down"), nonEmpty(st.ErrorDetail, "upstream unreachable"),
			)
			if s.log != nil {
				s.log.Warn("docker watchdog detected outage; triggering investigation", "http_status", st.HTTPStatus, "fault_mode", st.FaultMode)
			}
			_, _ = s.TriggerInvestigation(ctx, TriggerRequest{
				AlertName:   "DockerWatchdogOutage",
				Namespace:   dockerNamespace,
				Workload:    "checkout-api",
				Severity:    "critical",
				Prompt:      prompt,
				ExtraAlerts: []string{"storefront:/api/health=down", "checkout-api:degraded"},
			})
		}
	}()
}

func (s *Service) hasActiveDockerIncident() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, id := range s.order {
		rec := s.incidents[id]
		if rec == nil || rec.Namespace != dockerNamespace {
			continue
		}
		if rec.Status == "investigating" {
			return true
		}
		for _, a := range rec.Actions {
			if a.Status == "pending" {
				return true
			}
		}
	}
	return false
}

// dockerLiveTool queries real local Docker containers/logs/probes when investigating docker-ecommerce.
type dockerLiveTool struct {
	svc      *Service
	name     string
	desc     string
	fallback string
	errText  string
	workload string
}

func (t dockerLiveTool) Name() string        { return t.name }
func (t dockerLiveTool) Description() string { return t.desc }
func k8sLiveToolOutput(ctx context.Context, kctx, ns, tool, workload string) (string, bool) {
	switch tool {
	case "pod_status":
		out, err := runQuickCmd(ctx, 4*time.Second, "kubectl", "--context", kctx, "-n", ns, "get", "deploy,pods", "-o", "wide")
		if err != nil || strings.TrimSpace(out) == "" {
			return "", false
		}
		return fmt.Sprintf("Live Kubernetes %s status:\n%s", ns, out), true
	case "kube_events":
		out, err := runQuickCmd(ctx, 4*time.Second, "kubectl", "--context", kctx, "-n", ns, "get", "events", "--sort-by=.lastTimestamp")
		if err != nil || strings.TrimSpace(out) == "" {
			return "", false
		}
		lines := strings.Split(strings.TrimSpace(out), "\n")
		if len(lines) > 25 {
			lines = append(lines[:1], lines[len(lines)-24:]...)
		}
		return fmt.Sprintf("Live Kubernetes %s events:\n%s", ns, strings.Join(lines, "\n")), true
	case "query_logs":
		target := nonEmpty(strings.TrimSpace(workload), "frontend")
		out1, _ := runQuickCmd(ctx, 4*time.Second, "kubectl", "--context", kctx, "-n", ns, "logs", "deploy/"+target, "--tail=40")
		out2, _ := runQuickCmd(ctx, 4*time.Second, "kubectl", "--context", kctx, "-n", ns, "logs", "deploy/frontend", "--tail=40")
		var b strings.Builder
		if strings.TrimSpace(out1) != "" {
			fmt.Fprintf(&b, "=== %s logs ===\n%s\n", target, out1)
		}
		if target != "frontend" && strings.TrimSpace(out2) != "" {
			fmt.Fprintf(&b, "=== frontend logs ===\n%s\n", out2)
		}
		if b.Len() == 0 {
			return "", false
		}
		return b.String(), true
	case "query_metrics":
		out, err := runQuickCmd(ctx, 4*time.Second, "kubectl", "--context", kctx, "-n", ns, "get", "deploy", "-o", "custom-columns=NAME:.metadata.name,READY:.status.readyReplicas,DESIRED:.spec.replicas,UNAVAILABLE:.status.unavailableReplicas")
		if err != nil || strings.TrimSpace(out) == "" {
			return "", false
		}
		var probeLine string
		client := &http.Client{Timeout: 3 * time.Second}
		if resp, perr := client.Get("http://127.0.0.1:8081/"); perr == nil {
			body, _ := io.ReadAll(io.LimitReader(resp.Body, 400))
			_ = resp.Body.Close()
			probeLine = fmt.Sprintf("\nStorefront http://127.0.0.1:8081/ -> HTTP %d %s", resp.StatusCode, strings.TrimSpace(strings.ReplaceAll(string(body), "\n", " ")))
		}
		return fmt.Sprintf("Live Kubernetes %s deployment readiness:\n%s%s", ns, out, probeLine), true
	default:
		return "", false
	}
}

func (t dockerLiveTool) Schema() string {
	return `{"type":"object","properties":{"namespace":{"type":"string"},"query":{"type":"string"}}}`
}

func (t dockerLiveTool) Call(ctx context.Context, _ string) (string, error) {
	if t.errText != "" {
		return "", fmt.Errorf("%s", t.errText)
	}
	if t.name == "what_changed" {
		investigate.RecordObserved(ctx, providers.Workload{Kind: "Deployment", Namespace: dockerNamespace, Name: t.workload})
		var b strings.Builder
		if t.svc != nil {
			if ghReport := t.svc.liveGitHubWhatChanged(ctx); ghReport != "" {
				b.WriteString(ghReport)
				b.WriteString("\n")
			}
		}
		if b.Len() == 0 {
			if out, err := runQuickCmd(ctx, 3*time.Second, "git", "status", "-s", "--", "demo-ecommerce"); err == nil && out != "" {
				b.WriteString("git status demo-ecommerce:\n" + out + "\n")
			}
			if out, err := runQuickCmd(ctx, 3*time.Second, "git", "log", "-n", "3", "--oneline", "--", "demo-ecommerce"); err == nil && out != "" {
				b.WriteString("recent commits:\n" + out + "\n")
			}
		}
		st := ProbeDockerEcommerce(ctx)
		b.WriteString(fmt.Sprintf("live runtime state: storefront_http=%d healthy=%t fault_mode=%q error=%q",
			st.HTTPStatus, st.Healthy, st.FaultMode, st.ErrorDetail))
		return b.String(), nil
	}

	if kctx := strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_KUBE_CONTEXT")); kctx != "" && t.workload != "checkout-api" {
		ns := nonEmpty(strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_NAMESPACE")), "boutique")
		if out, ok := k8sLiveToolOutput(ctx, kctx, ns, t.name, t.workload); ok {
			return out, nil
		}
	}
	st := ProbeDockerEcommerce(ctx)
	svcs, _, evs, activeChaos := defaultBoutiqueChaos.buildTopologySnapshot(st.Containers)
	if len(st.Containers) == 0 && activeChaos != "" && activeChaos != "healthy" {
		exp, _ := experimentByID(activeChaos)
		switch t.name {
		case "query_logs":
			var b strings.Builder
			fmt.Fprintf(&b, "Chaos Mesh active: %s (%s) on %s\n", exp.Kind, exp.Manifest, exp.Target)
			for i, ev := range evs {
				if i >= 12 {
					break
				}
				fmt.Fprintf(&b, "%s [%s] %s: %s\n", ev.Timestamp, ev.Level, ev.Service, ev.Message)
			}
			return b.String(), nil
		case "query_metrics":
			var b strings.Builder
			fmt.Fprintf(&b, "Online Boutique 9-service metrics (fault=%s):\n", activeChaos)
			for _, sv := range svcs {
				fmt.Fprintf(&b, "- %s (%s): status=%s origin=%t rps=%.2f error_pct=%.1f%% p95=%dms (baseline=%dms)\n",
					sv.Name, sv.Role, sv.Status, sv.IsOrigin, sv.RPS, sv.ErrorPct, sv.P95Ms, sv.BaselineP95Ms)
			}
			return b.String(), nil
		case "pod_status", "kube_events":
			return fmt.Sprintf("Namespace boutique | active Chaos Mesh CRD: %s %s target=%s | summary=%s",
				exp.Kind, exp.Manifest, exp.Target, exp.Summary), nil
		case "network_drops":
			return fmt.Sprintf("Chaos Mesh call-path health: experiment=%s (%s) origin=%s target=%s",
				exp.ID, exp.Kind, exp.OriginNode, exp.Target), nil
		}
	}
	// When no local Docker containers are present (e.g. unit tests / CI, or a
	// host without the demo stack), keep the fallback deterministic.
	if len(st.Containers) == 0 && t.fallback != "" {
		return t.fallback, nil
	}

	switch t.name {
	case "pod_status":
		out, _ := runQuickCmd(ctx, 3*time.Second, "docker", "ps", "-a", "--filter", "name=fulcrum-", "--format", "table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.State}}\t{{.Ports}}")
		if out == "" {
			return t.fallback, nil
		}
		return out, nil
	case "query_logs":
		var b strings.Builder
		if co, err := runQuickCmd(ctx, 3*time.Second, "docker", "logs", "--tail", "35", "fulcrum-checkout-api"); err == nil || co != "" {
			b.WriteString("=== fulcrum-checkout-api logs ===\n" + co + "\n")
		}
		if sf, err := runQuickCmd(ctx, 3*time.Second, "docker", "logs", "--tail", "25", "fulcrum-storefront"); err == nil || sf != "" {
			b.WriteString("=== fulcrum-storefront logs ===\n" + sf + "\n")
		}
		if rd, err := runQuickCmd(ctx, 3*time.Second, "docker", "logs", "--tail", "15", "fulcrum-redis"); err == nil || rd != "" {
			b.WriteString("=== fulcrum-redis logs ===\n" + rd + "\n")
		}
		if b.Len() == 0 {
			return t.fallback, nil
		}
		return b.String(), nil
	case "query_metrics":
		return fmt.Sprintf("probe %s/api/health -> http_status=%d healthy=%t fault_mode=%q error=%q containers=%d",
			defaultStorefront, st.HTTPStatus, st.Healthy, st.FaultMode, st.ErrorDetail, len(st.Containers)), nil
	case "kube_events":
		out, _ := runQuickCmd(ctx, 3*time.Second, "docker", "inspect",
			"--format", "{{.Name}} status={{.State.Status}} exit_code={{.State.ExitCode}} oom={{.State.OOMKilled}} restarts={{.RestartCount}} finished={{.State.FinishedAt}}",
			"fulcrum-checkout-api", "fulcrum-storefront", "fulcrum-redis")
		if out == "" {
			return t.fallback, nil
		}
		return out, nil
	case "network_drops":
		return fmt.Sprintf("docker bridge probe: storefront->checkout-api http_status=%d fault_mode=%q", st.HTTPStatus, st.FaultMode), nil
	default:
		return t.fallback, nil
	}
}

// TeamsWebhookNotifier delivers Adaptive Cards to a Microsoft Teams / Workflows webhook.
type TeamsWebhookNotifier struct {
	webhookURL   string
	dashboardURL string
	client       *http.Client
}

// NewTeamsWebhookNotifier builds a Teams webhook notifier targeting webhookURL.
func NewTeamsWebhookNotifier(webhookURL, dashboardURL string) *TeamsWebhookNotifier {
	return &TeamsWebhookNotifier{
		webhookURL:   strings.TrimSpace(webhookURL),
		dashboardURL: nonEmpty(dashboardURL, "http://127.0.0.1:8080"),
		client:       &http.Client{Timeout: 10 * time.Second},
	}
}

// Deliver posts a structured Teams Adaptive Card summarizing findings with a link to inspect/approve.
func (t *TeamsWebhookNotifier) Deliver(ctx context.Context, inv providers.Investigation) error {
	if t.webhookURL == "" {
		return nil
	}
	cause := "See Fulcrum Dashboard for full evidence trail."
	if len(inv.RootCauses) > 0 && inv.RootCauses[0].Summary != "" {
		cause = inv.RootCauses[0].Summary
	}
	card := map[string]any{
		"type": "message",
		"attachments": []any{map[string]any{
			"contentType": "application/vnd.microsoft.card.adaptive",
			"content": map[string]any{
				"$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
				"type":    "AdaptiveCard",
				"version": "1.4",
				"body": []any{
					map[string]any{"type": "TextBlock", "text": "Fulcrum Incident: " + inv.Title, "weight": "Bolder", "size": "Medium", "wrap": true},
					map[string]any{"type": "TextBlock", "text": fmt.Sprintf("Verdict: %s | Confidence: %.0f%% | Resource: %s", inv.Verdict, inv.Confidence*100, inv.Resource.Ref()), "isSubtle": true, "wrap": true},
					map[string]any{"type": "TextBlock", "text": cause, "wrap": true},
				},
				"actions": []any{
					map[string]any{"type": "Action.OpenUrl", "title": "Inspect & Approve in Fulcrum Dashboard", "url": t.dashboardURL},
				},
			},
		}},
	}
	body, err := json.Marshal(card)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, t.webhookURL, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := t.client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("teams webhook returned HTTP %d", resp.StatusCode)
	}
	return nil
}
