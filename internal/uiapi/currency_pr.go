// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	_ "embed"
	"fmt"
	"go/parser"
	"go/token"
	"strings"
	"time"

	"github.com/shree1071/fulcrum/internal/providers"
)

//go:embed templates/currency_fallback_test.go.tmpl
var currencyFallbackTest []byte

const currencyTestPath = "src/frontend/currency_fallback_test.go"
const homepagePath = "src/frontend/handlers.go"

// Patch only the known homepage implementation. A changed or already patched
// handler needs human review before generating another fix.
func currencyHomepage(original []byte) ([]byte, error) {
	prefix, tail, ok := strings.Cut(string(original), "func (fe *frontendServer) homeHandler(")
	home, suffix, end := strings.Cut(tail, "func (plat *platformDetails)")
	if !ok || !end {
		return nil, fmt.Errorf("unrecognized Boutique home handler")
	}
	const lookup = `currencies, err := fe.getCurrencies(r.Context())
	if err != nil {
		renderHTTPError(log, r, w, errors.Wrap(err, "could not retrieve currencies"), http.StatusInternalServerError)
		return
	}`
	const fallback = `currencies, err := fe.getCurrencies(r.Context())
	currencyUnavailable := err != nil
	if currencyUnavailable {
		log.WithError(err).Warn("Currency lookup failed, displaying catalogue prices in USD")
		currencies = []string{"USD"}
	}`
	const convert = `price, err := fe.convertCurrency(r.Context(), p.GetPriceUsd(), currentCurrency(r))`
	for _, edit := range [][2]string{
		{lookup, fallback},
		{convert, `if currencyUnavailable {
			ps[i] = productView{p, p.GetPriceUsd()}
			continue
		}
		` + convert},
		{`"show_currency": true,`, `"show_currency": !currencyUnavailable,`},
	} {
		if strings.Count(home, edit[0]) != 1 {
			return nil, fmt.Errorf("home handler changed or already patched, review %s", homepagePath)
		}
		home = strings.Replace(home, edit[0], edit[1], 1)
	}
	out := []byte(prefix + "func (fe *frontendServer) homeHandler(" + home + "func (plat *platformDetails)" + suffix)
	if _, err := parser.ParseFile(token.NewFileSet(), homepagePath, out, 0); err != nil {
		return nil, fmt.Errorf("invalid homepage patch: %w", err)
	}
	return out, nil
}

//go:embed templates/currency_pr.md
var currencyPRTemplate string

// canSendCurrencyPR already matched these three observations to the diagnosis.
func currencyPRBody(r *IncidentRecord, sha string) string {
	return demoPRBody(r, sha, currencyPRTemplate, currencyTestPath, []string{"Chaos Mesh", "Deployment readiness", "Homepage probe"})
}

func cartPRBody(r *IncidentRecord, sha string) string {
	return demoPRBody(r, sha, cartPRTemplate, cartTestPath, []string{"Chaos Mesh", "Deployment readiness", "Homepage probe", "Frontend log"})
}

func demoPRBody(r *IncidentRecord, sha, template, testPath string, sources []string) string {
	var rows strings.Builder
	for i, source := range sources {
		step := r.Steps[i]
		observed := "Unavailable"
		if !step.Timestamp.IsZero() {
			observed = step.Timestamp.UTC().Format(time.RFC3339Nano)
		}
		fmt.Fprintf(&rows, "| %s | %s | `%s` |\n", observed, source, step.Output)
	}
	return strings.NewReplacer(
		"{{incident}}", r.ID,
		"{{alert}}", r.AlertName,
		"{{started}}", r.StartedAt,
		"{{observations}}", strings.TrimSuffix(rows.String(), "\n"),
		"{{handler}}", homepagePath,
		"{{test}}", testPath, "{{query}}", cartQuery, "{{metric}}", cartMetricSummary(r),
		"{{sha}}", sha,
	).Replace(template)
}

func canSendCurrencyPR(r *IncidentRecord) bool {
	return r.ScenarioID == currencyDemoID && len(r.Steps) == 3 && reviewedDemo(r, currencyRef, []string{"podchaos", "deployments", "storefront"})
}

func reviewedDemo(r *IncidentRecord, ref string, tools []string) bool {
	if r.Status != "completed" || len(r.RootCauses) != 1 || len(r.Steps) < len(tools) {
		return false
	}
	h := r.RootCauses[0]
	if h.ChangeRef != ref || len(h.Evidence) != len(tools) || r.DiagnosisReview.Status == DiagnosisCorrected || r.DiagnosisReview.Status == DiagnosisRejected {
		return false
	}
	for i, name := range tools {
		if r.Steps[i].Tool != name || r.Steps[i].Output != h.Evidence[i] {
			return false
		}
	}
	return r.Verdict == string(providers.VerdictActionRequired) || r.Verdict == "resolved" || r.DiagnosisReview.Status == DiagnosisConfirmed
}
