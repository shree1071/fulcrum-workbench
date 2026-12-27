// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"time"
)

type serviceGraph struct {
	Reasons    map[string]string `json:"reasons,omitempty"`
	Simulation string            `json:"simulation,omitempty"`
	Nodes      []string          `json:"nodes"`
	Edges      [][]string        `json:"edges"`
	Project    string            `json:"project"`
	Source     string            `json:"source"`
}

type graphSnapshot struct {
	HTTP     *httpWindow             `json:"http,omitempty"`
	Runtime  map[string]runtimeStats `json:"runtime,omitempty"`
	Samples  map[string][][2]float64 `json:"samples,omitempty"`
	Health   map[string]string       `json:"health"`
	Evidence map[string][]string     `json:"evidence"`
	Impact   map[string][]string     `json:"impact"`
	Checked  time.Time               `json:"checked"`
	Source   string                  `json:"source"`
	Warning  string                  `json:"warning,omitempty"`
}

var serviceID = regexp.MustCompile(`^(@[\w.-]{1,80}/)?[a-zA-Z0-9][\w.-]{0,99}$`)

func (g serviceGraph) validate() error {
	if len(g.Nodes) == 0 || len(g.Nodes) > 100 || len(g.Edges) > 300 || (g.Source != "" && g.Source != "kubernetes" && g.Source != "docker" && g.Source != "prometheus") || (g.Project != "" && !serviceID.MatchString(g.Project)) {
		return errors.New("invalid graph or Compose project")
	}
	seen := map[string]bool{}
	for _, n := range g.Nodes {
		if !serviceID.MatchString(n) || seen[n] {
			return errors.New("invalid or duplicate service")
		}
		seen[n] = true
	}
	if g.Simulation != "" && !seen[g.Simulation] {
		return errors.New("unknown simulation target")
	}
	for _, e := range g.Edges {
		if len(e) != 2 || !seen[e[0]] || !seen[e[1]] {
			return errors.New("unknown dependency endpoint")
		}
	}
	return nil
}

// walk returns the transitive dependencies, or potential callers in reverse.
func (g serviceGraph) walk(start string, reverse bool) []string {
	nodes, _ := g.traverse(start, reverse)
	return nodes
}

func (g serviceGraph) traverse(start string, reverse bool) ([]string, map[string]string) {
	parent := map[string]string{start: ""}

	queue := []string{start}
	for i := 0; i < len(queue); i++ {
		for _, edge := range g.Edges {
			a, b := edge[0], edge[1]
			if reverse {
				a, b = b, a
			}
			if _, seen := parent[b]; a == queue[i] && !seen {
				parent[b] = a
				queue = append(queue, b)
			}
		}
	}
	return queue[1:], parent
}

func (g serviceGraph) snapshot(ctx context.Context) graphSnapshot {
	return g.snapshotWithProm(ctx, prometheusBase())
}

func (g serviceGraph) snapshotWithProm(ctx context.Context, promURL string) graphSnapshot {
	s := graphSnapshot{Health: map[string]string{}, Impact: map[string][]string{}, Evidence: map[string][]string{}, Source: g.Source}
	for _, n := range g.Nodes {
		s.Health[n] = "unknown"
	}
	if s.Source == "" {
		s.Source = "prometheus"
		if promURL == "" {
			s.Source = "docker"
		}
	}
	timeout := 7 * time.Second
	if s.Source == "kubernetes" {
		timeout = 15 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	if g.Simulation != "" {
		s.Source = "Simulation"
		for _, n := range g.Nodes {
			s.Health[n] = "up"
		}
		s.Health[g.Simulation] = "down"
		s.Warning = "Simulated exercise only. No live observations."
	} else if s.Source == "kubernetes" {
		c, err := liveCluster(ctx)
		if err != nil {
			s.Warning = err.Error()
		} else {
			s.Runtime = map[string]runtimeStats{}
			if _, ok := s.Health["frontend"]; ok {
				s.HTTP = c.Snapshot.HTTP
			}
			for _, n := range g.Nodes {
				if state, ok := c.Snapshot.Health[n]; ok {
					s.Health[n] = state
					s.Evidence[n] = c.Snapshot.Evidence[n]
					s.Runtime[n] = c.Snapshot.Runtime[n]
				}
			}
		}
	} else if s.Source == "prometheus" {
		s.readPrometheusFrom(ctx, promURL)
	} else {
		s.readDocker(ctx, g.Project)
	}
	s.calculateImpact(g)
	s.Checked = time.Now().UTC()
	return s
}

func (s *graphSnapshot) calculateImpact(g serviceGraph) {
	// Do not propagate potential impact through workloads with no desired replicas.
	active := serviceGraph{}
	for _, edge := range g.Edges {
		if s.Health[edge[0]] != "scaled" {
			active.Edges = append(active.Edges, edge)
		}
	}
	for name, status := range s.Health {
		if status == "down" || status == "degraded" {
			s.Impact[name] = active.walk(name, true)
		}
	}
}

func (h *Handler) handleGraph(w http.ResponseWriter, r *http.Request) {
	var g serviceGraph
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128<<10)).Decode(&g); err != nil {
		writeError(w, 400, errors.New("invalid graph"))
		return
	}
	if err := g.validate(); err != nil {
		writeError(w, 400, err)
		return
	}
	writeJSON(w, 200, g.snapshotWithProm(r.Context(), h.svc.PrometheusURL()))
}

func (s *graphSnapshot) observe(name, state, detail string) {
	old, ok := s.Health[name]
	if !ok {
		return
	}
	if old == "unknown" {
		s.Health[name] = state
	} else if old != state {
		s.Health[name] = "degraded"
	}
	if len(s.Evidence[name]) < 8 {
		s.Evidence[name] = append(s.Evidence[name], detail)
	}
}
