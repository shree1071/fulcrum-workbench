// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	_ "embed"
	"fmt"
	"go/parser"
	"go/token"
	"strings"
)

const cartTestPath = "src/frontend/cart_fallback_test.go"

//go:embed templates/cart_fallback_test.go.tmpl
var cartFallbackTest []byte

//go:embed templates/cart_pr.md
var cartPRTemplate string

func cartHomepage(original []byte) ([]byte, error) {
	prefix, tail, ok := strings.Cut(string(original), "func (fe *frontendServer) homeHandler(")
	home, suffix, end := strings.Cut(tail, "func (plat *platformDetails)")
	const lookup = `cart, err := fe.getCart(r.Context(), sessionID(r))
	if err != nil {
		renderHTTPError(log, r, w, errors.Wrap(err, "could not retrieve cart"), http.StatusInternalServerError)
		return
	}`
	const fallback = `cart, err := fe.getCart(r.Context(), sessionID(r))
	message := frontendMessage
	if err != nil {
		log.WithError(err).Warn("Cart lookup failed, hiding the item count")
		cart = nil
		message = "Cart temporarily unavailable. You can still browse products."
	}`
	const count = `"cart_size":     cartSize(cart),`
	if !ok || !end || strings.Count(home, lookup) != 1 || strings.Count(home, count) != 1 || strings.Contains(home, `"frontendMessage":`) {
		return nil, fmt.Errorf("homepage cart lookup changed or already patched, review %s", homepagePath)
	}
	home = strings.Replace(home, lookup, fallback, 1)
	home = strings.Replace(home, count, count+"\n\t\t\"frontendMessage\": message,", 1)
	out := []byte(prefix + "func (fe *frontendServer) homeHandler(" + home + "func (plat *platformDetails)" + suffix)
	if _, err := parser.ParseFile(token.NewFileSet(), homepagePath, out, 0); err != nil {
		return nil, fmt.Errorf("invalid cart patch: %w", err)
	}
	return out, nil
}

func canSendCartPR(r *IncidentRecord) bool {
	if r.ScenarioID != cartDemoID || r.Namespace != cartNS || r.Workload != "cartservice" || r.AlertName != cartAlert || len(r.Steps) != 5 || r.Steps[4].Tool != "prometheus_query_range" {
		return false
	}
	return reviewedDemo(r, cartRef, []string{"podchaos", "deployments", "storefront", "frontend_logs"})
}
