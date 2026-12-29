# Cart outage demo

Open the [cart storefront](http://127.0.0.1:8084/), the [original storefront](http://127.0.0.1:8081/) and [Fulcrum Incidents](http://127.0.0.1:8080/?workspace=investigations) in the operator account. Use a second terminal for recovery.

On this Linux workstation, `demo-cart` runs `hack/cart_demo.py`. From a fresh checkout with the existing kind lab, Linux user systemd, Python 3 and kubectl, run `python3 hack/cart_demo.py setup` first. Substitute `python3 hack/cart_demo.py` for `demo-cart` below if the shortcut is absent. Setup reuses the installed Boutique images, deploys a separate frontend, cart, Redis, checkout and currency service, and starts a loopback port forward. Catalogue, advertising and other supporting services are shared. The fault targets only cartservice in `boutique-cart-demo`.

## Live run

```bash
demo-cart status
demo-cart attack
```

The default attack opens a real review PR in `shree1071/online-boutique-chaos` after a positive diagnosis. For manual PR submission, use `demo-cart attack --no-pr` instead and select **Send PR** when ready. Both modes submit the observed outage to the configured live Workbench, including its normal notification delivery. Neither command merges or deploys the change.

1. Show the error on port 8084 and a working catalogue on 8081. The script checks the error text, waits up to 18 seconds for a new Prometheus sample, then prints the incident link.
2. Open the incident. Compare the cart availability series with the frontend and currency series. The frontend can still answer HTTP while its cart lookup fails. The measured pod event, error, frontend log and chart are recorded with the incident. Prometheus scrapes can lag Kubernetes.
3. Open the PR. It proposes keeping products visible, suppressing the cart count and displaying a warning on the homepage. Cart writes and checkout still need a healthy cart. If the cause is inconclusive, review the observations before taking any action.
4. Remove the fault even if PR submission failed.

```bash
demo-cart recover
demo-cart status
```

The experiment expires after five minutes. Recovery removes only the named cart fault. It waits for two successful catalogue responses and checks the cart rollout. A healthy deployment can precede the frontend reconnecting. Allow about a minute. Refresh the same browser page before announcing recovery.

## Independent evidence

```bash
kubectl --context kind-fulcrum-test -n boutique-cart-demo describe podchaos fulcrum-cart-pod-failure
kubectl --context kind-fulcrum-test -n boutique-cart-demo get deploy frontend cartservice currencyservice
kubectl --context kind-fulcrum-test -n boutique-cart-demo logs deployment/frontend --since=2m --timestamps | grep 'could not retrieve cart' | tail -1
```

Use the following query in Prometheus or Grafana Explore.

```promql
kube_deployment_status_replicas_available{namespace="boutique-cart-demo",deployment=~"frontend|cartservice|currencyservice"}
```

The currency exercise keeps its original namespace, port forwards and `demo-real-attack` commands. Run only one exercise at a time when using the original storefront as the healthy comparison.

## Pull request templates

The cart review workflow renders its PR body and regression test from:

- `internal/uiapi/templates/cart_pr.md`
- `internal/uiapi/templates/cart_fallback_test.go.tmpl`

## Incident verification labels

In the UI, `demoCheck()` (`ui/src/storefrontDemo.ts`) replaces generic model confidence percentages for demo incidents with explicit evidence states: `Checking evidence`, `Gemini agreed`, `Needs review`, `Unconfirmed`, `Operator confirmed`, `Corrected`, or `Rejected`.

## Script unit tests

Verify the fault target, routes, and evidence checks with:

```bash
python3 -m unittest hack/test_cart_demo.py
```

Covers `test_fault_targets_only_cart_lab`, `test_routes`, and `test_evidence`.
