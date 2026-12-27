// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/shree1071/fulcrum/internal/httpx"
)

const (
	checkHistoryMax = 20
)

// CheckAssertion defines a plain numeric threshold evaluated against a PromQL query.
type CheckAssertion struct {
	Op    string  `json:"op"` // lt | lte | gt | gte | eq | ne
	Value float64 `json:"value"`
}

// CheckSample stores one real historical evaluation result for inline sparklines.
type CheckSample struct {
	Timestamp string  `json:"timestamp"`
	Value     float64 `json:"value"`
	Status    string  `json:"status"` // pass | fail | error
}

// HealthCheck is a continuous Prometheus-backed monitor modeled on Aurora Checks.
type HealthCheck struct {
	ID              string         `json:"id"`
	Name            string         `json:"name"`
	Title           string         `json:"title"`
	Priority        string         `json:"priority"`        // critical | high | medium | low
	State           string         `json:"state,omitempty"` // proven | silent (Aurora-style trust gate)
	Query           string         `json:"query"`
	Unit            string         `json:"unit,omitempty"`
	DashboardUID    string         `json:"dashboard_uid,omitempty"`
	PanelID         int            `json:"panel_id,omitempty"`
	Assertion       CheckAssertion `json:"assertion"`
	IntervalSeconds int            `json:"interval_seconds"`
	Paused          bool           `json:"paused"`
	RunCount        int            `json:"run_count"`
	FailCount       int            `json:"fail_count"`
	ErrorCount      int            `json:"error_count"`
	LastStatus      string         `json:"last_status,omitempty"` // pass | fail | error
	LastValue       *float64       `json:"last_value,omitempty"`
	LastLabel       string         `json:"last_label,omitempty"`
	LastObserved    string         `json:"last_observed,omitempty"`
	LastRunAt       string         `json:"last_run_at,omitempty"`
	LastError       string         `json:"last_error,omitempty"`
	History         []CheckSample  `json:"history,omitempty"`
	CreatedAt       string         `json:"created_at"`
}

// AddCheckRequest creates a custom live health monitor.
type AddCheckRequest struct {
	Name            string         `json:"name"`
	Title           string         `json:"title"`
	Priority        string         `json:"priority"`
	Query           string         `json:"query"`
	Unit            string         `json:"unit"`
	DashboardUID    string         `json:"dashboard_uid"`
	PanelID         int            `json:"panel_id"`
	Assertion       CheckAssertion `json:"assertion"`
	IntervalSeconds int            `json:"interval_seconds"`
}

var (
	checksMu          sync.Mutex
	checksStore       = map[string]HealthCheck{}
	checksLoadedPaths = map[string]bool{}
)

func resetChecksStoreForTest() {
	checksMu.Lock()
	checksStore = map[string]HealthCheck{}
	checksLoadedPaths = map[string]bool{}
	checksMu.Unlock()
}

func initialHealthChecks() map[string]HealthCheck {
	now := time.Now().UTC().Format(time.RFC3339)
	seed := []HealthCheck{
		{
			ID:              "chk-boutique-unavailable",
			Name:            "unavailable-replicas",
			Title:           "Unavailable deployments in boutique",
			Priority:        "critical",
			State:           "proven",
			Query:           `sum(kube_deployment_status_replicas_unavailable{namespace="boutique"}) or vector(0)`,
			Unit:            "replicas",
			DashboardUID:    "google-online-boutique",
			PanelID:         2,
			Assertion:       CheckAssertion{Op: "eq", Value: 0},
			IntervalSeconds: 30,
			CreatedAt:       now,
		},
		{
			ID:              "chk-boutique-not-ready",
			Name:            "not-ready-containers",
			Title:           "Not-ready containers in boutique",
			Priority:        "critical",
			State:           "proven",
			Query:           `sum(kube_pod_container_status_ready{namespace="boutique"} == 0) or vector(0)`,
			Unit:            "containers",
			DashboardUID:    "google-online-boutique",
			PanelID:         4,
			Assertion:       CheckAssertion{Op: "eq", Value: 0},
			IntervalSeconds: 30,
			CreatedAt:       now,
		},
		{
			ID:              "chk-boutique-cpu-peak",
			Name:            "peak-service-cpu",
			Title:           "Peak pod CPU usage across services",
			Priority:        "high",
			Query:           `sum by (pod) (rate(container_cpu_usage_seconds_total{namespace="boutique",container!="",container!="POD"}[1m]))`,
			Unit:            "cores",
			DashboardUID:    "google-online-boutique",
			PanelID:         5,
			Assertion:       CheckAssertion{Op: "lt", Value: 0.08},
			IntervalSeconds: 30,
			CreatedAt:       now,
		},
		{
			ID:              "chk-boutique-mem-peak",
			Name:            "peak-service-memory",
			Title:           "Peak pod memory working set",
			Priority:        "high",
			Query:           `sum by (pod) (container_memory_working_set_bytes{namespace="boutique",container!="",container!="POD"}) / 1024 / 1024`,
			Unit:            "MiB",
			DashboardUID:    "google-online-boutique",
			PanelID:         6,
			Assertion:       CheckAssertion{Op: "lt", Value: 120},
			IntervalSeconds: 30,
			CreatedAt:       now,
		},
		{
			ID:              "chk-boutique-restarts-15m",
			Name:            "recent-pod-restarts",
			Title:           "Pod restarts in the last 15 minutes",
			Priority:        "high",
			Query:           `sum(increase(kube_pod_container_status_restarts_total{namespace="boutique"}[15m])) or vector(0)`,
			Unit:            "restarts",
			DashboardUID:    "google-online-boutique",
			PanelID:         7,
			Assertion:       CheckAssertion{Op: "eq", Value: 0},
			IntervalSeconds: 60,
			CreatedAt:       now,
		},
		{
			ID:              "chk-boutique-ready-deploys",
			Name:            "ready-core-deployments",
			Title:           "Core boutique deployments ready",
			Priority:        "medium",
			Query:           `count(kube_deployment_status_replicas_available{namespace="boutique"} > 0) or vector(0)`,
			Unit:            "deploys",
			DashboardUID:    "google-online-boutique",
			PanelID:         1,
			Assertion:       CheckAssertion{Op: "gte", Value: 8},
			IntervalSeconds: 60,
			CreatedAt:       now,
		},
	}
	m := make(map[string]HealthCheck, len(seed))
	for _, c := range seed {
		m[c.ID] = c
	}
	return m
}

func (s *Service) checksPersistPath() string {
	if s.workDir == "" || s.forceOffline {
		return ""
	}
	return filepath.Join(s.workDir, "checks.json")
}

func (s *Service) ensureChecksLoadedLocked() {
	p := s.checksPersistPath()
	key := p
	if key == "" {
		key = "__memory__"
	}
	if checksLoadedPaths[key] && len(checksStore) > 0 {
		return
	}
	if p != "" {
		if b, err := os.ReadFile(p); err == nil {
			var list []HealthCheck
			if json.Unmarshal(b, &list) == nil && len(list) > 0 {
				next := make(map[string]HealthCheck, len(list))
				for _, c := range list {
					if c.ID != "" {
						next[c.ID] = c
					}
				}
				checksStore = next
				checksLoadedPaths[key] = true
				return
			}
		}
	}
	if len(checksStore) == 0 {
		checksStore = initialHealthChecks()
	}
	checksLoadedPaths[key] = true
}

func (s *Service) persistChecksLocked() {
	p := s.checksPersistPath()
	if p == "" {
		return
	}
	list := sortedChecksLocked()
	_ = os.MkdirAll(filepath.Dir(p), 0o755)
	if b, err := json.MarshalIndent(list, "", "  "); err == nil {
		_ = os.WriteFile(p, b, 0o644)
	}
}

func sortedChecksLocked() []HealthCheck {
	out := make([]HealthCheck, 0, len(checksStore))
	for _, c := range checksStore {
		out = append(out, c)
	}
	rank := func(c HealthCheck) int {
		if c.Paused {
			return 4
		}
		switch c.LastStatus {
		case "fail":
			return 0
		case "error":
			return 1
		case "pass":
			return 2
		default:
			return 3
		}
	}
	prio := func(p string) int {
		switch p {
		case "critical":
			return 0
		case "high":
			return 1
		case "medium":
			return 2
		default:
			return 3
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if ri, rj := rank(out[i]), rank(out[j]); ri != rj {
			return ri < rj
		}
		if pi, pj := prio(out[i].Priority), prio(out[j].Priority); pi != pj {
			return pi < pj
		}
		return out[i].ID < out[j].ID
	})
	return out
}

func normalizeCheckOp(op string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(op)) {
	case "lt", "<":
		return "lt", nil
	case "lte", "<=":
		return "lte", nil
	case "gt", ">":
		return "gt", nil
	case "gte", ">=":
		return "gte", nil
	case "eq", "=", "==":
		return "eq", nil
	case "ne", "!=", "<>":
		return "ne", nil
	default:
		return "", fmt.Errorf("invalid assertion operator %q (use lt, lte, gt, gte, eq, or ne)", op)
	}
}

func evalCheckAssertion(val float64, a CheckAssertion) bool {
	const eps = 1e-6
	switch a.Op {
	case "lt":
		return val < a.Value
	case "lte":
		return val <= a.Value+eps
	case "gt":
		return val > a.Value
	case "gte":
		return val+eps >= a.Value
	case "eq":
		return math.Abs(val-a.Value) <= eps
	case "ne":
		return math.Abs(val-a.Value) > eps
	default:
		return false
	}
}

func assertionWords(a CheckAssertion, unit string) string {
	valStr := formatCheckNumber(a.Value, unit)
	switch a.Op {
	case "lt":
		return "below " + valStr
	case "lte":
		return "at or below " + valStr
	case "gt":
		return "above " + valStr
	case "gte":
		return "at or above " + valStr
	case "eq":
		return "equal to " + valStr
	case "ne":
		return "not equal to " + valStr
	default:
		return fmt.Sprintf("%s %s", a.Op, valStr)
	}
}

func formatCheckNumber(v float64, unit string) string {
	var num string
	if math.Abs(v-math.Round(v)) < 1e-4 {
		num = fmt.Sprintf("%.0f", v)
	} else if math.Abs(v) < 1 {
		num = fmt.Sprintf("%.3f", v)
	} else {
		num = fmt.Sprintf("%.2f", v)
	}
	if strings.Contains(num, ".") {
		num = strings.TrimRight(strings.TrimRight(num, "0"), ".")
	}
	if num == "" || num == "-0" {
		num = "0"
	}
	if unit != "" {
		return num + " " + unit
	}
	return num
}

// ListChecks returns all configured health monitors sorted by urgency.
func (s *Service) ListChecks() []HealthCheck {
	checksMu.Lock()
	defer checksMu.Unlock()
	s.ensureChecksLoadedLocked()
	return sortedChecksLocked()
}

// AddCheck validates and persists a new Prometheus-backed health monitor.
func (s *Service) AddCheck(req AddCheckRequest) (HealthCheck, error) {
	title := strings.TrimSpace(req.Title)
	query := strings.TrimSpace(req.Query)
	if title == "" || query == "" {
		return HealthCheck{}, fmt.Errorf("title and PromQL query are required")
	}
	op, err := normalizeCheckOp(req.Assertion.Op)
	if err != nil {
		return HealthCheck{}, err
	}
	prio := strings.ToLower(strings.TrimSpace(req.Priority))
	switch prio {
	case "critical", "high", "medium", "low":
	default:
		prio = "high"
	}
	interval := req.IntervalSeconds
	if interval < 15 {
		interval = 30
	}
	if interval > 3600 {
		interval = 3600
	}
	dashUID := strings.TrimSpace(req.DashboardUID)
	if dashUID == "" && req.PanelID > 0 {
		dashUID = "google-online-boutique"
	}
	name := slugify(nonEmpty(strings.TrimSpace(req.Name), title))
	id := fmt.Sprintf("chk-%s-%d", name, time.Now().UnixMilli()%100000)
	chk := HealthCheck{
		ID:              id,
		Name:            name,
		Title:           title,
		Priority:        prio,
		Query:           query,
		Unit:            strings.TrimSpace(req.Unit),
		DashboardUID:    dashUID,
		PanelID:         req.PanelID,
		Assertion:       CheckAssertion{Op: op, Value: req.Assertion.Value},
		IntervalSeconds: interval,
		CreatedAt:       time.Now().UTC().Format(time.RFC3339),
	}

	checksMu.Lock()
	s.ensureChecksLoadedLocked()
	checksStore[id] = chk
	s.persistChecksLocked()
	checksMu.Unlock()

	s.audit.Record("oncall-sre", "add_check", id, "saved", title)
	return chk, nil
}

// ToggleCheck pauses or resumes a health monitor.
func (s *Service) ToggleCheck(id string, paused bool) (HealthCheck, bool) {
	checksMu.Lock()
	defer checksMu.Unlock()
	s.ensureChecksLoadedLocked()
	c, ok := checksStore[id]
	if !ok {
		return HealthCheck{}, false
	}
	c.Paused = paused
	checksStore[id] = c
	s.persistChecksLocked()
	state := "resumed"
	if paused {
		state = "paused"
	}
	s.audit.Record("oncall-sre", "toggle_check", id, state, c.Title)
	return c, true
}

// DeleteCheck removes a health monitor by ID.
func (s *Service) DeleteCheck(id string) bool {
	checksMu.Lock()
	s.ensureChecksLoadedLocked()
	_, ok := checksStore[id]
	if ok {
		delete(checksStore, id)
		s.persistChecksLocked()
	}
	checksMu.Unlock()
	if ok {
		s.audit.Record("oncall-sre", "delete_check", id, "deleted", "")
	}
	return ok
}

// queryPromInstantWorst executes a PromQL instant query and returns the most severe value
// (highest for lt/lte/eq-0 checks, lowest for gt/gte checks) plus its identifying label.
func queryPromInstantWorst(ctx context.Context, promURL, query string, op string) (val float64, label string, err error) {
	endpoint := strings.TrimRight(promURL, "/") + "/api/v1/query?query=" + url.QueryEscape(query)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return 0, "", fmt.Errorf("build prometheus request: %w", err)
	}
	resp, err := httpx.SecureClient(6 * time.Second).Do(req)
	if err != nil {
		return 0, "", fmt.Errorf("prometheus query: %w", httpx.SanitizeURLError(err))
	}
	defer func() { httpx.Drain(resp.Body); _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return 0, "", fmt.Errorf("prometheus HTTP %d", resp.StatusCode)
	}
	var payload struct {
		Status string `json:"status"`
		Error  string `json:"error"`
		Data   struct {
			ResultType string `json:"resultType"`
			Result     []struct {
				Metric map[string]string `json:"metric"`
				Value  []any             `json:"value"`
			} `json:"result"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return 0, "", fmt.Errorf("decode prometheus response: %w", err)
	}
	if payload.Status != "success" {
		return 0, "", fmt.Errorf("prometheus error: %s", nonEmpty(payload.Error, payload.Status))
	}
	if len(payload.Data.Result) == 0 {
		return 0, "", nil
	}

	pickMin := op == "gt" || op == "gte"
	found := false
	for _, r := range payload.Data.Result {
		if len(r.Value) < 2 {
			continue
		}
		raw, ok := r.Value[1].(string)
		if !ok {
			continue
		}
		v, perr := strconv.ParseFloat(raw, 64)
		if perr != nil || math.IsNaN(v) || math.IsInf(v, 0) {
			continue
		}
		lbl := r.Metric["pod"]
		if lbl == "" {
			lbl = r.Metric["container"]
		}
		if lbl == "" {
			lbl = r.Metric["service"]
		}
		if lbl == "" {
			lbl = r.Metric["deployment"]
		}
		if !found || (pickMin && v < val) || (!pickMin && v > val) {
			val = v
			label = lbl
			found = true
		}
	}
	if !found {
		return 0, "", fmt.Errorf("prometheus returned no numeric series")
	}
	return val, label, nil
}

// EvaluateCheck runs one monitor against live Prometheus and records the result.
func (s *Service) EvaluateCheck(ctx context.Context, id string) (HealthCheck, error) {
	checksMu.Lock()
	s.ensureChecksLoadedLocked()
	c, ok := checksStore[id]
	checksMu.Unlock()
	if !ok {
		return HealthCheck{}, fmt.Errorf("check %q not found", id)
	}

	cfg := s.observabilityConfig()
	now := time.Now().UTC().Format(time.RFC3339)
	if cfg.promURL == "" {
		c.RunCount++
		c.ErrorCount++
		c.LastStatus = "error"
		c.LastError = "Prometheus URL is not configured"
		c.LastRunAt = now
		c.LastObserved = c.LastError
	} else {
		qctx, cancel := context.WithTimeout(ctx, 6*time.Second)
		val, lbl, err := queryPromInstantWorst(qctx, cfg.promURL, c.Query, c.Assertion.Op)
		cancel()
		c.RunCount++
		c.LastRunAt = now
		if err != nil {
			c.ErrorCount++
			c.LastStatus = "error"
			c.LastError = err.Error()
			c.LastObserved = err.Error()
		} else {
			v := val
			c.LastValue = &v
			c.LastLabel = lbl
			c.LastError = ""
			if evalCheckAssertion(val, c.Assertion) {
				c.LastStatus = "pass"
			} else {
				c.LastStatus = "fail"
				c.FailCount++
			}
			obs := formatCheckNumber(val, c.Unit)
			if lbl != "" {
				obs += " on " + lbl
			}
			c.LastObserved = fmt.Sprintf("Observed %s (expected %s)", obs, assertionWords(c.Assertion, c.Unit))
			c.History = append(c.History, CheckSample{Timestamp: now, Value: val, Status: c.LastStatus})
			if len(c.History) > checkHistoryMax {
				c.History = c.History[len(c.History)-checkHistoryMax:]
			}
		}
	}

	checksMu.Lock()
	checksStore[id] = c
	s.persistChecksLocked()
	checksMu.Unlock()
	return c, nil
}

// RunAllChecks evaluates all non-paused monitors against live Prometheus in parallel.
func (s *Service) RunAllChecks(ctx context.Context) []HealthCheck {
	checks := s.ListChecks()
	var wg sync.WaitGroup
	for _, c := range checks {
		if c.Paused {
			continue
		}
		wg.Add(1)
		go func(id string) {
			defer wg.Done()
			_, _ = s.EvaluateCheck(ctx, id)
		}(c.ID)
	}
	wg.Wait()
	return s.ListChecks()
}

// StartChecksLoop periodically evaluates active health monitors while ctx is alive.
func (s *Service) StartChecksLoop(ctx context.Context) {
	if s.observabilityConfig().promURL == "" {
		return
	}
	go func() {
		// Run one initial evaluation shortly after startup so Monitors opens warm.
		timer := time.NewTimer(2 * time.Second)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
			checks := s.RunAllChecks(ctx)
			s.ensureActiveBoutiqueIncident(ctx, checks)
		}
		ticker := time.NewTicker(60 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if s.observabilityConfig().promURL != "" {
					checks := s.RunAllChecks(ctx)
					s.ensureActiveBoutiqueIncident(ctx, checks)
				}
			}
		}
	}()
}

// ensureActiveBoutiqueIncident keeps an active incident visible in the Incidents
// tab whenever live Prometheus monitors show unavailable deployments or unready
// containers in the target namespace (surviving workbench restarts until fixed).
func (s *Service) ensureActiveBoutiqueIncident(ctx context.Context, checks []HealthCheck) {
	var failing *HealthCheck
	for i := range checks {
		c := &checks[i]
		if (c.Name == "unavailable-replicas" || c.Name == "not-ready-containers") && c.LastStatus == "fail" {
			failing = c
			break
		}
	}
	if failing == nil {
		return
	}
	syncLiveChaosFault(ctx)
	ns := nonEmpty(strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_NAMESPACE")), "boutique")
	workload := s.detectUnavailableDeployment(ctx, ns)
	if workload == "" {
		workload = strings.TrimSpace(failing.LastLabel)
	}
	if workload == "" || workload == "all" {
		workload = "frontend"
	}

	s.mu.RLock()
	hasOpen := false
	for _, rec := range s.incidents {
		if rec == nil || !strings.EqualFold(rec.Namespace, ns) || !strings.EqualFold(rec.Workload, workload) {
			continue
		}
		if rec.PullRequest == nil || rec.PullRequest.State != "merged" {
			hasOpen = true
			break
		}
	}
	repo := nonEmpty(s.githubRepo, "shree1071/online-boutique-chaos")
	s.mu.RUnlock()
	if hasOpen {
		return
	}

	alertName := "BoutiqueDeploymentUnavailable"
	if failing.Name == "not-ready-containers" {
		alertName = "BoutiquePodNotReady"
	}
	prompt := fmt.Sprintf("Live outage detected in namespace %s: %s is unavailable (%s). Inspect Kubernetes readiness, Prometheus/Grafana metrics, logs, and recent %s commits to diagnose root cause and propose a reversible fix.",
		ns, workload, failing.Title, repo)
	_, _ = s.TriggerInvestigation(ctx, TriggerRequest{
		AlertName:   alertName,
		Namespace:   ns,
		Workload:    workload,
		Severity:    "critical",
		Prompt:      prompt,
		ExtraAlerts: []string{workload + ":replicas_unavailable>0", failing.Title},
	})
}

func (s *Service) detectUnavailableDeployment(ctx context.Context, ns string) string {
	cfg := s.observabilityConfig()
	if cfg.promURL == "" {
		return ""
	}
	q := fmt.Sprintf(`kube_deployment_status_replicas_unavailable{namespace="%s"} > 0`, ns)
	qctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	_, label, err := queryPromInstantWorst(qctx, cfg.promURL, q, "eq")
	if err != nil {
		return ""
	}
	return strings.TrimSpace(label)
}

// checkMonitorsTool lets Lory inspect all continuous live Prometheus monitors in one call.
type checkMonitorsTool struct {
	svc *Service
}

func (t checkMonitorsTool) Name() string { return "check_monitors" }
func (t checkMonitorsTool) Description() string {
	return "Evaluate or inspect all continuous Prometheus health monitors (SLO assertions like unavailable replicas, not-ready containers, peak CPU, peak memory, and recent restarts) and report passing/failing status with observed values and offending pods."
}
func (t checkMonitorsTool) Schema() string {
	return `{"type":"object","properties":{"refresh":{"type":"boolean","description":"Re-evaluate monitors live against Prometheus before returning (default true)"}}}`
}
func (t checkMonitorsTool) Call(ctx context.Context, rawArgs string) (string, error) {
	in := struct {
		Refresh *bool `json:"refresh"`
	}{}
	if strings.TrimSpace(rawArgs) != "" {
		_ = json.Unmarshal([]byte(rawArgs), &in)
	}
	var list []HealthCheck
	if in.Refresh == nil || *in.Refresh {
		list = t.svc.RunAllChecks(ctx)
	} else {
		list = t.svc.ListChecks()
	}
	type row struct {
		ID       string   `json:"id"`
		Title    string   `json:"title"`
		Priority string   `json:"priority"`
		Status   string   `json:"status"`
		Observed string   `json:"observed"`
		Value    *float64 `json:"value,omitempty"`
		Label    string   `json:"label,omitempty"`
		Query    string   `json:"query"`
	}
	rows := make([]row, 0, len(list))
	passing, failing, paused := 0, 0, 0
	for _, c := range list {
		st := c.LastStatus
		if c.Paused {
			st = "paused"
			paused++
		} else if st == "pass" {
			passing++
		} else if st == "fail" {
			failing++
		}
		rows = append(rows, row{
			ID:       c.ID,
			Title:    c.Title,
			Priority: c.Priority,
			Status:   st,
			Observed: c.LastObserved,
			Value:    c.LastValue,
			Label:    c.LastLabel,
			Query:    c.Query,
		})
	}
	out, _ := json.MarshalIndent(map[string]any{
		"passing":  passing,
		"failing":  failing,
		"paused":   paused,
		"monitors": rows,
	}, "", "  ")
	return string(out), nil
}

func (h *Handler) handleListChecks(w http.ResponseWriter, _ *http.Request) {
	obs := h.svc.observabilityConfig()
	writeJSON(w, http.StatusOK, map[string]any{
		"checks":                h.svc.ListChecks(),
		"prometheus_configured": obs.promURL != "",
	})
}

func (h *Handler) handleAddCheck(w http.ResponseWriter, r *http.Request) {
	var req AddCheckRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	chk, err := h.svc.AddCheck(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	if h.svc.observabilityConfig().promURL != "" {
		if evaluated, err := h.svc.EvaluateCheck(r.Context(), chk.ID); err == nil {
			chk = evaluated
		}
	}
	writeJSON(w, http.StatusCreated, chk)
}

func (h *Handler) handleRunCheck(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	chk, err := h.svc.EvaluateCheck(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusNotFound, err)
		return
	}
	writeJSON(w, http.StatusOK, chk)
}

func (h *Handler) handleRunAllChecks(w http.ResponseWriter, r *http.Request) {
	obs := h.svc.observabilityConfig()
	writeJSON(w, http.StatusOK, map[string]any{
		"checks":                h.svc.RunAllChecks(r.Context()),
		"prometheus_configured": obs.promURL != "",
	})
}

func (h *Handler) handleToggleCheck(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Paused bool `json:"paused"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	chk, ok := h.svc.ToggleCheck(id, body.Paused)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "check not found"})
		return
	}
	writeJSON(w, http.StatusOK, chk)
}

func (h *Handler) handleDeleteCheck(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !h.svc.DeleteCheck(id) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "check not found"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
