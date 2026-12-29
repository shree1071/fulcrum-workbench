// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"fmt"
	"strings"

	"github.com/shree1071/fulcrum/internal/redact"
)

// incidentBrief composes a reproducible report from the selected record only.
func incidentBrief(rec *IncidentRecord, question string) (string, []ToolEvent) {
	var b strings.Builder
	fmt.Fprintf(&b, "## %s\n\n%s/%s · %s · %s\n\n", rec.Title, rec.Namespace, rec.Workload, rec.Status, rec.Mode)
	if rec.APIError != "" {
		fmt.Fprintf(&b, "Investigation error: %s\n\n", rec.APIError)
	}
	for _, h := range rec.RootCauses {
		if demoID(rec.ScenarioID) {
			fmt.Fprintf(&b, "### Hypothesis\n%s\n\n", h.Summary)
		} else {
			fmt.Fprintf(&b, "### Hypothesis (%.0f%% confidence)\n%s\n\n", 100*h.Confidence, h.Summary)
		}
		if h.SuggestedAction != "" {
			fmt.Fprintf(&b, "**Next check** %s\n\n", h.SuggestedAction)
		}
	}
	if len(rec.DataGaps) > 0 {
		fmt.Fprintf(&b, "**Missing evidence** %s\n\n", strings.Join(rec.DataGaps, ", "))
	}
	b.WriteString("### Recorded evidence\n")
	query := strings.ToLower(question)
	for i := range rec.Steps {
		ev := &rec.Steps[i]
		ev.Step = i + 1
		ev.EvidenceID = fmt.Sprintf("EV-%03d", ev.Step)
		ev.Output = redact.Secrets(ev.Output)
		fmt.Fprintf(&b, "- [%s] %s", ev.EvidenceID, ev.Tool)
		if ev.Error != "" {
			fmt.Fprintf(&b, " unavailable (%s)", ev.Error)
		} else if strings.Contains(query, strings.TrimPrefix(ev.Tool, "query_")) {
			fmt.Fprintf(&b, " — %s", trimRunes(ev.Output, 400))
		}
		b.WriteString("\n")
	}
	if len(rec.Steps) == 0 {
		b.WriteString("No tool outputs recorded yet.\n")
	}
	return redact.Secrets(b.String()), rec.Steps
}
