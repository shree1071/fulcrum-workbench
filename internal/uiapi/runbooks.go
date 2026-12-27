// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const defaultBoutiqueDashboardUID = "google-online-boutique"

// RunbookCheck defines a live Prometheus query linked to a Grafana panel
// that operators can execute directly from a runbook or cookbook.
type RunbookCheck struct {
	Label         string `json:"label"`
	Query         string `json:"query"`
	Unit          string `json:"unit,omitempty"`
	DashboardUID  string `json:"dashboard_uid,omitempty"`
	PanelID       int    `json:"panel_id,omitempty"`
	WindowMinutes int    `json:"window_minutes,omitempty"`
}

// RunbookEntry represents a team-authored incident SOP or diagnostic cookbook
// that Lory/Gemini consults via search_runbooks.
type RunbookEntry struct {
	ID           string         `json:"id"`
	Title        string         `json:"title"`
	Service      string         `json:"service"`
	FaultPattern string         `json:"fault_pattern"`
	Risk         string         `json:"risk"` // Safe | Guarded
	Kind         string         `json:"kind,omitempty"`
	Author       string         `json:"author"`
	Content      string         `json:"content"`
	Steps        []string       `json:"steps"`
	Checks       []RunbookCheck `json:"checks,omitempty"`
	Uses         int            `json:"uses"`
	LastUsedAt   string         `json:"last_used_at,omitempty"`
	UpdatedAt    string         `json:"updated_at"`
}

// AddRunbookRequest is submitted by an engineer or SRE team from the Runbooks UI.
type AddRunbookRequest struct {
	Title        string         `json:"title"`
	Service      string         `json:"service"`
	FaultPattern string         `json:"fault_pattern"`
	Risk         string         `json:"risk"`
	Kind         string         `json:"kind,omitempty"`
	Author       string         `json:"author"`
	Content      string         `json:"content"`
	Checks       []RunbookCheck `json:"checks,omitempty"`
}

var (
	runbookMu          sync.RWMutex
	runbookStore       = initialRunbooks()
	runbookLoadedPaths = map[string]bool{}
)

func resetRunbookStoreForTest() {
	runbookMu.Lock()
	runbookStore = initialRunbooks()
	runbookLoadedPaths = map[string]bool{}
	runbookMu.Unlock()
}

func normalizeRunbookKind(kind string) string {
	if strings.EqualFold(strings.TrimSpace(kind), "cookbook") {
		return "cookbook"
	}
	return "runbook"
}

func normalizeRunbookChecks(checks []RunbookCheck) []RunbookCheck {
	var out []RunbookCheck
	for _, c := range checks {
		q := strings.TrimSpace(c.Query)
		if q == "" {
			continue
		}
		label := nonEmpty(strings.TrimSpace(c.Label), "PromQL Diagnostic Check")
		dashUID := strings.TrimSpace(c.DashboardUID)
		if dashUID == "" && c.PanelID > 0 {
			dashUID = defaultBoutiqueDashboardUID
		}
		window := c.WindowMinutes
		if window < 0 {
			window = 0
		} else if window > maxSnapshotMinutes {
			window = maxSnapshotMinutes
		}
		out = append(out, RunbookCheck{
			Label:         label,
			Query:         q,
			Unit:          strings.TrimSpace(c.Unit),
			DashboardUID:  dashUID,
			PanelID:       c.PanelID,
			WindowMinutes: window,
		})
	}
	return out
}

func initialRunbooks() map[string]RunbookEntry {
	now := time.Now().UTC().Format(time.RFC3339)
	seed := []RunbookEntry{
		{
			ID:           "rb-payment-signing",
			Title:        "PaymentService Signing Profile Rollback & Chaos Mitigation",
			Service:      "paymentservice",
			FaultPattern: "signingProfile v9-missing / PodChaos / HTTP 503",
			Risk:         "Guarded",
			Kind:         "runbook",
			Author:       "payments-oncall@team",
			Checks: []RunbookCheck{
				{
					Label:         "Not-Ready Containers",
					Query:         `sum(kube_pod_container_status_ready{namespace="boutique"} == 0) or vector(0)`,
					Unit:          "containers",
					DashboardUID:  defaultBoutiqueDashboardUID,
					PanelID:       4,
					WindowMinutes: 30,
				},
				{
					Label:         "Unavailable Replicas",
					Query:         `sum(kube_deployment_status_replicas_unavailable{namespace="boutique"})`,
					Unit:          "replicas",
					DashboardUID:  defaultBoutiqueDashboardUID,
					PanelID:       2,
					WindowMinutes: 30,
				},
				{
					Label:         "Total Pod Restarts",
					Query:         `sum(kube_pod_container_status_restarts_total{namespace="boutique"})`,
					Unit:          "restarts",
					DashboardUID:  defaultBoutiqueDashboardUID,
					PanelID:       3,
					WindowMinutes: 60,
				},
			},
			Content: "## Triage Steps\n" +
				"1. Inspect `src/paymentservice/payment-config.json` via `what_changed` for invalid `signingProfile` (`v9-missing`) or disabled circuit breaker.\n" +
				"2. Check `pod_status` and `chaos-mesh` `PodChaos`/`NetworkChaos` status in namespace `boutique`.\n" +
				"3. Confirm blast radius on `checkoutservice` and `frontend` error ratio.\n" +
				"4. Propose GitHub Fix PR restoring `signingProfile: v2-prod`, `circuitBreakerEnabled: true`, and `timeoutMs: 1500` — require human approval before merge.",
			UpdatedAt: now,
		},
		{
			ID:           "rb-redis-cart-stress",
			Title:        "Redis-Cart CPU Throttling & StressChaos Recovery",
			Service:      "redis-cart",
			FaultPattern: "StressChaos / OOMKilled / HGETALL p95 > 250ms",
			Risk:         "Guarded",
			Kind:         "runbook",
			Author:       "platform-sre@team",
			Checks: []RunbookCheck{
				{
					Label:         "CPU Usage by Service",
					Query:         `sum by (pod) (rate(container_cpu_usage_seconds_total{namespace="boutique",container!="",container!="POD"}[1m]))`,
					Unit:          "cores",
					DashboardUID:  defaultBoutiqueDashboardUID,
					PanelID:       5,
					WindowMinutes: 30,
				},
				{
					Label:         "Memory Working Set by Service",
					Query:         `sum by (pod) (container_memory_working_set_bytes{namespace="boutique",container!="",container!="POD"}) / 1024 / 1024`,
					Unit:          "MiB",
					DashboardUID:  defaultBoutiqueDashboardUID,
					PanelID:       6,
					WindowMinutes: 30,
				},
			},
			Content: "## Triage Steps\n" +
				"1. Verify `StressChaos` CRDs targeting `redis-cart` via `kube_events`.\n" +
				"2. Correlate `cartservice` latency spike with downstream `redis-cart` CPU starvation.\n" +
				"3. Present dry-run `kubectl delete stresschaos` command to the human operator before applying recovery.",
			UpdatedAt: now,
		},
		{
			ID:           "rb-shipping-partition",
			Title:        "ShippingService gRPC Network Partition Triage",
			Service:      "shippingservice",
			FaultPattern: "NetworkChaos partition / gRPC UNAVAILABLE",
			Risk:         "Safe",
			Kind:         "runbook",
			Author:       "fulfilment-team",
			Checks: []RunbookCheck{
				{
					Label:         "Network RX/TX by Pod",
					Query:         `sum by (pod) (rate(container_network_receive_bytes_total{namespace="boutique"}[1m]))`,
					Unit:          "B/s",
					DashboardUID:  defaultBoutiqueDashboardUID,
					PanelID:       8,
					WindowMinutes: 30,
				},
				{
					Label:         "Ready Deployments",
					Query:         `count(kube_deployment_status_replicas_available{namespace="boutique"} > 0)`,
					Unit:          "deployments",
					DashboardUID:  defaultBoutiqueDashboardUID,
					PanelID:       1,
					WindowMinutes: 30,
				},
			},
			Content: "## Diagnostic Checklist\n" +
				"1. Query `network_drops` between `checkoutservice` and `shippingservice`.\n" +
				"2. Confirm whether `NetworkChaos` (`action: partition`) is active in namespace `boutique`.\n" +
				"3. Do NOT restart `checkoutservice`; clear the network partition CRD after human confirmation.",
			UpdatedAt: now,
		},
		{
			ID:           "rb-boutique-restarts-cookbook",
			Title:        "CrashLoopBackOff & Pod Restart Triage",
			Service:      "boutique",
			FaultPattern: "CrashLoopBackOff / Pod restarts / NotReady containers",
			Risk:         "Safe",
			Kind:         "cookbook",
			Author:       "boutique-sre@team",
			Checks: []RunbookCheck{
				{
					Label:         "Pod Restarts by Service",
					Query:         `sum by (container) (kube_pod_container_status_restarts_total{namespace="boutique"})`,
					Unit:          "restarts",
					DashboardUID:  defaultBoutiqueDashboardUID,
					PanelID:       7,
					WindowMinutes: 60,
				},
				{
					Label:         "Not-Ready Containers",
					Query:         `sum(kube_pod_container_status_ready{namespace="boutique"} == 0) or vector(0)`,
					Unit:          "containers",
					DashboardUID:  defaultBoutiqueDashboardUID,
					PanelID:       4,
					WindowMinutes: 30,
				},
			},
			Content: "## Diagnostic Recipe\n" +
				"1. Run **Pod Restarts by Service** (Panel #7) to isolate the container climbing fastest in `namespace=\"boutique\"`.\n" +
				"2. Confirm active blast radius with **Not-Ready Containers** (Panel #4); any value > 0 indicates pods failing readiness probes.\n" +
				"3. Inspect `kubectl logs -n boutique <pod> --previous` and recent `Warning` events for OOMKilled (exit 137) or missing env/config.\n" +
				"4. Check if a Chaos Mesh `PodChaos` experiment is targeting the affected deployment before proposing a rollback.",
			UpdatedAt: now,
		},
		{
			ID:           "rb-boutique-cpu-mem-cookbook",
			Title:        "CPU Saturation & Memory Working Set Audit",
			Service:      "boutique",
			FaultPattern: "CPU throttling / Memory leak / OOMKilled / high latency",
			Risk:         "Safe",
			Kind:         "cookbook",
			Author:       "boutique-sre@team",
			Checks: []RunbookCheck{
				{
					Label:         "CPU Usage by Service",
					Query:         `sum by (pod) (rate(container_cpu_usage_seconds_total{namespace="boutique",container!="",container!="POD"}[1m]))`,
					Unit:          "cores",
					DashboardUID:  defaultBoutiqueDashboardUID,
					PanelID:       5,
					WindowMinutes: 60,
				},
				{
					Label:         "Memory Working Set by Service",
					Query:         `sum by (pod) (container_memory_working_set_bytes{namespace="boutique",container!="",container!="POD"}) / 1024 / 1024`,
					Unit:          "MiB",
					DashboardUID:  defaultBoutiqueDashboardUID,
					PanelID:       6,
					WindowMinutes: 60,
				},
			},
			Content: "## Diagnostic Recipe\n" +
				"1. Run **CPU Usage by Service** (Panel #5) to spot pods pegging cores above steady baseline or showing abrupt step spikes.\n" +
				"2. Run **Memory Working Set by Service** (Panel #6) to detect monotonic growth toward container memory limits.\n" +
				"3. Compare spike timestamps against `loadgenerator` traffic changes, recent deploys, or active `StressChaos` CRDs.\n" +
				"4. Record peak values before scaling or requesting a resource limit adjustment.",
			UpdatedAt: now,
		},
		{
			ID:           "rb-boutique-readiness-cookbook",
			Title:        "Unavailable Replicas & Network Traffic Verification",
			Service:      "boutique",
			FaultPattern: "Unavailable replicas / Readiness failure / Network drop",
			Risk:         "Safe",
			Kind:         "cookbook",
			Author:       "boutique-sre@team",
			Checks: []RunbookCheck{
				{
					Label:         "Unavailable Replicas",
					Query:         `sum(kube_deployment_status_replicas_unavailable{namespace="boutique"})`,
					Unit:          "replicas",
					DashboardUID:  defaultBoutiqueDashboardUID,
					PanelID:       2,
					WindowMinutes: 30,
				},
				{
					Label:         "Network RX/TX by Pod",
					Query:         `sum by (pod) (rate(container_network_receive_bytes_total{namespace="boutique"}[1m]))`,
					Unit:          "B/s",
					DashboardUID:  defaultBoutiqueDashboardUID,
					PanelID:       8,
					WindowMinutes: 30,
				},
			},
			Content: "## Diagnostic Recipe\n" +
				"1. Check **Unavailable Replicas** (Panel #2) to verify whether deployments have lost desired availability.\n" +
				"2. Run **Network RX/TX by Pod** (Panel #8) to confirm whether ingress/RPC traffic dropped to zero for an isolated service.\n" +
				"3. Correlate flatlined RX traffic with active `NetworkChaos` partitions or failing upstream `frontend` / `checkoutservice` routes.\n" +
				"4. Re-run both checks after remediation to confirm replicas return to 0 unavailable and traffic stabilizes.",
			UpdatedAt: now,
		},
	}
	m := make(map[string]RunbookEntry, len(seed))
	for _, r := range seed {
		r.Kind = normalizeRunbookKind(r.Kind)
		r.Checks = normalizeRunbookChecks(r.Checks)
		r.Steps = extractRunbookSteps(r.Content)
		m[r.ID] = r
	}
	return m
}

func extractRunbookSteps(content string) []string {
	var steps []string
	for _, line := range strings.Split(content, "\n") {
		trim := strings.TrimSpace(line)
		if trim == "" || strings.HasPrefix(trim, "#") {
			continue
		}
		if len(trim) > 2 && ((trim[0] >= '1' && trim[0] <= '9' && trim[1] == '.') || strings.HasPrefix(trim, "- ") || strings.HasPrefix(trim, "* ")) {
			steps = append(steps, trim)
		}
	}
	return steps
}

func (s *Service) runbooksPersistPath() string {
	if s.workDir == "" || s.forceOffline {
		return ""
	}
	return filepath.Join(s.workDir, "runbooks.json")
}

func sortedRunbooksLocked() []RunbookEntry {
	out := make([]RunbookEntry, 0, len(runbookStore))
	for _, r := range runbookStore {
		out = append(out, r)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].UpdatedAt != out[j].UpdatedAt {
			return out[i].UpdatedAt > out[j].UpdatedAt
		}
		return out[i].ID < out[j].ID
	})
	return out
}

func (s *Service) ensureRunbooksLoaded() {
	p := s.runbooksPersistPath()
	if p == "" {
		return
	}
	runbookMu.RLock()
	loaded := runbookLoadedPaths[p]
	runbookMu.RUnlock()
	if loaded {
		return
	}

	runbookMu.Lock()
	defer runbookMu.Unlock()
	if runbookLoadedPaths[p] {
		return
	}
	runbookLoadedPaths[p] = true

	data, err := os.ReadFile(p)
	if err != nil {
		return
	}
	var entries []RunbookEntry
	if err := json.Unmarshal(data, &entries); err != nil || entries == nil {
		return
	}
	next := make(map[string]RunbookEntry, len(entries))
	for _, r := range entries {
		if strings.TrimSpace(r.ID) == "" {
			continue
		}
		r.Kind = normalizeRunbookKind(r.Kind)
		r.Checks = normalizeRunbookChecks(r.Checks)
		if len(r.Steps) == 0 {
			r.Steps = extractRunbookSteps(r.Content)
		}
		next[r.ID] = r
	}
	runbookStore = next
}

func (s *Service) persistRunbooksLocked() {
	p := s.runbooksPersistPath()
	if p == "" {
		return
	}
	all := sortedRunbooksLocked()
	_ = os.MkdirAll(filepath.Dir(p), 0o755)
	if b, err := json.MarshalIndent(all, "", "  "); err == nil {
		_ = os.WriteFile(p, b, 0o644)
	}
}

// ListRunbooks returns all team-contributed runbooks and cookbooks sorted newest first.
func (s *Service) ListRunbooks() []RunbookEntry {
	s.ensureRunbooksLoaded()
	runbookMu.RLock()
	out := sortedRunbooksLocked()
	runbookMu.RUnlock()
	return out
}

// AddRunbook saves a team-authored runbook or cookbook and persists it on disk.
func (s *Service) AddRunbook(req AddRunbookRequest) (RunbookEntry, error) {
	s.ensureRunbooksLoaded()
	title := strings.TrimSpace(req.Title)
	content := strings.TrimSpace(req.Content)
	if title == "" || content == "" {
		return RunbookEntry{}, fmt.Errorf("runbook title and content are required")
	}
	svcName := nonEmpty(strings.TrimSpace(req.Service), "global")
	risk := strings.TrimSpace(req.Risk)
	if risk != "Safe" {
		risk = "Guarded"
	}
	kind := normalizeRunbookKind(req.Kind)
	checks := normalizeRunbookChecks(req.Checks)
	baseID := fmt.Sprintf("rb-%s-%d", slugify(svcName), time.Now().UnixMilli()%100000)

	runbookMu.Lock()
	id := baseID
	for suffix := 2; ; suffix++ {
		if _, exists := runbookStore[id]; !exists {
			break
		}
		id = fmt.Sprintf("%s-%d", baseID, suffix)
	}
	entry := RunbookEntry{
		ID:           id,
		Title:        title,
		Service:      svcName,
		FaultPattern: nonEmpty(strings.TrimSpace(req.FaultPattern), "General incident triage"),
		Risk:         risk,
		Kind:         kind,
		Author:       nonEmpty(strings.TrimSpace(req.Author), "oncall-team"),
		Content:      content,
		Steps:        extractRunbookSteps(content),
		Checks:       checks,
		Uses:         0,
		UpdatedAt:    time.Now().UTC().Format(time.RFC3339),
	}
	runbookStore[id] = entry
	s.persistRunbooksLocked()
	runbookMu.Unlock()

	s.audit.Record(entry.Author, "add_runbook", entry.Service, "saved", entry.Title)
	return entry, nil
}

// DeleteRunbook removes a team runbook or cookbook by ID and persists the deletion.
func (s *Service) DeleteRunbook(id string) bool {
	s.ensureRunbooksLoaded()
	runbookMu.Lock()
	_, ok := runbookStore[id]
	if ok {
		delete(runbookStore, id)
		s.persistRunbooksLocked()
	}
	runbookMu.Unlock()
	if ok {
		s.audit.Record("oncall-team", "delete_runbook", id, "deleted", "")
	}
	return ok
}

// searchRunbooksText matches team runbooks and cookbooks against a free-text query
// or service name and records real usage (Uses & LastUsedAt) for matched entries.
func (s *Service) searchRunbooksText(query string) string {
	s.ensureRunbooksLoaded()
	q := strings.ToLower(strings.TrimSpace(query))
	now := time.Now().UTC().Format(time.RFC3339)

	runbookMu.Lock()
	all := sortedRunbooksLocked()
	var matches []RunbookEntry
	var matchedIDs []string
	for _, rb := range all {
		hay := strings.ToLower(rb.Title + " " + rb.Service + " " + rb.FaultPattern + " " + rb.Content + " " + rb.Kind)
		if q == "" || strings.Contains(hay, q) {
			matches = append(matches, rb)
			matchedIDs = append(matchedIDs, rb.ID)
		}
	}
	for i, id := range matchedIDs {
		cur := runbookStore[id]
		cur.Uses++
		cur.LastUsedAt = now
		runbookStore[id] = cur
		matches[i] = cur
	}
	if len(matchedIDs) > 0 {
		s.persistRunbooksLocked()
	}
	runbookMu.Unlock()

	exact := len(matches) > 0
	if !exact {
		matches = all
	}
	if len(matches) == 0 {
		return "(no team runbooks matched)"
	}

	var b strings.Builder
	if exact {
		fmt.Fprintf(&b, "Matched %d team runbook(s)/cookbook(s):\n", len(matches))
	} else {
		fmt.Fprintf(&b, "No exact match for %q; showing %d available runbook(s)/cookbook(s):\n", query, len(matches))
	}
	for _, rb := range matches {
		fmt.Fprintf(&b, "\n### [%s] %s (kind=%s, service=%s, risk=%s, author=%s)\nPattern: %s\n%s\n",
			rb.ID, rb.Title, normalizeRunbookKind(rb.Kind), rb.Service, rb.Risk, rb.Author, rb.FaultPattern, rb.Content)
		if len(rb.Checks) > 0 {
			b.WriteString("PromQL Checks:\n")
			for _, c := range rb.Checks {
				fmt.Fprintf(&b, "- %s (panel #%d): `%s`\n", c.Label, c.PanelID, c.Query)
			}
		}
	}
	return b.String()
}

type runbookSearchTool struct {
	svc *Service
}

func (t runbookSearchTool) Name() string { return "search_runbooks" }
func (t runbookSearchTool) Description() string {
	return "Search team-contributed incident runbooks and diagnostic cookbooks (SOPs with PromQL checks) by service name or symptom before proposing remediation."
}
func (t runbookSearchTool) Schema() string {
	return `{"type":"object","properties":{"query":{"type":"string","description":"Service name, error symptom, or fault pattern"}}}`
}
func (t runbookSearchTool) Call(_ context.Context, rawArgs string) (string, error) {
	var parsed struct {
		Query string `json:"query"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &parsed)
	return t.svc.searchRunbooksText(parsed.Query), nil
}

func (h *Handler) handleListRunbooks(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"runbooks": h.svc.ListRunbooks()})
}

func (h *Handler) handleAddRunbook(w http.ResponseWriter, r *http.Request) {
	var req AddRunbookRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	entry, err := h.svc.AddRunbook(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	writeJSON(w, http.StatusCreated, entry)
}

func (h *Handler) handleDeleteRunbook(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !h.svc.DeleteRunbook(id) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "runbook not found"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
