// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"bytes"
	"encoding/json"
	"slices"
	"strings"
	"time"
)

type httpWindow struct {
	Requests int     `json:"requests"`
	Errors   int     `json:"errors"`
	Probes   int     `json:"probes"`
	P95      float64 `json:"p95"`
	ProbeP95 float64 `json:"probe_p95"`
	Latest   string  `json:"latest"`
}

// frontendHTTP retains only aggregate observations, never request URLs or session IDs.
func frontendHTTP(logs []byte) httpWindow {
	var h httpWindow
	var app, probes []float64
	for line := range bytes.Lines(logs) {
		var e struct {
			Path      string    `json:"http.req.path"`
			Status    int       `json:"http.resp.status"`
			Duration  float64   `json:"http.resp.took_ms"`
			Timestamp time.Time `json:"timestamp"`
		}
		if json.Unmarshal(line, &e) != nil || e.Status < 100 {
			continue
		}
		if !e.Timestamp.IsZero() {
			h.Latest = e.Timestamp.UTC().Format(time.RFC3339)
		}
		path, _, _ := strings.Cut(e.Path, "?")
		switch path {
		case "/_healthz", "/healthz", "/health", "/readyz", "/ready":
			probes = append(probes, e.Duration)
		default:
			app = append(app, e.Duration)
			if e.Status >= 500 {
				h.Errors++
			}
		}
	}
	p95 := func(values []float64) float64 {
		if len(values) == 0 {
			return 0
		}
		slices.Sort(values)
		return values[(95*len(values)-1)/100]
	}
	h.Probes, h.Requests = len(probes), len(app)
	h.P95, h.ProbeP95 = p95(app), p95(probes)
	return h
}
