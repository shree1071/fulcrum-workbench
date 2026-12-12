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

// RunbookEntry represents a team-authored incident SOP that Gemini consults via search_runbooks.
type RunbookEntry struct {
	ID           string   `json:"id"`
	Title        string   `json:"title"`
	Service      string   `json:"service"`
	FaultPattern string   `json:"fault_pattern"`
	Risk         string   `json:"risk"` // Safe | Guarded
	Author       string   `json:"author"`
	Content      string   `json:"content"`
	Steps        []string `json:"steps"`
	UpdatedAt    string   `json:"updated_at"`
}

// AddRunbookRequest is submitted by an engineer or SRE team from the Runbooks UI.
type AddRunbookRequest struct {
	Title        string `json:"title"`
	Service      string `json:"service"`
	FaultPattern string `json:"fault_pattern"`
	Risk         string `json:"risk"`
	Author       string `json:"author"`
	Content      string `json:"content"`
}

var (
	runbookMu    sync.RWMutex
	runbookStore = initialRunbooks()
)

func initialRunbooks() map[string]RunbookEntry {
	now := time.Now().UTC().Format(time.RFC3339)
	seed := []RunbookEntry{
		{
			ID:           "rb-payment-signing",
			Title:        "PaymentService Signing Profile Rollback & Chaos Mitigation",
			Service:      "paymentservice",
			FaultPattern: "signingProfile v9-missing / PodChaos / HTTP 503",
			Risk:         "Guarded",
			Author:       "payments-oncall@team",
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
			Author:       "platform-sre@team",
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
			Author:       "fulfilment-team",
			Content: "## Diagnostic Checklist\n" +
				"1. Query `network_drops` between `checkoutservice` and `shippingservice`.\n" +
				"2. Confirm whether `NetworkChaos` (`action: partition`) is active in namespace `boutique`.\n" +
				"3. Do NOT restart `checkoutservice`; clear the network partition CRD after human confirmation.",
			UpdatedAt: now,
		},
	}
	m := make(map[string]RunbookEntry, len(seed))
	for _, r := range seed {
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
	if s.workDir == "" {
		return ""
	}
	return filepath.Join(s.workDir, ".fulcrum-workbench", "runbooks.json")
}

// ListRunbooks returns all team-contributed runbooks sorted newest first.
func (s *Service) ListRunbooks() []RunbookEntry {
	runbookMu.RLock()
	out := make([]RunbookEntry, 0, len(runbookStore))
	for _, r := range runbookStore {
		out = append(out, r)
	}
	runbookMu.RUnlock()
	sort.SliceStable(out, func(i, j int) bool {
		return out[i].UpdatedAt > out[j].UpdatedAt
	})
	return out
}

// AddRunbook saves a team-authored runbook and persists custom additions on disk.
func (s *Service) AddRunbook(req AddRunbookRequest) (RunbookEntry, error) {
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
	id := fmt.Sprintf("rb-%s-%d", slugify(svcName), time.Now().UnixMilli()%100000)
	entry := RunbookEntry{
		ID:           id,
		Title:        title,
		Service:      svcName,
		FaultPattern: nonEmpty(strings.TrimSpace(req.FaultPattern), "General incident triage"),
		Risk:         risk,
		Author:       nonEmpty(strings.TrimSpace(req.Author), "oncall-team"),
		Content:      content,
		Steps:        extractRunbookSteps(content),
		UpdatedAt:    time.Now().UTC().Format(time.RFC3339),
	}

	runbookMu.Lock()
	runbookStore[id] = entry
	all := make([]RunbookEntry, 0, len(runbookStore))
	for _, r := range runbookStore {
		all = append(all, r)
	}
	runbookMu.Unlock()

	if p := s.runbooksPersistPath(); p != "" && !s.forceOffline {
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		if b, err := json.MarshalIndent(all, "", "  "); err == nil {
			_ = os.WriteFile(p, b, 0o644)
		}
	}
	s.audit.Record(entry.Author, "add_runbook", entry.Service, "saved", entry.Title)
	return entry, nil
}

// DeleteRunbook removes a team runbook by ID.
func (s *Service) DeleteRunbook(id string) bool {
	runbookMu.Lock()
	_, ok := runbookStore[id]
	if ok {
		delete(runbookStore, id)
	}
	runbookMu.Unlock()
	if ok {
		s.audit.Record("oncall-team", "delete_runbook", id, "deleted", "")
	}
	return ok
}

// searchRunbooksText matches team runbooks against a free-text query or service name.
func (s *Service) searchRunbooksText(query string) string {
	q := strings.ToLower(strings.TrimSpace(query))
	all := s.ListRunbooks()
	var matches []RunbookEntry
	for _, rb := range all {
		hay := strings.ToLower(rb.Title + " " + rb.Service + " " + rb.FaultPattern + " " + rb.Content)
		if q == "" || strings.Contains(hay, q) {
			matches = append(matches, rb)
		}
	}
	if len(matches) == 0 {
		matches = all
	}
	if len(matches) == 0 {
		return "(no team runbooks matched)"
	}
	var b strings.Builder
	fmt.Fprintf(&b, "Matched %d team runbook(s):\n", len(matches))
	for _, rb := range matches {
		fmt.Fprintf(&b, "\n### [%s] %s (service=%s, risk=%s, author=%s)\nPattern: %s\n%s\n",
			rb.ID, rb.Title, rb.Service, rb.Risk, rb.Author, rb.FaultPattern, rb.Content)
	}
	return b.String()
}

type runbookSearchTool struct {
	svc *Service
}

func (t runbookSearchTool) Name() string { return "search_runbooks" }
func (t runbookSearchTool) Description() string {
	return "Search team-contributed incident runbooks and standard operating procedures (SOPs) by service name or symptom before proposing remediation."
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
