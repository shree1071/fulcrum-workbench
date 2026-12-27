// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	promclient "github.com/shree1071/fulcrum/internal/metrics/prometheus"
	"github.com/shree1071/fulcrum/internal/providers"
	"github.com/shree1071/fulcrum/internal/redact"
)

const (
	defaultGrafanaDSUID    = "prometheus"
	defaultSnapshotMinutes = 60
	maxSnapshotMinutes     = 1440
	maxSnapshotSeries      = 6
	maxSnapshotPoints      = 96
)

// MetricSnapshotPoint is one frozen (unix seconds, value) point in a metric snapshot.
type MetricSnapshotPoint struct {
	TS    int64   `json:"ts"`
	Value float64 `json:"value"`
}

// MetricSnapshotSeries holds one downsampled time series and its anomaly summary stats.
type MetricSnapshotSeries struct {
	Name     string                `json:"name"`
	Labels   map[string]string     `json:"labels,omitempty"`
	Points   []MetricSnapshotPoint `json:"points"`
	Baseline float64               `json:"baseline"`
	Peak     float64               `json:"peak"`
	PeakTS   int64                 `json:"peak_ts"`
	Latest   float64               `json:"latest"`
	Min      float64               `json:"min"`
}

// MetricSnapshot is a frozen, data-driven Prometheus time-series snapshot stored
// directly inside a ToolEvent so Lory can display crisp interactive charts and
// link to Grafana Explore without needing headless browser screenshots.
type MetricSnapshot struct {
	Kind        string                 `json:"kind"`   // always "metric_snapshot"
	Source      string                 `json:"source"` // "prometheus"
	Title       string                 `json:"title"`
	Description string                 `json:"description,omitempty"`
	Query       string                 `json:"query"`
	Unit        string                 `json:"unit,omitempty"`
	Start       int64                  `json:"start"`
	End         int64                  `json:"end"`
	StepSeconds int64                  `json:"step_seconds"`
	Summary     string                 `json:"summary"`
	Series      []MetricSnapshotSeries `json:"series"`
	GrafanaURL  string                 `json:"grafana_url,omitempty"`
	Truncated   bool                   `json:"truncated,omitempty"`
}

// ObservabilityStatus describes Prometheus and Grafana connectivity for the UI.
// Secrets and bearer tokens are never returned.
type ObservabilityStatus struct {
	PrometheusConfigured bool   `json:"prometheus_configured"`
	PrometheusURL        string `json:"prometheus_url,omitempty"`
	PrometheusReachable  bool   `json:"prometheus_reachable"`
	PrometheusFlavor     string `json:"prometheus_flavor,omitempty"`
	PrometheusError      string `json:"prometheus_error,omitempty"`
	PrometheusAlerts     int    `json:"prometheus_alerts"`
	PrometheusFiring     int    `json:"prometheus_firing"`
	GrafanaConfigured    bool   `json:"grafana_configured"`
	GrafanaURL           string `json:"grafana_url,omitempty"`
	GrafanaReachable     bool   `json:"grafana_reachable"`
	GrafanaDatasourceUID string `json:"grafana_datasource_uid,omitempty"`
	GrafanaVersion       string `json:"grafana_version,omitempty"`
	GrafanaError         string `json:"grafana_error,omitempty"`
	DefaultDashboardURL  string `json:"default_dashboard_url,omitempty"`
	SampleExploreURL     string `json:"sample_explore_url,omitempty"`
	CheckedAt            string `json:"checked_at"`
}

// ObservabilityConfigureRequest updates the workbench's Prometheus & Grafana
// wiring in memory. Optional tokens are stored server-side and never echoed back.
type ObservabilityConfigureRequest struct {
	PrometheusURL        string `json:"prometheus_url"`
	GrafanaURL           string `json:"grafana_url"`
	GrafanaToken         string `json:"grafana_token,omitempty"`
	GrafanaDatasourceUID string `json:"grafana_datasource_uid,omitempty"`
}

// SnapshotRequest asks the backend to capture a point-in-time Prometheus snapshot.
type SnapshotRequest struct {
	Query         string `json:"query"`
	Title         string `json:"title,omitempty"`
	Description   string `json:"description,omitempty"`
	Unit          string `json:"unit,omitempty"`
	WindowMinutes int    `json:"window_minutes,omitempty"`
	StepSeconds   int64  `json:"step_seconds,omitempty"`
	Start         string `json:"start,omitempty"`
	End           string `json:"end,omitempty"`
}

type obsConfig struct {
	promURL      string
	promTokenEnv string
	grafanaURL   string
	grafanaToken string
	grafanaDSUID string
}

// PrometheusURL returns the active Prometheus base URL (runtime override or env).
func (s *Service) PrometheusURL() string {
	return s.observabilityConfig().promURL
}

func (s *Service) observabilityConfig() obsConfig {
	s.mu.RLock()
	cfg := obsConfig{
		promURL:      strings.TrimRight(strings.TrimSpace(s.promURL), "/"),
		grafanaURL:   strings.TrimRight(strings.TrimSpace(s.grafanaURL), "/"),
		grafanaToken: strings.TrimSpace(s.grafanaToken),
		grafanaDSUID: strings.TrimSpace(s.grafanaDSUID),
	}
	s.mu.RUnlock()

	if cfg.promURL == "" {
		cfg.promURL = prometheusBase()
	}
	cfg.promTokenEnv = strings.TrimSpace(os.Getenv("PROMETHEUS_TOKEN_ENV"))
	if cfg.grafanaURL == "" {
		cfg.grafanaURL = strings.TrimRight(strings.TrimSpace(os.Getenv("GRAFANA_URL")), "/")
	}
	if cfg.grafanaToken == "" {
		cfg.grafanaToken = firstNonEmptyEnv("GRAFANA_API_KEY", "GRAFANA_TOKEN")
	}
	if cfg.grafanaDSUID == "" {
		cfg.grafanaDSUID = strings.TrimSpace(os.Getenv("GRAFANA_DATASOURCE_UID"))
	}
	if cfg.grafanaDSUID == "" {
		cfg.grafanaDSUID = defaultGrafanaDSUID
	}
	return cfg
}

func firstNonEmptyEnv(keys ...string) string {
	for _, k := range keys {
		if v := strings.TrimSpace(os.Getenv(k)); v != "" {
			return v
		}
	}
	return ""
}

func validateHTTPURL(raw, field string) (string, error) {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" {
		return "", nil
	}
	u, err := url.Parse(trimmed)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", fmt.Errorf("%s must be a valid http:// or https:// URL", field)
	}
	u.User = nil
	return strings.TrimRight(u.String(), "/"), nil
}

func (s *Service) newPromClient(cfg obsConfig) *promclient.Client {
	return promclient.NewWithAuth(cfg.promURL, cfg.promTokenEnv, nil)
}

// grafanaDashboardSummary caches a Grafana dashboard and its extracted panel PromQL queries.
type grafanaDashboardSummary struct {
	UID    string              `json:"uid"`
	Title  string              `json:"title"`
	Folder string              `json:"folder,omitempty"`
	URL    string              `json:"url"`
	Panels []grafanaPanelQuery `json:"panels"`
}

type grafanaPanelQuery struct {
	ID       int    `json:"id"`
	Title    string `json:"title"`
	Type     string `json:"type"`
	Expr     string `json:"expr"`
	Unit     string `json:"unit,omitempty"`
	PanelURL string `json:"panel_url"`
}

const grafanaCacheTTL = 60 * time.Second

func (s *Service) invalidateGrafanaCache() {
	s.grafCacheMu.Lock()
	s.grafCacheAt = time.Time{}
	s.grafCacheDash = nil
	s.grafCacheMu.Unlock()
}

// loadGrafanaDashboards fetches Grafana dashboards and their exact panel PromQL
// expressions via /api/search + /api/dashboards/uid/{uid}, cached for 60s so
// Lory can go straight through real Grafana queries with ~0ms overhead.
func (s *Service) loadGrafanaDashboards(ctx context.Context, cfg obsConfig) ([]grafanaDashboardSummary, error) {
	if cfg.grafanaURL == "" {
		return nil, fmt.Errorf("Grafana is not configured")
	}
	s.grafCacheMu.Lock()
	if !s.grafCacheAt.IsZero() && time.Since(s.grafCacheAt) < grafanaCacheTTL && len(s.grafCacheDash) > 0 {
		cached := s.grafCacheDash
		s.grafCacheMu.Unlock()
		return cached, nil
	}
	s.grafCacheMu.Unlock()

	reqCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	client := &http.Client{Timeout: 5 * time.Second}

	searchReq, err := http.NewRequestWithContext(reqCtx, http.MethodGet, cfg.grafanaURL+"/api/search?type=dash-db&limit=10", nil)
	if err != nil {
		return nil, err
	}
	if cfg.grafanaToken != "" {
		searchReq.Header.Set("Authorization", "Bearer "+cfg.grafanaToken)
	}
	resp, err := client.Do(searchReq)
	if err != nil {
		return nil, fmt.Errorf("grafana search: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("grafana search HTTP %d", resp.StatusCode)
	}
	var items []struct {
		UID         string `json:"uid"`
		Title       string `json:"title"`
		URL         string `json:"url"`
		FolderTitle string `json:"folderTitle"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&items); err != nil {
		return nil, fmt.Errorf("parse grafana search: %w", err)
	}

	out := make([]grafanaDashboardSummary, 0, len(items))
	for _, it := range items {
		fullURL := it.URL
		if strings.HasPrefix(fullURL, "/") {
			fullURL = cfg.grafanaURL + fullURL
		}
		summary := grafanaDashboardSummary{
			UID:    it.UID,
			Title:  it.Title,
			Folder: it.FolderTitle,
			URL:    fullURL,
		}
		// Fetch panel PromQL expressions for each dashboard (bounded, best-effort).
		dashReq, derr := http.NewRequestWithContext(reqCtx, http.MethodGet, cfg.grafanaURL+"/api/dashboards/uid/"+url.PathEscape(it.UID), nil)
		if derr == nil {
			if cfg.grafanaToken != "" {
				dashReq.Header.Set("Authorization", "Bearer "+cfg.grafanaToken)
			}
			if dResp, dErr := client.Do(dashReq); dErr == nil {
				if dResp.StatusCode == http.StatusOK {
					var detail struct {
						Dashboard struct {
							Panels []rawGrafanaPanel `json:"panels"`
						} `json:"dashboard"`
					}
					if json.NewDecoder(io.LimitReader(dResp.Body, 2<<20)).Decode(&detail) == nil {
						summary.Panels = extractGrafanaPanels(detail.Dashboard.Panels, fullURL)
					}
				}
				_ = dResp.Body.Close()
			}
		}
		out = append(out, summary)
	}

	s.grafCacheMu.Lock()
	s.grafCacheAt = time.Now()
	s.grafCacheDash = out
	s.grafCacheMu.Unlock()
	return out, nil
}

type rawGrafanaPanel struct {
	ID          int    `json:"id"`
	Title       string `json:"title"`
	Type        string `json:"type"`
	FieldConfig struct {
		Defaults struct {
			Unit string `json:"unit"`
		} `json:"defaults"`
	} `json:"fieldConfig"`
	Targets []struct {
		Expr string `json:"expr"`
	} `json:"targets"`
	Panels []rawGrafanaPanel `json:"panels"`
}

// extractGrafanaPanels walks both top-level panels and nested row panels so
// dashboards using collapsible Grafana rows expose all their PromQL queries.
func extractGrafanaPanels(panels []rawGrafanaPanel, dashURL string) []grafanaPanelQuery {
	var out []grafanaPanelQuery
	sep := "?"
	if strings.Contains(dashURL, "?") {
		sep = "&"
	}
	for _, p := range panels {
		for _, t := range p.Targets {
			expr := strings.TrimSpace(t.Expr)
			if expr == "" {
				continue
			}
			out = append(out, grafanaPanelQuery{
				ID:       p.ID,
				Title:    p.Title,
				Type:     p.Type,
				Expr:     expr,
				Unit:     p.FieldConfig.Defaults.Unit,
				PanelURL: fmt.Sprintf("%s%sviewPanel=%d", dashURL, sep, p.ID),
			})
		}
		if len(p.Panels) > 0 {
			out = append(out, extractGrafanaPanels(p.Panels, dashURL)...)
		}
	}
	return out
}

// matchGrafanaPanelURL returns a direct Grafana viewPanel URL scoped to the
// snapshot's exact [startSec, endSec] time window when a PromQL query matches
// one of the cached dashboard panels.
func (s *Service) matchGrafanaPanelURL(promql string, startSec, endSec int64) string {
	norm := strings.Join(strings.Fields(promql), " ")
	s.grafCacheMu.Lock()
	dashes := s.grafCacheDash
	s.grafCacheMu.Unlock()
	for _, d := range dashes {
		for _, p := range d.Panels {
			if strings.Join(strings.Fields(p.Expr), " ") == norm && p.PanelURL != "" {
				if startSec > 0 && endSec > startSec {
					return fmt.Sprintf("%s&from=%d&to=%d", p.PanelURL, startSec*1000, endSec*1000)
				}
				return p.PanelURL
			}
		}
	}
	return ""
}

// grafanaContextBlock builds a compact prompt block containing cached Grafana
// dashboard panel PromQL queries so Gemini skips discovery round-trips and
// queries real Grafana expressions directly in one parallel batch.
func (s *Service) grafanaContextBlock(ctx context.Context) string {
	cfg := s.observabilityConfig()
	if cfg.grafanaURL == "" && cfg.promURL == "" {
		return ""
	}
	dashes, err := s.loadGrafanaDashboards(ctx, cfg)
	if err != nil || len(dashes) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("\nConnected Grafana dashboards & EXACT panel PromQL queries:\n")
	b.WriteString("IMPORTANT: Copy the exact PromQL expression verbatim into prometheus_query_range (call all needed panels + prometheus_alerts in ONE single parallel turn). Do NOT invent modified PromQL and do NOT call prometheus_metrics for metrics listed here.\n")
	for _, d := range dashes {
		fmt.Fprintf(&b, "- Dashboard %q (uid=%s): %s\n", d.Title, d.UID, d.URL)
		limit := min(len(d.Panels), 10)
		for _, p := range d.Panels[:limit] {
			unit := ""
			if p.Unit != "" {
				unit = " unit=" + p.Unit
			}
			fmt.Fprintf(&b, "  - [%s]%s: `%s`\n", p.Title, unit, p.Expr)
		}
	}
	return b.String()
}

// ConfigureObservability saves validated Prometheus & Grafana endpoints on the
// workbench service and immediately returns a fresh connectivity probe.
func (s *Service) ConfigureObservability(ctx context.Context, req ObservabilityConfigureRequest) (ObservabilityStatus, error) {
	promURL, err := validateHTTPURL(req.PrometheusURL, "prometheus_url")
	if err != nil {
		return ObservabilityStatus{}, err
	}
	grafanaURL, err := validateHTTPURL(req.GrafanaURL, "grafana_url")
	if err != nil {
		return ObservabilityStatus{}, err
	}
	dsUID := strings.TrimSpace(req.GrafanaDatasourceUID)
	if dsUID == "" {
		dsUID = defaultGrafanaDSUID
	}

	s.mu.Lock()
	oldGrafanaURL := strings.TrimRight(strings.TrimSpace(s.grafanaURL), "/")
	s.promURL = promURL
	s.grafanaURL = grafanaURL
	s.grafanaDSUID = dsUID
	if strings.TrimSpace(req.GrafanaToken) != "" {
		s.grafanaToken = strings.TrimSpace(req.GrafanaToken)
	} else if grafanaURL != oldGrafanaURL {
		// Never forward a previous Grafana host's bearer token to a new URL.
		s.grafanaToken = ""
	}
	s.mu.Unlock()
	s.invalidateGrafanaCache()

	s.audit.Record("operator", "observability.configure", "grafana", "updated", redact.Secrets(promURL+" "+grafanaURL))
	status := s.GetObservabilityStatus(ctx)
	s.emit("mcp_updated", "", map[string]string{"connector": "grafana", "status": boolStatus(status.PrometheusReachable || status.GrafanaReachable)})
	return status, nil
}

func boolStatus(ok bool) string {
	if ok {
		return "connected"
	}
	return "error"
}

// GetObservabilityStatus probes the configured Prometheus & Grafana servers.
func (s *Service) GetObservabilityStatus(ctx context.Context) ObservabilityStatus {
	cfg := s.observabilityConfig()
	now := time.Now().UTC()
	st := ObservabilityStatus{
		PrometheusConfigured: cfg.promURL != "",
		PrometheusURL:        cfg.promURL,
		GrafanaConfigured:    cfg.grafanaURL != "",
		GrafanaURL:           cfg.grafanaURL,
		GrafanaDatasourceUID: cfg.grafanaDSUID,
		CheckedAt:            now.Format(time.RFC3339),
	}

	// Probe Prometheus and Grafana concurrently with independent timeouts so a
	// slow Prometheus scrape never starves the Grafana health check.
	var wg sync.WaitGroup
	if cfg.promURL != "" {
		wg.Add(1)
		go func() {
			defer wg.Done()
			pCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
			defer cancel()
			c := s.newPromClient(cfg)
			flavor := c.DetectFlavor(pCtx)
			if flavor != promclient.FlavorUnknown {
				st.PrometheusFlavor = string(flavor)
			}
			if _, err := c.Query(pCtx, "up", time.Time{}); err != nil {
				st.PrometheusError = redact.Secrets(err.Error())
			} else {
				st.PrometheusReachable = true
				if rules, rerr := c.AlertRules(pCtx); rerr == nil {
					st.PrometheusAlerts = len(rules)
					for _, r := range rules {
						if r.State == "firing" {
							st.PrometheusFiring++
						}
					}
				}
			}
		}()
	}

	if cfg.grafanaURL != "" {
		wg.Add(1)
		go func() {
			defer wg.Done()
			gCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
			defer cancel()
			ver, err := probeGrafanaHealth(gCtx, cfg)
			if err != nil {
				st.GrafanaError = redact.Secrets(err.Error())
			} else {
				st.GrafanaReachable = true
				st.GrafanaVersion = ver
				if uid := discoverGrafanaPromUID(gCtx, cfg); uid != "" {
					st.GrafanaDatasourceUID = uid
					s.mu.Lock()
					if s.grafanaDSUID == "" || s.grafanaDSUID == defaultGrafanaDSUID {
						s.grafanaDSUID = uid
					}
					s.mu.Unlock()
				}
				if dashes, derr := s.loadGrafanaDashboards(gCtx, cfg); derr == nil && len(dashes) > 0 {
					st.DefaultDashboardURL = dashes[0].URL
				}
			}
			st.SampleExploreURL = grafanaExploreURL(cfg.grafanaURL, st.GrafanaDatasourceUID, "up", now.Add(-time.Hour).Unix(), now.Unix())
		}()
	}
	wg.Wait()

	return st
}

func probeGrafanaHealth(ctx context.Context, cfg obsConfig) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cfg.grafanaURL+"/api/health", nil)
	if err != nil {
		return "", err
	}
	if cfg.grafanaToken != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.grafanaToken)
	}
	client := &http.Client{Timeout: 4 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("grafana health check: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("grafana returned HTTP %d", resp.StatusCode)
	}
	var payload struct {
		Version string `json:"version"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<16)).Decode(&payload); err != nil {
		return "", nil
	}
	return payload.Version, nil
}

func discoverGrafanaPromUID(ctx context.Context, cfg obsConfig) string {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cfg.grafanaURL+"/api/datasources", nil)
	if err != nil {
		return ""
	}
	if cfg.grafanaToken != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.grafanaToken)
	}
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		if resp != nil {
			_ = resp.Body.Close()
		}
		return ""
	}
	defer resp.Body.Close()
	var sources []struct {
		UID       string `json:"uid"`
		Type      string `json:"type"`
		IsDefault bool   `json:"isDefault"`
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&sources) != nil {
		return ""
	}
	first := ""
	for _, ds := range sources {
		if ds.Type != "prometheus" || ds.UID == "" {
			continue
		}
		if ds.IsDefault {
			return ds.UID
		}
		if first == "" {
			first = ds.UID
		}
	}
	return first
}

// grafanaExploreURL builds a clickable Grafana Explore deep-link for the exact
// PromQL query and [startSec, endSec] time range.
func grafanaExploreURL(baseURL, dsUID, promql string, startSec, endSec int64) string {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if base == "" {
		return ""
	}
	if dsUID == "" {
		dsUID = defaultGrafanaDSUID
	}
	panes := map[string]any{
		"a": map[string]any{
			"datasource": dsUID,
			"queries": []map[string]any{
				{
					"refId": "A",
					"expr":  promql,
					"range": true,
				},
			},
			"range": map[string]string{
				"from": strconv.FormatInt(startSec*1000, 10),
				"to":   strconv.FormatInt(endSec*1000, 10),
			},
		},
	}
	b, err := json.Marshal(panes)
	if err != nil {
		return base + "/explore"
	}
	q := url.Values{}
	q.Set("schemaVersion", "1")
	q.Set("panes", string(b))
	q.Set("orgId", "1")
	return base + "/explore?" + q.Encode()
}

// CaptureMetricSnapshot runs a PromQL range query against Prometheus and returns
// a frozen, downsampled MetricSnapshot with baseline/peak anomaly stats and a
// Grafana Explore link.
func (s *Service) CaptureMetricSnapshot(ctx context.Context, req SnapshotRequest) (*MetricSnapshot, error) {
	cfg := s.observabilityConfig()
	if cfg.promURL == "" {
		return nil, fmt.Errorf("Prometheus is not configured — set PROMETHEUS_URL (or FULCRUM_GRAPH_PROMETHEUS_URL) or configure it under Connectors -> Grafana & Prometheus")
	}
	promql := strings.TrimSpace(req.Query)
	if promql == "" {
		return nil, fmt.Errorf("query (PromQL expression) is required")
	}

	now := time.Now().UTC()
	end := now
	if raw := strings.TrimSpace(req.End); raw != "" {
		parsed, err := parseSnapshotTime(raw)
		if err != nil {
			return nil, fmt.Errorf("invalid end time: %w", err)
		}
		end = parsed
	}
	winMin := req.WindowMinutes
	if winMin <= 0 {
		winMin = defaultSnapshotMinutes
	}
	if winMin > maxSnapshotMinutes {
		winMin = maxSnapshotMinutes
	}
	start := end.Add(-time.Duration(winMin) * time.Minute)
	if raw := strings.TrimSpace(req.Start); raw != "" {
		parsed, err := parseSnapshotTime(raw)
		if err != nil {
			return nil, fmt.Errorf("invalid start time: %w", err)
		}
		start = parsed
	}
	if !end.After(start) {
		return nil, fmt.Errorf("end time must be after start time")
	}

	spanSec := int64(end.Sub(start).Seconds())
	stepSec := req.StepSeconds
	if stepSec <= 0 {
		stepSec = max(15, spanSec/60)
	}
	if spanSec/stepSec > 300 {
		stepSec = max(15, spanSec/120)
	}

	qCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	matrix, err := s.newPromClient(cfg).QueryRange(qCtx, promql, providers.TimeWindow{Start: start, End: end}, time.Duration(stepSec)*time.Second)
	if err != nil {
		return nil, fmt.Errorf("prometheus query_range: %w", err)
	}

	series := make([]MetricSnapshotSeries, 0, len(matrix))
	for _, m := range matrix {
		pts := make([]MetricSnapshotPoint, 0, len(m.Points))
		for _, p := range m.Points {
			if math.IsNaN(p.Value) || math.IsInf(p.Value, 0) {
				continue
			}
			pts = append(pts, MetricSnapshotPoint{
				TS:    p.Time.Unix(),
				Value: roundSig(p.Value),
			})
		}
		if len(pts) == 0 {
			continue
		}
		series = append(series, buildSnapshotSeries(m.Metric, pts))
	}

	// Sort most anomalous series first (largest spike delta, then highest peak).
	sort.SliceStable(series, func(i, j int) bool {
		di := series[i].Peak - series[i].Baseline
		dj := series[j].Peak - series[j].Baseline
		if di != dj {
			return di > dj
		}
		return series[i].Peak > series[j].Peak
	})

	truncated := false
	if len(series) > maxSnapshotSeries {
		series = series[:maxSnapshotSeries]
		truncated = true
	}

	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = promql
		if len(title) > 64 {
			title = title[:61] + "…"
		}
	}

	unit := strings.TrimSpace(req.Unit)
	summary := summarizeSnapshot(series, unit)
	exploreURL := s.matchGrafanaPanelURL(promql, start.Unix(), end.Unix())
	if exploreURL == "" {
		exploreURL = grafanaExploreURL(cfg.grafanaURL, cfg.grafanaDSUID, promql, start.Unix(), end.Unix())
	}

	return &MetricSnapshot{
		Kind:        "metric_snapshot",
		Source:      "prometheus",
		Title:       title,
		Description: strings.TrimSpace(req.Description),
		Query:       promql,
		Unit:        unit,
		Start:       start.Unix(),
		End:         end.Unix(),
		StepSeconds: stepSec,
		Summary:     summary,
		Series:      series,
		GrafanaURL:  exploreURL,
		Truncated:   truncated,
	}, nil
}

func buildSnapshotSeries(labels map[string]string, pts []MetricSnapshotPoint) MetricSnapshotSeries {
	peakIdx := 0
	minVal := pts[0].Value
	for i, p := range pts {
		if p.Value > pts[peakIdx].Value {
			peakIdx = i
		}
		if p.Value < minVal {
			minVal = p.Value
		}
	}

	// Use the median of the opening 25% of samples as the baseline so a spike
	// later in the window does not inflate its own baseline.
	baseEnd := max(1, len(pts)/4)
	if len(pts) < 4 {
		baseEnd = len(pts)
	}
	baseVals := make([]float64, baseEnd)
	for i := 0; i < baseEnd; i++ {
		baseVals[i] = pts[i].Value
	}
	slices.Sort(baseVals)
	baseline := baseVals[len(baseVals)/2]

	peak := pts[peakIdx]
	latest := pts[len(pts)-1]
	downsampled := downsamplePreservePeak(pts, peakIdx, maxSnapshotPoints)

	cleanLabels := make(map[string]string, len(labels))
	for k, v := range labels {
		if k != "__name__" {
			cleanLabels[k] = v
		}
	}

	return MetricSnapshotSeries{
		Name:     formatSeriesName(labels),
		Labels:   cleanLabels,
		Points:   downsampled,
		Baseline: roundSig(baseline),
		Peak:     peak.Value,
		PeakTS:   peak.TS,
		Latest:   latest.Value,
		Min:      minVal,
	}
}

func downsamplePreservePeak(pts []MetricSnapshotPoint, peakIdx, maxPts int) []MetricSnapshotPoint {
	if len(pts) <= maxPts || maxPts < 3 {
		return pts
	}
	keep := make(map[int]bool, maxPts)
	keep[0] = true
	keep[len(pts)-1] = true
	keep[peakIdx] = true

	stride := float64(len(pts)-1) / float64(maxPts-1)
	for i := 1; i < maxPts-1; i++ {
		idx := int(math.Round(float64(i) * stride))
		if idx >= 0 && idx < len(pts) {
			keep[idx] = true
		}
	}
	indices := make([]int, 0, len(keep))
	for idx := range keep {
		indices = append(indices, idx)
	}
	sort.Ints(indices)
	out := make([]MetricSnapshotPoint, 0, len(indices))
	for _, idx := range indices {
		out = append(out, pts[idx])
	}
	return out
}

func formatSeriesName(labels map[string]string) string {
	for _, key := range []string{"service", "service_name", "deployment", "pod", "job", "instance", "container"} {
		if v := strings.TrimSpace(labels[key]); v != "" {
			if len(labels) <= 2 {
				return v
			}
			return key + "=" + v
		}
	}
	if name := strings.TrimSpace(labels["__name__"]); name != "" {
		return name
	}
	if len(labels) == 0 {
		return "value"
	}
	keys := make([]string, 0, len(labels))
	for k := range labels {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	if len(keys) > 2 {
		keys = keys[:2]
	}
	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		parts = append(parts, k+"="+labels[k])
	}
	return strings.Join(parts, ", ")
}

func summarizeSnapshot(series []MetricSnapshotSeries, unit string) string {
	if len(series) == 0 {
		return "No matching time-series points returned for this window."
	}
	top := series[0]
	unitFor := func(v float64) string {
		if unit == "" {
			return ""
		}
		if unit == "%" {
			return "%"
		}
		if v == 1 && strings.HasSuffix(unit, "s") && unit != "ms" && unit != "s" && unit != "rps" && unit != "bytes" {
			return " " + strings.TrimSuffix(unit, "s")
		}
		return " " + unit
	}
	if top.Baseline == top.Peak && top.Peak == top.Latest {
		return fmt.Sprintf("Steady at %s%s across window", formatNum(top.Latest), unitFor(top.Latest))
	}
	peakTime := time.Unix(top.PeakTS, 0).UTC().Format("15:04:05 UTC")
	return fmt.Sprintf("Baseline %s%s → Peak %s%s at %s · Latest %s%s",
		formatNum(top.Baseline), unitFor(top.Baseline),
		formatNum(top.Peak), unitFor(top.Peak),
		peakTime,
		formatNum(top.Latest), unitFor(top.Latest),
	)
}

func parseSnapshotTime(raw string) (time.Time, error) {
	if unix, err := strconv.ParseInt(raw, 10, 64); err == nil {
		return time.Unix(unix, 0).UTC(), nil
	}
	if t, err := time.Parse(time.RFC3339, raw); err == nil {
		return t.UTC(), nil
	}
	return time.Time{}, fmt.Errorf("expected RFC3339 or unix seconds, got %q", raw)
}

func roundSig(v float64) float64 {
	if v == 0 {
		return 0
	}
	return math.Round(v*10000) / 10000
}

func formatNum(v float64) string {
	if math.Abs(v-math.Round(v)) < 0.001 {
		return strconv.FormatInt(int64(math.Round(v)), 10)
	}
	return strconv.FormatFloat(v, 'f', 2, 64)
}

// digestMetricSnapshot converts a MetricSnapshot JSON payload into a compact
// text summary for the LLM prompt so Gemini gets exact stats & key timestamps
// without wasting tokens on 96 raw points per series.
func digestMetricSnapshot(raw string) (string, bool) {
	if !strings.Contains(raw, `"metric_snapshot"`) {
		return raw, false
	}
	var snap MetricSnapshot
	if err := json.Unmarshal([]byte(raw), &snap); err != nil || snap.Kind != "metric_snapshot" {
		return raw, false
	}
	var b strings.Builder
	fmt.Fprintf(&b, "Metric snapshot: %s\n", snap.Title)
	fmt.Fprintf(&b, "Query: %s\n", snap.Query)
	fmt.Fprintf(&b, "Window: %s to %s (step %ds)\n",
		time.Unix(snap.Start, 0).UTC().Format(time.RFC3339),
		time.Unix(snap.End, 0).UTC().Format(time.RFC3339),
		snap.StepSeconds,
	)
	fmt.Fprintf(&b, "Summary: %s\n", snap.Summary)
	if snap.GrafanaURL != "" {
		fmt.Fprintf(&b, "Grafana Explore: %s\n", snap.GrafanaURL)
	}
	for _, ser := range snap.Series {
		fmt.Fprintf(&b, "- Series %q: baseline=%s min=%s peak=%s (at %s) latest=%s points=%d",
			ser.Name,
			formatNum(ser.Baseline),
			formatNum(ser.Min),
			formatNum(ser.Peak),
			time.Unix(ser.PeakTS, 0).UTC().Format("15:04:05Z"),
			formatNum(ser.Latest),
			len(ser.Points),
		)
		if len(ser.Points) > 0 {
			b.WriteString(" samples=[")
			stride := max(1, len(ser.Points)/6)
			first := true
			for i := 0; i < len(ser.Points); i += stride {
				if !first {
					b.WriteString(", ")
				}
				first = false
				p := ser.Points[i]
				fmt.Fprintf(&b, "%s:%s", time.Unix(p.TS, 0).UTC().Format("15:04"), formatNum(p.Value))
			}
			b.WriteString("]")
		}
		b.WriteByte('\n')
	}
	b.WriteString("Note: Full time-series chart is already attached to this evidence ID in the UI.")
	return b.String(), true
}

// ---------- Chat / MCP Tools for Prometheus & Grafana ----------

type obsChatTool struct {
	svc    *Service
	name   string
	desc   string
	schema string
	run    func(ctx context.Context, args string) (string, error)
}

func (t obsChatTool) Name() string        { return t.name }
func (t obsChatTool) Description() string { return t.desc }
func (t obsChatTool) Schema() string      { return t.schema }
func (t obsChatTool) Call(ctx context.Context, args string) (string, error) {
	return t.run(ctx, args)
}

func observabilityChatTools(svc *Service) []chatTool {
	return []chatTool{
		obsChatTool{
			svc:  svc,
			name: "prometheus_query_range",
			desc: "Capture a point-in-time Prometheus metric snapshot (time-series chart) over a window. Use this to visually show how a metric spiked, dropped, or recovered during an incident. The UI renders the returned JSON directly as an interactive chart with baseline/peak markers and a Grafana Explore link.",
			schema: `{
				"type": "object",
				"properties": {
					"query": {"type": "string", "description": "PromQL expression (discover real names first with prometheus_metrics if unsure)"},
					"title": {"type": "string", "description": "Short chart title, e.g. 'Checkout error rate (1h window)'"},
					"description": {"type": "string", "description": "One-sentence explanation of what the chart proves"},
					"unit": {"type": "string", "description": "Optional unit suffix such as req/s, ms, %, or errors/s"},
					"window_minutes": {"type": "integer", "description": "Lookback duration in minutes (default 60, max 1440)"},
					"step_seconds": {"type": "integer", "description": "Optional scrape/eval step in seconds (auto-calculated if omitted)"}
				},
				"required": ["query"]
			}`,
			run: func(ctx context.Context, args string) (string, error) {
				var req SnapshotRequest
				if err := json.Unmarshal([]byte(args), &req); err != nil {
					return "", fmt.Errorf("invalid arguments: %w", err)
				}
				snap, err := svc.CaptureMetricSnapshot(ctx, req)
				if err != nil {
					return "", err
				}
				b, err := json.Marshal(snap)
				if err != nil {
					return "", err
				}
				return string(b), nil
			},
		},
		obsChatTool{
			svc:  svc,
			name: "prometheus_query",
			desc: "Run an instant PromQL query against Prometheus for the current scalar/vector value of a metric.",
			schema: `{
				"type": "object",
				"properties": {
					"query": {"type": "string", "description": "PromQL instant query expression"}
				},
				"required": ["query"]
			}`,
			run: func(ctx context.Context, args string) (string, error) {
				var in struct {
					Query string `json:"query"`
				}
				if err := json.Unmarshal([]byte(args), &in); err != nil || strings.TrimSpace(in.Query) == "" {
					return "", fmt.Errorf("query is required")
				}
				cfg := svc.observabilityConfig()
				if cfg.promURL == "" {
					return "", fmt.Errorf("Prometheus is not configured (set PROMETHEUS_URL or configure in Connectors -> Grafana & Prometheus)")
				}
				qCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
				defer cancel()
				samples, err := svc.newPromClient(cfg).Query(qCtx, strings.TrimSpace(in.Query), time.Time{})
				if err != nil {
					return "", err
				}
				if len(samples) == 0 {
					return fmt.Sprintf("No samples returned for PromQL %q.", in.Query), nil
				}
				if len(samples) > 40 {
					samples = samples[:40]
				}
				type row struct {
					Metric map[string]string `json:"metric"`
					Value  float64           `json:"value"`
					Time   string            `json:"time"`
				}
				rows := make([]row, 0, len(samples))
				for _, sp := range samples {
					rows = append(rows, row{Metric: sp.Metric, Value: roundSig(sp.Value), Time: sp.Time.UTC().Format(time.RFC3339)})
				}
				out, _ := json.MarshalIndent(map[string]any{
					"kind":        "prometheus_instant",
					"query":       in.Query,
					"samples":     rows,
					"grafana_url": grafanaExploreURL(cfg.grafanaURL, cfg.grafanaDSUID, in.Query, time.Now().Add(-time.Hour).Unix(), time.Now().Unix()),
				}, "", "  ")
				return string(out), nil
			},
		},
		obsChatTool{
			svc:  svc,
			name: "prometheus_alerts",
			desc: "Read Prometheus alerting rules (firing, pending, inactive) with their exact PromQL threshold expressions and annotations.",
			schema: `{
				"type": "object",
				"properties": {
					"name": {"type": "string", "description": "Optional alertname filter"},
					"firing_only": {"type": "boolean", "description": "If true, return only firing and pending rules"}
				}
			}`,
			run: func(ctx context.Context, args string) (string, error) {
				var in struct {
					Name       string `json:"name"`
					FiringOnly bool   `json:"firing_only"`
				}
				_ = json.Unmarshal([]byte(args), &in)
				cfg := svc.observabilityConfig()
				if cfg.promURL == "" {
					return "", fmt.Errorf("Prometheus is not configured (set PROMETHEUS_URL or configure in Connectors -> Grafana & Prometheus)")
				}
				qCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
				defer cancel()
				var names []string
				if strings.TrimSpace(in.Name) != "" {
					names = []string{strings.TrimSpace(in.Name)}
				}
				rules, err := svc.newPromClient(cfg).AlertRules(qCtx, names...)
				if err != nil {
					return "", err
				}
				type alertRow struct {
					Name        string            `json:"name"`
					State       string            `json:"state"`
					Health      string            `json:"health"`
					Query       string            `json:"query"`
					Group       string            `json:"group"`
					For         string            `json:"for,omitempty"`
					Labels      map[string]string `json:"labels,omitempty"`
					Annotations map[string]string `json:"annotations,omitempty"`
					GrafanaURL  string            `json:"grafana_url,omitempty"`
				}
				now := time.Now().UTC()
				rows := make([]alertRow, 0, len(rules))
				for _, r := range rules {
					if in.FiringOnly && r.State != "firing" && r.State != "pending" {
						continue
					}
					forStr := ""
					if r.For > 0 {
						forStr = r.For.String()
					}
					rows = append(rows, alertRow{
						Name:        r.Name,
						State:       r.State,
						Health:      r.Health,
						Query:       r.Query,
						Group:       r.Group,
						For:         forStr,
						Labels:      r.Labels,
						Annotations: r.Annotations,
						GrafanaURL:  grafanaExploreURL(cfg.grafanaURL, cfg.grafanaDSUID, r.Query, now.Add(-time.Hour).Unix(), now.Unix()),
					})
				}
				sort.SliceStable(rows, func(i, j int) bool {
					return alertStateRank(rows[i].State) < alertStateRank(rows[j].State)
				})
				if len(rows) > 50 {
					rows = rows[:50]
				}
				out, _ := json.MarshalIndent(map[string]any{
					"kind":  "prometheus_alerts",
					"count": len(rows),
					"rules": rows,
				}, "", "  ")
				return string(out), nil
			},
		},
		obsChatTool{
			svc:  svc,
			name: "prometheus_metrics",
			desc: "Discover real metric names stored in Prometheus (use before writing a PromQL query so you never guess metric names).",
			schema: `{
				"type": "object",
				"properties": {
					"prefix": {"type": "string", "description": "Optional substring/prefix filter, e.g. http_, process_, fulcrum_"},
					"matcher": {"type": "string", "description": "Optional PromQL selector matcher, e.g. {job=\"prometheus\"}"}
				}
			}`,
			run: func(ctx context.Context, args string) (string, error) {
				var in struct {
					Prefix  string `json:"prefix"`
					Matcher string `json:"matcher"`
				}
				_ = json.Unmarshal([]byte(args), &in)
				cfg := svc.observabilityConfig()
				if cfg.promURL == "" {
					return "", fmt.Errorf("Prometheus is not configured (set PROMETHEUS_URL or configure in Connectors -> Grafana & Prometheus)")
				}
				qCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
				defer cancel()
				var matchers []string
				if m := strings.TrimSpace(in.Matcher); m != "" {
					matchers = []string{m}
				}
				now := time.Now().UTC()
				names, err := svc.newPromClient(cfg).LabelValues(qCtx, "__name__", matchers, providers.TimeWindow{Start: now.Add(-time.Hour), End: now})
				if err != nil {
					return "", err
				}
				prefix := strings.ToLower(strings.TrimSpace(in.Prefix))
				filtered := make([]string, 0, len(names))
				for _, n := range names {
					if prefix == "" || strings.Contains(strings.ToLower(n), prefix) {
						filtered = append(filtered, n)
					}
				}
				sort.Strings(filtered)
				total := len(filtered)
				if len(filtered) > 100 {
					filtered = filtered[:100]
				}
				out, _ := json.MarshalIndent(map[string]any{
					"kind":    "prometheus_metrics",
					"total":   total,
					"metrics": filtered,
				}, "", "  ")
				return string(out), nil
			},
		},
		obsChatTool{
			svc:  svc,
			name: "grafana_dashboard_queries",
			desc: "Read the exact PromQL panel queries, units, and direct viewPanel URLs defined inside connected Grafana dashboards.",
			schema: `{
				"type": "object",
				"properties": {
					"uid": {"type": "string", "description": "Optional dashboard UID (omit to list all dashboards and their panel queries)"}
				}
			}`,
			run: func(ctx context.Context, args string) (string, error) {
				var in struct {
					UID string `json:"uid"`
				}
				_ = json.Unmarshal([]byte(args), &in)
				cfg := svc.observabilityConfig()
				dashes, err := svc.loadGrafanaDashboards(ctx, cfg)
				if err != nil {
					return "", err
				}
				if uid := strings.TrimSpace(in.UID); uid != "" {
					filtered := make([]grafanaDashboardSummary, 0, 1)
					for _, d := range dashes {
						if d.UID == uid {
							filtered = append(filtered, d)
						}
					}
					dashes = filtered
				}
				out, _ := json.MarshalIndent(map[string]any{
					"kind":       "grafana_dashboard_queries",
					"count":      len(dashes),
					"dashboards": dashes,
				}, "", "  ")
				return string(out), nil
			},
		},
		obsChatTool{
			svc:  svc,
			name: "grafana_dashboards",
			desc: "Search dashboards in the connected Grafana instance and return clickable links.",
			schema: `{
				"type": "object",
				"properties": {
					"query": {"type": "string", "description": "Optional dashboard search text"}
				}
			}`,
			run: func(ctx context.Context, args string) (string, error) {
				var in struct {
					Query string `json:"query"`
				}
				_ = json.Unmarshal([]byte(args), &in)
				cfg := svc.observabilityConfig()
				if cfg.grafanaURL == "" {
					return "", fmt.Errorf("Grafana is not configured (set GRAFANA_URL or configure in Connectors -> Grafana & Prometheus)")
				}
				q := url.Values{"type": {"dash-db"}, "limit": {"20"}}
				if strings.TrimSpace(in.Query) != "" {
					q.Set("query", strings.TrimSpace(in.Query))
				}
				reqCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
				defer cancel()
				req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, cfg.grafanaURL+"/api/search?"+q.Encode(), nil)
				if err != nil {
					return "", err
				}
				if cfg.grafanaToken != "" {
					req.Header.Set("Authorization", "Bearer "+cfg.grafanaToken)
				}
				client := &http.Client{Timeout: 8 * time.Second}
				resp, err := client.Do(req)
				if err != nil {
					return "", fmt.Errorf("grafana search: %w", err)
				}
				defer resp.Body.Close()
				if resp.StatusCode != http.StatusOK {
					return "", fmt.Errorf("grafana search returned HTTP %d (check GRAFANA_API_KEY if auth is enabled)", resp.StatusCode)
				}
				var items []struct {
					UID         string   `json:"uid"`
					Title       string   `json:"title"`
					URL         string   `json:"url"`
					FolderTitle string   `json:"folderTitle"`
					Tags        []string `json:"tags"`
				}
				if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&items); err != nil {
					return "", fmt.Errorf("parse grafana search: %w", err)
				}
				type dashRow struct {
					UID    string   `json:"uid"`
					Title  string   `json:"title"`
					Folder string   `json:"folder,omitempty"`
					Tags   []string `json:"tags,omitempty"`
					URL    string   `json:"url"`
				}
				rows := make([]dashRow, 0, len(items))
				for _, it := range items {
					fullURL := it.URL
					if strings.HasPrefix(fullURL, "/") {
						fullURL = cfg.grafanaURL + fullURL
					}
					rows = append(rows, dashRow{
						UID:    it.UID,
						Title:  it.Title,
						Folder: it.FolderTitle,
						Tags:   it.Tags,
						URL:    fullURL,
					})
				}
				out, _ := json.MarshalIndent(map[string]any{
					"kind":       "grafana_dashboards",
					"count":      len(rows),
					"dashboards": rows,
				}, "", "  ")
				return string(out), nil
			},
		},
	}
}

func alertStateRank(state string) int {
	switch state {
	case "firing":
		return 0
	case "pending":
		return 1
	default:
		return 2
	}
}
