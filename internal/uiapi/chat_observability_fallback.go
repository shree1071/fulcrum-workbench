// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/shree1071/fulcrum/internal/redact"
)

func (s *Service) shouldRunOfflineObservability(question string) bool {
	if s.observabilityConfig().promURL == "" {
		return false
	}
	q := strings.ToLower(question)
	for _, kw := range []string{"boutique", "prometheus", "grafana", "alert", "metric", "snapshot", "cpu", "memory", "restart", "pod", "health", "spike", "status"} {
		if strings.Contains(q, kw) {
			return true
		}
	}
	return false
}

// runOfflineObservabilityChat executes real read-only Prometheus alert and
// range-snapshot tools when no LLM key is configured, returning a structured
// ResolveAI-style Working Theory + Supporting Evidence + Impact Assessment reply
// backed by real point-in-time charts.
func (s *Service) runOfflineObservabilityChat(ctx context.Context, req ChatAgentRequest, res *ChatAgentResult) bool {
	byName := make(map[string]chatTool)
	for _, t := range observabilityChatTools(s) {
		byName[t.Name()] = t
	}
	ns := nonEmpty(strings.TrimSpace(req.Namespace), "boutique")

	type probe struct {
		tool string
		args string
	}
	probes := []probe{
		{tool: "prometheus_alerts", args: `{}`},
		{
			tool: "prometheus_query_range",
			args: fmt.Sprintf(`{"query":"sum by (pod) (container_memory_working_set_bytes{namespace=%q,container!=\"\",container!=\"POD\"}) / 1024 / 1024","title":"Online Boutique Pod Memory (MiB)","description":"Working set memory per pod across the %s namespace.","unit":"MiB","window_minutes":30}`, ns, ns),
		},
		{
			tool: "prometheus_query_range",
			args: fmt.Sprintf(`{"query":"sum by (pod) (rate(container_cpu_usage_seconds_total{namespace=%q,container!=\"\",container!=\"POD\"}[1m]))","title":"Online Boutique Pod CPU (cores)","description":"1-minute CPU usage rate per pod across the %s namespace.","unit":"cores","window_minutes":30}`, ns, ns),
		},
		{
			tool: "prometheus_query_range",
			args: fmt.Sprintf(`{"query":"sum by (container) (kube_pod_container_status_restarts_total{namespace=%q})","title":"Online Boutique Container Restarts","description":"Cumulative container restarts reported by kube-state-metrics.","unit":"restarts","window_minutes":30}`, ns),
		},
	}

	type probeRes struct {
		output string
		err    error
		dur    time.Duration
		at     time.Time
	}
	probeResults := make([]probeRes, len(probes))
	var wg sync.WaitGroup
	for i, p := range probes {
		tool, ok := byName[p.tool]
		if !ok {
			continue
		}
		wg.Add(1)
		go func(idx int, t chatTool, args string) {
			defer wg.Done()
			start := time.Now()
			out, err := t.Call(ctx, args)
			probeResults[idx] = probeRes{output: out, err: err, dur: time.Since(start), at: time.Now().UTC()}
		}(i, tool, p.args)
	}
	wg.Wait()

	var firingNames []string
	var totalRules int
	var memSnap, cpuSnap, restartSnap *MetricSnapshot

	for i, p := range probes {
		if _, ok := byName[p.tool]; !ok {
			continue
		}
		pr := probeResults[i]
		output, err := pr.output, pr.err
		ev := ToolEvent{
			Step:       i + 1,
			EvidenceID: fmt.Sprintf("EV-%03d", i+1),
			Tool:       p.tool,
			Args:       p.args,
			Output:     redact.Secrets(output),
			DurationMs: pr.dur.Milliseconds(),
			Timestamp:  pr.at,
		}
		if err != nil {
			ev.Error = redact.Secrets(err.Error())
		}
		res.Steps = append(res.Steps, ev)
		s.emit("chat_tool_step", res.ID, ev)

		if err != nil {
			continue
		}
		switch p.tool {
		case "prometheus_alerts":
			var al struct {
				Count int `json:"count"`
				Rules []struct {
					Name  string `json:"name"`
					State string `json:"state"`
				} `json:"rules"`
			}
			if json.Unmarshal([]byte(output), &al) == nil {
				totalRules = al.Count
				for _, r := range al.Rules {
					if r.State == "firing" || r.State == "pending" {
						firingNames = append(firingNames, fmt.Sprintf("%s (%s)", r.Name, r.State))
					}
				}
			}
		case "prometheus_query_range":
			var snap MetricSnapshot
			if json.Unmarshal([]byte(output), &snap) == nil && snap.Kind == "metric_snapshot" {
				cp := snap
				switch i {
				case 1:
					memSnap = &cp
				case 2:
					cpuSnap = &cp
				case 3:
					restartSnap = &cp
				}
			}
		}
	}

	if memSnap == nil && cpuSnap == nil && restartSnap == nil && totalRules == 0 {
		return false
	}

	confidence := "High"
	headline := fmt.Sprintf("All monitored %s services are stable with no active alerts", ns)
	explanation := fmt.Sprintf("Live Prometheus telemetry captured %d alerting rules and real-time pod resource snapshots across the `%s` namespace. Configure `GEMINI_API_KEY` for deeper LLM root-cause synthesis across logs and GitOps diffs.", totalRules, ns)
	problem := fmt.Sprintf("No active alert is firing on `%s`; baseline resource usage and restart history are attached below for inspection.", ns)

	if len(firingNames) > 0 {
		confidence = "High"
		headline = fmt.Sprintf("%d Prometheus alert(s) currently active on %s", len(firingNames), ns)
		explanation = fmt.Sprintf("Prometheus reports active alerts (%s). Review the attached pod memory, CPU, and restart snapshots below to pinpoint which microservice spiked first.", strings.Join(firingNames, ", "))
		problem = fmt.Sprintf("Active alert condition on `%s`: %s.", ns, strings.Join(firingNames, ", "))
	} else if restartSnap != nil && len(restartSnap.Series) > 0 && restartSnap.Series[0].Peak > 0 {
		top := restartSnap.Series[0]
		confidence = "Medium"
		headline = fmt.Sprintf("No alerts firing, but historical restarts observed on %s", top.Name)
		explanation = fmt.Sprintf("None of the %d Prometheus alerting rules are currently firing, though `%s` carries a cumulative restart count of %s. Check the pod memory and CPU snapshots below to confirm current stability.", totalRules, top.Name, formatNum(top.Peak))
		problem = fmt.Sprintf("Historical container restarts detected on `%s` (peak %s cumulative restarts) inside `%s`.", top.Name, formatNum(top.Peak), ns)
	}

	var evidence []string
	if totalRules > 0 {
		if len(firingNames) > 0 {
			evidence = append(evidence, fmt.Sprintf("Prometheus reports %d active alert(s) out of %d rules: %s [EV-001]", len(firingNames), totalRules, strings.Join(firingNames, ", ")))
		} else {
			evidence = append(evidence, fmt.Sprintf("Checked %d Prometheus alerting rules — 0 currently firing or pending [EV-001]", totalRules))
		}
	}
	if memSnap != nil && len(memSnap.Series) > 0 {
		top := memSnap.Series[0]
		evidence = append(evidence, fmt.Sprintf("Highest memory footprint is `%s` (baseline %s MiB → peak %s MiB, latest %s MiB) [EV-002]", top.Name, formatNum(top.Baseline), formatNum(top.Peak), formatNum(top.Latest)))
	}
	if cpuSnap != nil && len(cpuSnap.Series) > 0 {
		top := cpuSnap.Series[0]
		evidence = append(evidence, fmt.Sprintf("Highest CPU rate is `%s` (baseline %s cores → peak %s cores, latest %s cores) [EV-003]", top.Name, formatNum(top.Baseline), formatNum(top.Peak), formatNum(top.Latest)))
	}
	if restartSnap != nil && len(restartSnap.Series) > 0 {
		top := restartSnap.Series[0]
		evidence = append(evidence, fmt.Sprintf("Highest cumulative restart count is `%s` with %s restarts [EV-004]", top.Name, formatNum(top.Peak)))
	}
	if len(evidence) == 0 {
		evidence = append(evidence, "Captured live Prometheus telemetry window [EV-001]")
	}

	var b strings.Builder
	fmt.Fprintf(&b, "### Working Theory\n")
	fmt.Fprintf(&b, "**Confidence:** %s\n", confidence)
	fmt.Fprintf(&b, "**%s**\n\n", headline)
	fmt.Fprintf(&b, "%s\n\n", explanation)
	fmt.Fprintf(&b, "### Supporting Evidence\n")
	for _, line := range evidence {
		fmt.Fprintf(&b, "- %s\n", line)
	}
	fmt.Fprintf(&b, "\n### Impact Assessment\n")
	fmt.Fprintf(&b, "**Problem:** %s\n\n", problem)
	fmt.Fprintf(&b, "### Suggested Next Steps\n")
	fmt.Fprintf(&b, "1. Hover any `[EV-00x]` badge above or click a chart to inspect exact timestamps and PromQL.\n")
	fmt.Fprintf(&b, "2. Open **Service Graph** to inspect upstream/downstream dependencies for `%s`.\n", ns)
	fmt.Fprintf(&b, "3. Inject a Chaos Mesh fault under **Fault Suite** and re-run this prompt to watch the spike appear live.\n")

	res.Model = "live prometheus (snapshot mode)"
	res.Answer = b.String()
	res.writeReport(ns)
	return true
}
