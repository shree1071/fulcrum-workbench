// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

func prometheusBase() string {
	if u := strings.TrimRight(strings.TrimSpace(os.Getenv("PROMETHEUS_URL")), "/"); u != "" {
		return u
	}
	return strings.TrimRight(strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_PROMETHEUS_URL")), "/")
}

func (s *graphSnapshot) readPrometheus(ctx context.Context) {
	s.readPrometheusFrom(ctx, prometheusBase())
}

func (s *graphSnapshot) readPrometheusFrom(ctx context.Context, base string) {
	base = strings.TrimRight(strings.TrimSpace(base), "/")
	if base == "" {
		s.Warning = "Set PROMETHEUS_URL or FULCRUM_GRAPH_PROMETHEUS_URL on the workbench server to connect Prometheus."
		return
	}
	s.Warning = "Prometheus query unavailable. Check the server connection."
	// Range vectors retain the actual scrape timestamps, including for down targets.
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/api/v1/query?query="+url.QueryEscape("up[2m]"), nil)
	if err != nil {
		return
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return
	}
	var result struct {
		Status string
		Data   struct {
			Result []struct {
				Metric map[string]string
				Values [][]json.RawMessage
			}
		}
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(&result) != nil || result.Status != "success" {
		return
	}
	s.Warning = ""
	s.Samples = make(map[string][][2]float64)
	for _, series := range result.Data.Result {
		if len(series.Values) == 0 {
			continue
		}
		pair := series.Values[len(series.Values)-1]
		var ts float64
		var value string
		if len(pair) != 2 || json.Unmarshal(pair[0], &ts) != nil || json.Unmarshal(pair[1], &value) != nil || (value != "1" && value != "0") {
			continue
		}
		sample := time.Unix(int64(ts), 0).UTC()
		if age := time.Since(sample); age > 2*time.Minute || age < -time.Second*10 {
			continue
		}
		state := "up"
		if value == "0" {
			state = "down"
		}
		for _, label := range []string{"service", "service_name", "job"} {
			if name := series.Metric[label]; name != "" {
				if _, matched := s.Health[name]; matched {
					// A single line would misrepresent distinct replicas.
					if len(s.Evidence[name]) == 0 {
						s.Samples[name] = scrapeSamples(series.Values)
					} else {
						delete(s.Samples, name)
					}
				}
				s.observe(name, state, "up="+value+" via "+label+" at "+sample.Format(time.RFC3339))
				break
			}
		}
	}
}

func scrapeSamples(values [][]json.RawMessage) [][2]float64 {
	var points [][2]float64
	for _, pair := range values[max(0, len(values)-30):] {
		var ts float64
		var v string
		if len(pair) != 2 || json.Unmarshal(pair[0], &ts) != nil || json.Unmarshal(pair[1], &v) != nil || (v != "0" && v != "1") {
			continue
		}
		if age := time.Since(time.Unix(int64(ts), 0)); age > 2*time.Minute || age < -10*time.Second {
			continue
		}
		points = append(points, [2]float64{ts, float64(v[0] - '0')})
	}
	return points
}

func (s *graphSnapshot) readDocker(ctx context.Context, project string) {
	out, err := runQuickCmd(ctx, 3*time.Second, "docker", "ps", "-a", "--format", `{{.Names}}|{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.compose.service"}}|{{.State}}|{{.Status}}`)
	if err != nil {
		s.Warning = "Docker unavailable. Start the Docker engine on the workbench host."
		return
	}
	for _, line := range strings.Split(out, "\n") {
		fields := strings.Split(strings.TrimSpace(line), "|")
		if len(fields) != 5 || project != "" && fields[1] != project {
			continue
		}
		name := fields[2]
		if name == "" {
			name = fields[0]
		}
		state := "down"
		switch fields[3] {
		case "running":
			state = "up"
			if strings.Contains(fields[4], "(unhealthy)") {
				state = "down"
			} else if strings.Contains(fields[4], "starting") {
				state = "degraded"
			}
		case "created", "restarting":
			state = "degraded"
		}
		s.observe(name, state, fields[4])
	}
}
