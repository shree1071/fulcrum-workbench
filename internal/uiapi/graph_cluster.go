// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"slices"
	"strings"
	"time"
)

type runtimeStats struct {
	Ready    int `json:"ready"`
	Desired  int `json:"desired"`
	Restarts int `json:"restarts"`
}

type clusterView struct {
	Graph    serviceGraph  `json:"graph"`
	Snapshot graphSnapshot `json:"snapshot"`
	Label    string        `json:"label"`
}

type clusterObject struct {
	Kind     string
	Metadata struct {
		Name   string
		Labels map[string]string
	}
	Spec struct {
		Replicas int
		Template struct {
			Spec struct {
				Containers []struct {
					Env []struct{ Name, Value string }
				}
			}
		}
	}
	Status struct {
		ReadyReplicas     int
		ContainerStatuses []struct{ RestartCount int }
	}
}

func clusterGraph(raw []byte) (clusterView, error) {
	var list struct{ Items []clusterObject }
	if err := json.Unmarshal(raw, &list); err != nil {
		return clusterView{}, fmt.Errorf("read cluster inventory: %w", err)
	}
	g := serviceGraph{Source: "kubernetes", Edges: [][]string{}, Reasons: map[string]string{}}
	s := graphSnapshot{Source: "kubernetes", Health: map[string]string{}, Evidence: map[string][]string{}, Impact: map[string][]string{}, Runtime: map[string]runtimeStats{}, Checked: time.Now().UTC()}
	restarts := map[string]int{}
	for _, obj := range list.Items {
		if obj.Kind == "Pod" {
			name := obj.Metadata.Labels["app"]
			if name == "" {
				name = obj.Metadata.Labels["app.kubernetes.io/name"]
			}
			for _, c := range obj.Status.ContainerStatuses {
				restarts[name] += c.RestartCount
			}
		}
		if obj.Kind == "Deployment" {
			g.Nodes = append(g.Nodes, obj.Metadata.Name)
		}
	}
	slices.Sort(g.Nodes)
	for _, obj := range list.Items {
		if obj.Kind != "Deployment" {
			continue
		}
		id := obj.Metadata.Name
		ready, want := obj.Status.ReadyReplicas, obj.Spec.Replicas
		state := "up"
		switch {
		case want == 0:
			state = "scaled"
		case ready == 0:
			state = "down"
		case ready < want:
			state = "degraded"
		}
		s.Health[id] = state
		s.Runtime[id] = runtimeStats{ready, want, restarts[id]}
		s.Evidence[id] = []string{fmt.Sprintf("%d/%d replicas ready · %d restarts on current pods", ready, want, restarts[id])}
		for _, container := range obj.Spec.Template.Spec.Containers {
			for _, env := range container.Env {
				if !strings.HasSuffix(env.Name, "_ADDR") && !strings.HasSuffix(env.Name, "_HOST") && !strings.HasSuffix(env.Name, "_URL") && !strings.HasSuffix(env.Name, "_ENDPOINT") {
					continue
				}
				addr := env.Value
				if !strings.Contains(addr, "://") {
					addr = "//" + addr
				}
				endpoint, err := url.Parse(addr)
				if err != nil {
					continue
				}
				host := endpoint.Hostname()
				target := strings.Split(host, ".")[0]
				if strings.Contains(host, ".") && host != target+"."+os.Getenv("FULCRUM_GRAPH_NAMESPACE")+".svc.cluster.local" {
					continue
				}
				key := id + "/" + target
				if id == target || !slices.Contains(g.Nodes, target) || g.Reasons[key] != "" {
					continue
				}
				g.Edges = append(g.Edges, []string{id, target})
				g.Reasons[key] = env.Name
			}
		}
	}
	if err := g.validate(); err != nil {
		return clusterView{}, err
	}
	s.calculateImpact(g)
	return clusterView{Graph: g, Snapshot: s}, nil
}

// The operator pins the context and namespace. No browser-supplied kubectl arguments.
func liveCluster(ctx context.Context) (clusterView, error) {
	cluster, ns := os.Getenv("FULCRUM_GRAPH_KUBE_CONTEXT"), os.Getenv("FULCRUM_GRAPH_NAMESPACE")
	if cluster == "" || ns == "" {
		return clusterView{}, errors.New("set FULCRUM_GRAPH_KUBE_CONTEXT and FULCRUM_GRAPH_NAMESPACE to connect Kubernetes")
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	args := []string{"--context", cluster, "-n", ns, "--request-timeout=10s"}
	raw, err := exec.CommandContext(ctx, "kubectl", append(args, "get", "deployments,pods", "-o", "json")...).Output()
	if err != nil {
		return clusterView{}, errors.New("Kubernetes inventory unavailable. Check the configured context and namespace.")
	}
	c, err := clusterGraph(raw)
	if err != nil {
		return clusterView{}, errors.New("could not map deployments in this namespace")
	}
	c.Label = cluster + " / " + ns
	if c.Snapshot.Health["frontend"] == "up" {
		logs, err := exec.CommandContext(ctx, "kubectl", append(args, "logs", "deployment/frontend", "--since=2m", "--tail=2000", "--limit-bytes=1000000")...).Output()
		if err == nil {
			h := frontendHTTP(logs)
			if h.Requests+h.Probes > 0 {
				c.Snapshot.HTTP = &h
				c.Snapshot.Evidence["frontend"] = append(c.Snapshot.Evidence["frontend"], fmt.Sprintf("Recent frontend logs (up to 2m): %d application responses, %d HTTP 5xx, %d probes", h.Requests, h.Errors, h.Probes))
				if h.Requests > 0 {
					c.Snapshot.Evidence["frontend"] = append(c.Snapshot.Evidence["frontend"], fmt.Sprintf("Application p95 %.1f ms", h.P95))
				}
				if h.Errors > 0 {
					c.Snapshot.Health["frontend"] = "degraded"
					c.Snapshot.calculateImpact(c.Graph)
				}
			}
		}
	}
	return c, nil
}

func handleCluster(w http.ResponseWriter, r *http.Request) {
	c, err := liveCluster(r.Context())
	if err != nil {
		writeError(w, 503, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 200, c)
}
