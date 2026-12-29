// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"slices"
	"strings"
	"time"

	"github.com/shree1071/fulcrum/internal/model/gemini"
	"github.com/shree1071/fulcrum/internal/providers"
)

const (
	currencyDemoID = "boutique-currency-demo"
	currencyFault  = "online-boutique-currency-pod-failure"
	currencyRef    = "podchaos/" + currencyFault
	labContext     = "kind-fulcrum-test"
)

func currencyDemoTrigger(r TriggerRequest) bool {
	return demoProbe(r) && r.Namespace == "boutique" && r.Workload == "currencyservice" && r.AlertName == "BoutiqueStorefrontHTTP500"
}

func demoProbe(r TriggerRequest) bool {
	return os.Getenv("FULCRUM_GRAPH_KUBE_CONTEXT") == labContext && os.Getenv("FULCRUM_GRAPH_NAMESPACE") == "boutique" &&

		slices.Contains(r.ExtraAlerts, "source=storefront-probe") &&
		slices.ContainsFunc(r.ExtraAlerts, func(a string) bool {
			v, ok := strings.CutPrefix(a, "demo_run=")
			return ok && strings.TrimSpace(v) != ""
		})
}

func labRead(ctx context.Context, namespace string, args ...string) []byte {
	args = append([]string{"--context", labContext, "-n", namespace, "get"}, args...)
	data, err := exec.CommandContext(ctx, "kubectl", append(args, "-o", "json")...).Output()
	if err != nil {
		return nil
	}
	return data
}

func currencyInjection(raw []byte) (string, bool) {
	return demoInjection(raw, "boutique", "currencyservice", currencyRef)
}

func demoInjection(raw []byte, ns, workload, ref string) (string, bool) {
	var obj struct {
		Metadata struct{ DeletionTimestamp string }
		Spec     struct {
			Action, Mode string
			Selector     struct {
				LabelSelectors map[string]string
				Namespaces     []string
			}
		}
		Status struct {
			Conditions []struct{ Type, Status string }
			Experiment struct {
				DesiredPhase     string
				ContainerRecords []struct {
					ID, Phase string
					Events    []struct {
						Operation, Type string
						Timestamp       time.Time
					}
				}
			}
		}
	}
	if json.Unmarshal(raw, &obj) != nil {
		return ref + " unavailable", false
	}
	spec, exp := obj.Spec, obj.Status.Experiment
	if obj.Metadata.DeletionTimestamp != "" || spec.Action != "pod-failure" || spec.Mode != "all" || spec.Selector.LabelSelectors["app"] != workload || !slices.Equal(spec.Selector.Namespaces, []string{ns}) || exp.DesiredPhase != "Run" {
		return ref + " not active or target mismatch", false
	}
	injected := false
	for _, c := range obj.Status.Conditions {
		if c.Type == "AllInjected" {
			injected = c.Status == "True"
		}
	}
	if injected {
		for _, r := range exp.ContainerRecords {
			if r.Phase != "Injected" || !strings.HasPrefix(r.ID, ns+"/"+workload+"-") {
				continue
			}
			for _, e := range r.Events {
				if e.Operation == "Apply" && e.Type == "Succeeded" && !e.Timestamp.IsZero() {
					return fmt.Sprintf("%s pod-failure AllInjected=True %s Apply succeeded %s", ref, r.ID, e.Timestamp.UTC().Format(time.RFC3339)), true
				}
			}
		}
	}
	return ref + " injection unconfirmed", false
}

func demoReadiness(raw []byte, workload string) string {
	var list struct {
		Items []struct {
			Metadata struct{ Name string }
			Spec     struct{ Replicas int }
			Status   struct{ ReadyReplicas int }
		}
	}
	if json.Unmarshal(raw, &list) != nil {
		return "deployment readiness unavailable"
	}
	var parts []string
	for _, d := range list.Items {
		if d.Metadata.Name == "frontend" || d.Metadata.Name == workload {
			parts = append(parts, fmt.Sprintf("%s ready %d/%d", d.Metadata.Name, d.Status.ReadyReplicas, d.Spec.Replicas))
		}
	}
	return nonEmpty(strings.Join(parts, ", "), "deployment readiness unavailable")
}

func currencyHTTP(ctx context.Context, url string) (string, bool) {
	return demoHTTP(ctx, url, "could not retrieve currencies")
}

func demoHTTP(ctx context.Context, url, reason string) (string, bool) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "invalid storefront URL", false
	}
	client := http.Client{Timeout: 4 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return "storefront HTTP probe unavailable", false
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	status := fmt.Sprintf("GET / HTTP %d", resp.StatusCode)
	if err == nil && resp.StatusCode == 500 && strings.Contains(string(body), reason) {
		return status + " " + reason, true
	}
	return status, false
}

type demoRecorder func(int, providers.ToolCall, string, int, time.Duration)

func (s *Service) investigateDemo(ctx context.Context, id string, record demoRecorder) providers.Investigation {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	if id == cartDemoID {
		return s.investigateCart(ctx, record)
	}
	start := time.Now()
	injection, active := currencyInjection(labRead(ctx, "boutique", currencyRef))
	record(0, providers.ToolCall{Name: "podchaos", Args: `{"namespace":"boutique","name":"online-boutique-currency-pod-failure"}`}, injection, 0, time.Since(start))
	start = time.Now()
	readiness := demoReadiness(labRead(ctx, "boutique", "deployment", "frontend", "currencyservice"), "currencyservice")
	record(1, providers.ToolCall{Name: "deployments", Args: `{"namespace":"boutique"}`}, readiness, 0, time.Since(start))
	start = time.Now()
	status, failed := currencyHTTP(ctx, "http://127.0.0.1:8081/")
	record(2, providers.ToolCall{Name: "storefront", Args: `{"url":"http://127.0.0.1:8081/"}`}, status, 0, time.Since(start))
	if !active || !failed {
		return providers.Investigation{Title: "Storefront alert awaiting corroboration", Verdict: providers.VerdictInconclusive, DataGaps: []string{"Need both active currency injection and HTTP 500 with a currency lookup error. " + injection + ". " + status}}
	}
	return currencyDecision(ctx, s.demoClient(), []string{injection, readiness, status})
}

func (s *Service) demoClient() *gemini.Client {
	effort := ""
	if strings.HasPrefix(s.geminiModel, "gemini-3") && strings.Contains(s.geminiModel, "flash") {
		effort = "minimal"
	}
	client := gemini.New("", s.geminiModel, s.geminiAPIKey(), 32, effort)
	client.SingleAttempt = true
	return client
}

func currencyDecision(ctx context.Context, m providers.ModelProvider, evidence []string) providers.Investigation {
	return demoDecision(ctx, m, evidence, currencyDemoID)
}

func demoDecision(ctx context.Context, m providers.ModelProvider, evidence []string, id string) providers.Investigation {
	dep := "currency"
	if id == cartDemoID {
		dep = "cart"
	}
	inv := providers.Investigation{Title: "Storefront " + dep + " lookup failed", Verdict: providers.VerdictInconclusive}
	prompt := "Does this injected " + dep + "service failure explain the homepage error? Reply only YES or NO.\n" + strings.Join(evidence, "\n")
	if id == cartDemoID && len(evidence) == 4 {
		// The experiment and log were already checked locally. Keep identifiers
		// and timestamps in the evidence trail, outside the model request.
		prompt = "Cartservice pod failure injected. " + evidence[1] + ". " + evidence[2] + ". Frontend log: GetCart Unavailable. Does the fault explain the 500? YES or NO only."
	}
	resp, err := m.Complete(ctx, providers.CompletionRequest{Messages: []providers.Message{{Role: "user", Content: prompt}}})
	inv.Usage = providers.UsageTotals{ModelCalls: 1, InputTokens: resp.Usage.InputTokens, OutputTokens: resp.Usage.OutputTokens, CachedInputTokens: resp.Usage.CachedInputTokens}
	hypothesis := []providers.Hypothesis{{
		Summary:   "The active " + dep + "service PodChaos experiment likely caused the homepage " + dep + " lookup to fail.",
		ChangeRef: currencyRef, Evidence: evidence, Reversible: true,
		SuggestedAction: "Run demo-real-attack recover, check ready replicas and verify the catalogue on 8081 and 8082 twice. Review a USD fallback separately.",
	}}
	if id == cartDemoID {
		hypothesis[0].ChangeRef = cartRef
		hypothesis[0].SuggestedAction = "Run demo-cart recover. Verify the catalogue on 8084 and the restored cart count. Review the homepage fallback separately."
	}
	switch {
	case err != nil:
		gap := "Gemini unavailable. Review the recorded observations."
		if strings.Contains(err.Error(), "429") {
			gap = "Gemini rate limited (429). Review the evidence and confirm the local hypothesis before sending a PR."
			hypothesis[0].Summary = "Local hypothesis only. " + hypothesis[0].Summary
			inv.RootCauses = hypothesis
		}
		inv.DataGaps = []string{gap}
	case resp.Truncated || resp.Refused() || len(resp.ToolCalls) > 0 || strings.TrimSpace(resp.Text) != "YES":
		inv.DataGaps = []string{"Gemini did not confirm the " + dep + " experiment as the cause."}
	default:
		inv.Verdict = providers.VerdictActionRequired
		inv.RootCauses = hypothesis
	}
	return inv
}

func matchesCurrencyAlert(r *IncidentRecord, ns, workload, alert string, now time.Time) bool {
	if r.ScenarioID != currencyDemoID || r.Namespace != ns || len(r.Steps) == 0 || r.Steps[0].Tool != "podchaos" {
		return false
	}
	ev := r.Steps[0]
	if age := now.Sub(ev.Timestamp); age < 0 || age > 5*time.Minute || !strings.Contains(ev.Output, "AllInjected=True") {
		return false
	}
	switch alert {
	case "BoutiqueDeploymentUnavailable":
		return workload == "currencyservice"
	case "BoutiquePodRestarts", "BoutiquePodNotReady":
		return strings.HasPrefix(workload, "currencyservice-") && strings.Contains(ev.Output, "boutique/"+workload+" ")
	}
	return false
}

func (s *Service) demoChat(ctx context.Context, r *IncidentRecord, res *ChatAgentResult) (bool, error) {
	research := "Research " + r.AlertName + " on " + r.Workload + ". Explain what is wrong, cite live evidence and capture Prometheus/Grafana metric graphs."
	if res.Question == research {
		res.Model = "Recorded incident evidence"
		res.Answer, res.Steps = incidentBrief(r, "podchaos deployments storefront frontend_logs")
		if r.ScenarioID == cartDemoID {
			res.Answer += "\n### Cart availability\n`" + cartQuery + "`\n\n" + cartMetricSummary(r)
			return true, nil
		}
		for _, ev := range s.preloadBoutiqueSnapshots(ctx, len(res.Steps), r.Workload) {
			res.Steps = append(res.Steps, ev)
			s.emit("chat_tool_step", res.ID, ev)
		}
		return true, nil
	}
	if res.Mode == "agent" {
		switch strings.ToLower(res.Question) {
		case "send pr", "send a pr", "open pr", "open a pr", "create pr", "create a pr":
			updated, err := s.SendIncidentPRToGitHub(ctx, r.ID, "fulcrum-chat")
			if err != nil {
				return true, err
			}
			res.Model = "GitHub"
			res.Answer = updated.PullRequest.Title + " " + updated.PullRequest.URL
			return true, nil
		}
	}
	return false, nil
}
