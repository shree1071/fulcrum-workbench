// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/shree1071/fulcrum/internal/redact"
)

// writeReport freezes the answer and its evidence together. Reopening or
// downloading a report must never run a second query against newer data.
func (res *ChatAgentResult) writeReport(workload string) {
	if res.Status != "completed" || res.Answer == "" {
		return
	}
	var b strings.Builder
	fmt.Fprintf(&b, "# Investigation report · %s\n\n%s · %s\n\n", nonEmpty(workload, "Lory"), res.StartedAt, res.Model)
	fmt.Fprintf(&b, "## Findings\n\n%s\n\n", res.Answer)
	if len(res.Steps) > 0 {
		b.WriteString("## Evidence appendix\n\n")
	}
	for _, step := range res.Steps {
		fmt.Fprintf(&b, "### [%s] %s\n\n", step.EvidenceID, strings.ReplaceAll(step.Tool, "_", " "))
		if !step.Timestamp.IsZero() {
			fmt.Fprintf(&b, "%s\n\n", step.Timestamp.UTC().Format(time.RFC3339))
		}
		if step.Error != "" {
			fmt.Fprintf(&b, "Unavailable · %s\n\n", step.Error)
			continue
		}
		if step.Tool == "prometheus_query_range" {
			var snap MetricSnapshot
			if json.Unmarshal([]byte(step.Output), &snap) == nil && snap.Kind == "metric_snapshot" {
				fmt.Fprintf(&b, "**%s**\n\n", snap.Title)
				if snap.Description != "" {
					fmt.Fprintf(&b, "%s\n\n", snap.Description)
				}
				fmt.Fprintf(&b, "- Query: `%s`\n", snap.Query)
				fmt.Fprintf(&b, "- Time range: `%s` → `%s` (step %ds)\n",
					time.Unix(snap.Start, 0).UTC().Format("2006-01-02 15:04:05 UTC"),
					time.Unix(snap.End, 0).UTC().Format("2006-01-02 15:04:05 UTC"),
					snap.StepSeconds,
				)
				if snap.Summary != "" {
					fmt.Fprintf(&b, "- Summary: %s\n", snap.Summary)
				}
				if snap.GrafanaURL != "" {
					fmt.Fprintf(&b, "- [Open in Grafana Explore](%s)\n", snap.GrafanaURL)
				}
				b.WriteString("\n")
				continue
			}
		}
		if step.Tool == "traverse_service_graph" {
			var trace struct {
				Source   string
				Health   map[string]string
				Edges    [][]string
				Evidence map[string][]string
			}
			if json.Unmarshal([]byte(step.Output), &trace) == nil {
				fmt.Fprintf(&b, "%s observations\n\n", trace.Source)
				for _, e := range trace.Edges {
					if len(e) == 2 {
						fmt.Fprintf(&b, "- %s (%s) → %s (%s)\n", e[0], trace.Health[e[0]], e[1], trace.Health[e[1]])
					}
				}
				for name, values := range trace.Evidence {
					for _, v := range values {
						fmt.Fprintf(&b, "- %s · %s\n", name, v)
					}
				}
				b.WriteString("\n")
				continue
			}
		}
		output := strings.ReplaceAll(trimRunes(step.Output, 1200), "```", "'''")
		fmt.Fprintf(&b, "```text\n%s\n```\n\n", output)
	}
	res.ReportMD = redact.Secrets(b.String())
}
