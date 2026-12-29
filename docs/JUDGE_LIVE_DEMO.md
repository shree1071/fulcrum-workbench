# Showing judges how Fulcrum finds a storefront outage

**Opening line**

> A shopper opens the store and gets an error. The frontend still answers requests, so restarting it would be a guess. I’ll break one of its dependencies, then show you how we find the failing service, connect the alert to an investigation and prove the shop works again.

Use the local Kubernetes lab for the live demo. Allow several minutes for the full run. If you have one minute, start the experiment before speaking and use the [short script](#one-minute-version). Keep a second terminal ready for recovery.

## 1. Start with a working store

Open [Online Boutique](http://127.0.0.1:8081/), [Grafana alert rules](http://127.0.0.1:3001/alerting/list) and [Fulcrum Incidents](http://127.0.0.1:8080/?workspace=investigations). Use PowerShell from the repository root. The [lab setup](../README.md#kubernetes-on-docker-desktop) covers the cluster, monitoring and Workbench.

For a new machine, use the [Windows setup and Codex prompt](WINDOWS_DEMO.md). The demo wrapper removes only `online-boutique-currency-pod-failure` in the dedicated `kind-fulcrum-test` lab. The lower-level `inject.ps1 recover` clears labeled Fulcrum suite experiments across the five supported kinds.

```powershell
kubectl --context kind-fulcrum-test -n boutique get deployment frontend currencyservice
kubectl --context kind-fulcrum-test -n boutique get pods -l app=currencyservice
kubectl --context kind-fulcrum-test -n boutique get podchaos
curl.exe -sS -o NUL -w "8081 HTTP %{http_code}\n" http://127.0.0.1:8081/
curl.exe -sS -o NUL -w "8082 HTTP %{http_code}\n" http://127.0.0.1:8082/
$api = 'http://127.0.0.1:8083/api'
$before = Invoke-RestMethod "$api/webhooks/grafana/status"
$before | Select-Object received, opened, correlated, resolved
```

Show the working catalogue, ready replicas, the currency pod name and two HTTP 200 responses. Both ports forward to the **same frontend**. If neither forward is running, leave this command open in another terminal. If one is already running, forward only the missing port.

```powershell
kubectl --context kind-fulcrum-test -n boutique port-forward --address 127.0.0.1 svc/frontend 8081:80 8082:80
```

## 2. Break the dependency

```powershell
.\hack\demo-real-attack.ps1 attack
```

> The storefront asks currencyservice which currencies it can display. I’m using Chaos Mesh to make every matching currency pod unavailable for up to five minutes. The frontend can still accept the HTTP request, but it can’t finish building the page.

Show the [experiment manifest](../deploy/online-boutique-chaos/chaos-mesh/experiments/07-currency-pod-failure.yaml). Its action is `pod-failure`, its scope is `boutique` with `app=currencyservice`, and `mode: all` selects every match. The deployment’s desired replica count stays in place. Adding another matching replica during this experiment would expose it to the same fault.

Refresh the store. In our rehearsal the failure took roughly 15–20 seconds to appear. The alert can arrive later. In the second terminal run these checks while the fault is active.

```powershell
kubectl --context kind-fulcrum-test -n boutique describe podchaos online-boutique-currency-pod-failure
kubectl --context kind-fulcrum-test -n boutique get pods -l app=currencyservice
kubectl --context kind-fulcrum-test -n boutique get deployment frontend currencyservice
kubectl --context kind-fulcrum-test -n boutique logs deployment/frontend --since=3m --tail=80 | Select-String 'currenc|Unavailable|deadline'
```

| Show the judge | What that establishes |
| --- | --- |
| PodChaos conditions and events, ideally `AllInjected=True` | The controller applied the experiment. Creation alone only shows Kubernetes accepted it. |
| Currency pod `READY 0/1` or unavailable deployment replicas | A pod can still say `Running` while it has no ready container to serve requests. Compare with the baseline. |
| HTTP 500 and the page or frontend log mentioning currencies | The shopper sees the failure. A 500 alone does not identify the dependency. A connection failure points to a different problem. |
| Frontend readiness and the service graph | The frontend can remain ready while a downstream call fails. Treat graph neighbors as possible impact until you exercise those paths. |

### What the banner proves

Keep **Incidents** open on localhost. The [notification helper](../deploy/online-boutique-chaos/chaos-mesh/notice.ps1) writes the latest observation to the local UI build. The page reads it every 2.5 seconds. There is no desktop popup or extra notification output.

| Banner | What to say |
| --- | --- |
| Experiment started | “The script applied the manifest. We’re waiting for a real request to fail.” |
| Storefront returned HTTP 500 | “The script saw a failed request on port 8081. Grafana’s delivery is a separate check.” |
| View incident | “The HTTP probe opened this investigation as soon as it observed a 500. Let’s inspect it.” |
| Removing the fault | “The recovery request is in. The script is checking both storefront addresses.” |
| Storefront recovered | “Both addresses returned 200 twice. Let’s reload the store.” |

Use the built UI from this checkout with `-ui-dir ui/dist`. If the banner is missing, check [the local notice](http://127.0.0.1:8080/boutique-notice.json) and refresh the page after rebuilding. The initial file contains `{}`. The start notice expires after 90 seconds, the outage notice after five minutes and the recovery notice after 30 seconds. Expiry alone does not establish recovery.

## 3. Follow the alert into Fulcrum

> The first failed homepage request opens a Fulcrum investigation. Prometheus collects Kubernetes metrics independently. Grafana can send a second signal when its rules fire.

1. In **Incidents**, clear the search and open **BoutiqueStorefrontHTTP500**. The script submits one request to `POST /api/incidents/trigger` after port 8081 changes from 200 to 500. Show the returned ID while Lory investigates.
2. Read the two timings in the terminal. The first measures injector startup through the observed failure. The second measures the time from detection to the incident response. Neither includes the full AI investigation.
3. In **Monitors**, check for later Grafana signals. A `BoutiquePodRestarts` event uses a five-minute window. `BoutiqueDeploymentUnavailable` checks unavailable replicas. The event can be correlated or open a separate incident.
4. To demonstrate independent rule-based detection on a separate run, use `.\hack\demo-real-attack.ps1 attack -GrafanaOnly`. That mode skips the probe trigger and waits up to 90 seconds for a matching new webhook and listed ID. Use the commands below to inspect either path.

```powershell
$after = Invoke-RestMethod "$api/webhooks/grafana/status"
$after.events | Where-Object { $_.namespace -eq 'boutique' -and $_.workload -like 'currencyservice*' } |
    Select-Object -First 8 timestamp, status, alert_name, workload, action, incident_id, fingerprint |
    Format-List
$id = Read-Host 'Paste the incident ID printed by attack'
$case = (Invoke-RestMethod "$api/incidents").incidents | Where-Object { $_.id -eq $id }
$case | Select-Object id, started_at, workload, alert_name, status, verdict, mode
$case.root_causes | Select-Object summary, evidence, grounding | Format-List
```

The event timestamp can be newer than the investigation. A repeat notification can also be fresh. Confirm the pod, timing and Kubernetes events for this experiment before attributing a cause. A prior report may describe an earlier fault.

**Ask Lory**

> Which dependency explains the storefront 500s? Show the Kubernetes event, pod readiness and frontend error with timestamps. Separate what you observed from what you inferred. What should I check after recovery?

Check the raw evidence behind the answer. An untraced citation or a confidence score needs independent confirmation. If evidence is missing, say which observation is missing. The [webhook handler](../internal/uiapi/grafana_webhook.go) makes the routing decision. The model helps interpret evidence after detection.

## 4. Restore the store and prove recovery

Run recovery after the demo even if incident submission fails or the Grafana wait times out. The experiment can still be active.

```powershell
.\hack\demo-real-attack.ps1 recover
kubectl --context kind-fulcrum-test -n boutique get podchaos
kubectl --context kind-fulcrum-test -n boutique get deployment currencyservice
kubectl --context kind-fulcrum-test -n boutique get pods -l app=currencyservice
```

> I’ve requested fault removal. Once both ports return 200 twice, we can reload the catalogue and check the shopper’s experience. Kubernetes may still be cleaning up an old pod.

The wrapper checks immediately and retries after 350 ms between rounds. It requests a restart only if both addresses still return server errors after five seconds. A missing port-forward needs to be restored separately.

Show that the named experiment is gone. Refresh the same store page and confirm it renders products. A successful homepage check covers that route only. Show Grafana’s `resolved` event separately when it arrives. Restart alerts may remain active until the lookback window passes. A `completed` investigation can coexist with a broken storefront.

This is operator-initiated recovery. It demonstrates restoration of service. A permanent resilience change, GitHub review and deployment are a separate workflow. If asked about prevention, propose testing a fallback for currency lookup and measuring the result under the same failure.

## What happened in rehearsal

In the December 28, 2026 lab run, both storefront URLs returned 500. At 10:31:04 UTC, `BoutiquePodRestarts` on `currencyservice-f4c8bc766-j9fxr` opened `inc-5bec7bfbf764`. At 10:31:20 UTC, `BoutiqueDeploymentUnavailable` was correlated to `inc-87c7f6b3d720`. The deployment alert resolved at 10:33:50 UTC. Both URLs returned 200 after recovery.

The report identified PodChaos, but its automatic evidence check traced **0 of 2** cited items. Use Kubernetes events and HTTP results to corroborate the claim. These historical IDs illustrate the two routing outcomes. Use the current run’s IDs on stage.

## If something goes wrong

| Observation | Next step |
| --- | --- |
| HTTP 000 or no response before the run | Fix the port-forward and verify both URLs return 200. No HTTP response is different from a server returning 500. |
| Experiment created, store still healthy | Check `describe podchaos` for selector matches and injection errors. Confirm both forwards target the lab frontend. |
| HTTP 500, no new incident row | Check the Workbench URL and look for the printed ID in the incident API. In Grafana-only mode check the event action and follow the linked incident. Recover before retrying. |
| Only an older pod appears | Compare the name with the baseline. Allow old restart metrics to age out before repeating. Avoid mixing a manual trigger or a scale-to-zero exercise with this run. |
| Recovery stalls | Check rollout status, pod events and port-forwards. If the earlier scale exercise left zero desired replicas, restore the recorded replica count. Restarting a scaled-down deployment alone will not add replicas. |

## One-minute version

| Time | Show | Say |
| --- | --- | --- |
| 0–15 s | Failed store and currency pod | “The store normally loads. I made its currency dependency unavailable. You can see the pod lost readiness and the shopper now gets a 500.” |
| 15–30 s | Incidents | “The homepage probe opened this incident on the first 500. We can investigate now while Grafana evaluates the cluster metrics.” |
| 30–45 s | Incident and raw events | “Lory suggests a cause. I check the named experiment, affected pod and frontend error before accepting it.” |
| 45–60 s | Recovery terminal | “I’m clearing the fault. Our success criteria are ready replicas, HTTP 200 on both forwards and a working catalogue.” |

If HTTP checks are still running, say recovery is pending. Show the completed checks when they arrive. For a strict cutoff, label the [rehearsal results](#what-happened-in-rehearsal) as historical.

## Storefront demo map, dependency graph, and cart exercise

- **Recorded incident map (`StorefrontMap`):** Currency (`boutique-currency-demo`) and cart (`boutique-cart-demo`) incidents display a point-in-time `Storefront -> frontend -> dependency` card built from the incident's own recorded `podchaos`, `deployments`, `storefront`, and `frontend_logs` steps. It preserves what failed even after the lab recovers.
- **Dependency graph (`Infrastructure Knowledge Graph`):** Non-cart incidents — including `boutique-currency-demo` — also render `IncidentGraph` alongside the recorded card so operators can inspect upstream callers (`checkout`, `catalog`, `frontend`), alerts, and correlated changes. A `PR` node appears only when an actual pull request is attached; `suggested_action` text stays in the postmortem and timeline panels instead of adding a synthetic `Action` node.
- **Isolated cart outage exercise:** See [deploy/cart-demo/README.md](../deploy/cart-demo/README.md) for the separate `boutique-cart-demo` namespace on port `8084` (`demo-cart attack` / `demo-cart recover`).

[Architecture and judge Q&A](JUDGE_DEMO_GUIDE.md) · [Separate scale and Compose exercises](DEMO_COMMANDS.md) · [Back to Fulcrum](../README.md)

## Currency demo PR templates and webhook matching

- Review PRs for `boutique-currency-demo` use `internal/uiapi/templates/currency_pr.md` and `internal/uiapi/templates/currency_fallback_test.go.tmpl`.
- `internal/uiapi/grafana_webhook.go` routes matching currency alerts back to the active currency experiment target via `matchesCurrencyAlert()` while keeping demo incidents isolated from unrelated correlation scores.

### UI helper tests

From `ui/`, run the Node test runner on the incident map and storefront demo helpers:

```bash
node --test incidentMap.test.mjs storefrontDemo.test.mjs
```

### Go demo and PR tests

Run the targeted Go tests for the cart demo, currency demo, and GitHub PR helper:

```bash
go test ./internal/uiapi -run 'Test(Cart|Currency)'
go test ./internal/forge/github -run TestCodeFixPR
```
