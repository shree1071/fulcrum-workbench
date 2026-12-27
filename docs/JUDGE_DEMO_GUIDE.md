# Fulcrum AI SRE — Complete Judge Demo & Architecture Guide

> **One-line pitch:** *Prometheus and Grafana handle 24/7 rule-based detection at zero LLM cost; Fulcrum correlates alert storms on a live service graph, wakes Gemini only to diagnose with real Kubernetes/Grafana evidence, opens real Kubernetes PRs under `app/fulcrum-sre`, learns every merged fix into its Instant Recall KB, and auto-recovers the live site when the PR merges.*

---

## 1. Where the Demo Site Runs (Kubernetes vs Docker)

- **The demo site is Google Online Boutique running on Kubernetes** (`kind-fulcrum-test` cluster, namespace **`boutique`**), hosted inside Docker Desktop's single-node kind container.
- The legacy local Docker Compose `demo-ecommerce` stack was **removed** — all live metrics, alerts, logs, pod failures, and PR fixes target the real Kubernetes `boutique` microservices.
- **Separate application repository:** [`shree1071/online-boutique-chaos`](https://github.com/shree1071/online-boutique-chaos) (`main`) holds the full Online Boutique codebase (`src/`, `kubernetes-manifests/`, `helm-chart/`, `kustomize/`, `istio-manifests/`, `terraform/`).
- **Workbench repository:** [`shree1071/fulcrum-workbench`](https://github.com/shree1071/fulcrum-workbench) (`main`, latest commit `deb3dd7`).

### Live Service Footprint (Optimized for 8 GB Laptop)
| Service | Address | Footprint | Role |
|---|---|---|---|
| **Fulcrum Workbench** | `http://127.0.0.1:8080` | **~80 MB RAM** (`GOMEMLIMIT=96MiB`, `GOGC=75`) | UI, REST/SSE API, Lory agent, Monitors, Webhook correlator, Slack Socket Mode, PR Merge Watcher |
| **Native Prometheus** | `http://127.0.0.1:9090` | **~73 MB RAM** (`6h` / `256 MB` retention, `20s` scrape) | Scrapes `boutique` + evaluates 6 alert rules every `15s` |
| **Native Grafana `11.3.0`** | `http://127.0.0.1:3001` | **~66 MB RAM** | Dashboards (`google-online-boutique` panels 1–8) + 5 Unified Alerting rules pushing webhooks |
| **Online Boutique Storefront** | `http://127.0.0.1:8081` | In `kind-fulcrum-test` (`boutique`) | Live e-commerce app (`currencyservice`, `checkoutservice`, `frontend`, `cartservice`, `paymentservice`, `shippingservice`, `redis-cart`) |
| **Slack Bot** | Socket Mode (`xapp-…`) | Outbound WebSocket (`0` extra ingress) | Channel `C0CRJ6MEQ8K` — alerts, full-thread context Q&A, PR open & merge |
| **GitHub App** | `app/fulcrum-sre` (`app_id=6191316`) | Short-lived installation tokens | Opens & merges real K8s PRs on `shree1071/online-boutique-chaos` (not personal account) |

*(Entire Fulcrum + Prometheus + Grafana + `kubectl proxy` stack uses **~243 MB RAM total**.)*

---

## 2. How Anomaly Detection & Alerting Work (Zero Polling Tokens)

**No — the AI does NOT poll continuously.** That would be slow and expensive.

1. **Deterministic 24/7 Detection (0 LLM tokens):**
   - **Prometheus (`:9090`)** evaluates the `online-boutique` rule group every `15s`.
   - **Grafana (`:3001`)** evaluates 5 provisioned alert rules (`fulcrum-webhook.yml`) and pushes webhooks directly to **`POST http://127.0.0.1:8080/api/webhooks/grafana`**:
     - `BoutiqueDeploymentUnavailable` (`critical`, `for: 15s`)
     - `BoutiquePodNotReady` (`critical`, `for: 20s`)
     - `BoutiquePodRestarts` (`high`, `for: 0s`)
     - `BoutiqueHighCPU` (`> 0.25 cores`, `high`, `for: 30s`)
     - `BoutiqueHighMemory` (`> 256 MiB`, `medium`, `for: 30s`)
   - **Fulcrum Monitors** (`proven` vs `silent` trust gate, modeled on Aurora): only **`proven`** checks auto-open incidents; `silent` checks collect telemetry without waking AI.
2. **Weighted Alert-to-Incident Correlation (Aurora-style):**
   - Formula: `score = 0.5 × topology + 0.3 × time_window(5m) + 0.2 × similarity`
   - Threshold: **`score >= 0.6`** attaches related alerts (e.g. `checkoutservice` + `frontend` during a `currencyservice` outage) to the **existing** open incident and **skips duplicate LLM calls**.
   - **Resolved webhooks** match by `fingerprint`, auto-close the incident, and **skip the LLM entirely**.
3. **Token-Saving Agent Harness:**
   - **In-turn read-only tool cache:** duplicate calls return `"Already fetched above as [EV-xxx]; reuse that result."`
   - **Context budget caps:** tool outputs fed to Gemini cap at `2,400` runes (full raw output preserved in UI trace); prior incident steps cap at `900` runes (`6,000` total); attached documents cap at `4,000` runes.
   - **1-shot transient retry (`600ms`) + evidence recovery:** on `429`/`503`/timeout, retries only that model call once (never re-runs tools); if still failing, preserves gathered evidence in the response instead of wasting the run.
4. **Learning Loop & Instant Recall:**
   - Every merged PR (whether via Lory, Fulcrum UI, or clicking **Merge** directly on GitHub.com via `StartPRMergeWatcher`) is written as a validated **OKF postmortem entry** into `kb/incidents/` and reloaded into the catalog live — feeding **Instant Recall** so repeat incidents short-circuit with minimal tokens.
   - Historical merged PRs from `shree1071/online-boutique-chaos` auto-sync on boot and via the **`Sync merged PRs`** button (`POST /api/learning/sync`).

---

## 3. 60-Second Live Demo Script for Judges

### Before you start (optional quick checks)
- Ensure port-forward is up if you want the storefront open in Chrome:
  ```powershell
  kubectl --context kind-fulcrum-test -n boutique port-forward --address 127.0.0.1 svc/frontend 8081:80
  ```
- Open these tabs side-by-side:
  1. `http://127.0.0.1:8080` (Fulcrum Workbench)
  2. `http://127.0.0.1:8081` (Online Boutique Storefront)
  3. `http://127.0.0.1:3001/alerting/list` (Grafana Alerting — 5 rules)
  4. Slack channel `C0CRJ6MEQ8K`
  5. `https://github.com/shree1071/online-boutique-chaos/pulls`

### Step-by-Step Flow (60 seconds)
1. **0:00–0:10 · Show the real outage (`:8081` + Service Graph):**
   - Show **`127.0.0.1:8081`** returning **`HTTP 500: could not retrieve currencies`**.
   - Switch to **Fulcrum → Service Graph**: point to **`currency`** glowing **red (`ORIGIN`, `100%` errors, `SPOF`)** with live blast radius flowing to `checkout`, `catalog`, and `frontend` (**`Impact Radius`** pill in the header).
   - *Say:* *"This isn't a mock — our Service Graph reads live Prometheus replica readiness and storefront HTTP probes directly, and flags shared single points of failure."*
2. **0:10–0:20 · Show Zero-Token Detection & Correlation (`:3001/alerting/list` + Monitors):**
   - Show Grafana's **5 live alert rules** pointing to `fulcrum-webhook`.
   - Switch to **Incidents → Monitors**: show **`PROVEN` / `SILENT`** badges and the live **Grafana Alert Webhook & Correlator** counters (`Received`, `Correlated`, `LLM calls saved`).
   - *Say:* *"We don't burn LLM tokens polling. Prometheus & Grafana evaluate deterministically 24/7; our weighted topology/time/similarity correlator merges alert storms into one incident before Gemini ever wakes up."*
3. **0:20–0:30 · Open the Incident Report (`Incidents` badge `1`):**
   - Click the active `boutique/currencyservice` incident.
   - Show the **Incident Report & Postmortem** opening immediately: KPI strip, 5-stage Timeline rail, Root Cause (`95%` confidence — readiness probe timeout on port 7000), Evidence Highlights, **Dependency & Blast-Radius Graph**, and Export PDF / Copy Markdown.
   - *Say:* *"The incident stays active with a notification badge until the live outage is actually fixed. Clicking it gives on-call the full postmortem and dependency graph immediately."*
4. **0:30–0:45 · Investigate in Lory (`Lory` tab):**
   - Ask: **`"What is wrong in boutique right now? Show CPU and memory graphs."`**
   - Click the green Claude-like **`Thought for Xs · N tools ›`** pill to expand the tool trace.
   - Show the **2-column live Grafana/Prometheus charts** (with exact `viewPanel` deep-links) and the **`Live Evidence Logs`** card below them.
5. **0:45–1:00 · Fix via GitHub App PR + Auto-Recovery + Learning Loop:**
   - Tell Lory: **`"open a pr and merge it"`** (or open PR #8 directly: [`pull/8`](https://github.com/shree1071/online-boutique-chaos/pull/8)).
   - Point out:
     - Authored by **`app/fulcrum-sre`** (GitHub App bot, NOT your personal account).
     - Real Kubernetes fix in `kubernetes-manifests/currencyservice.yaml` (`replicas: 2` HA + hardened gRPC `readinessProbe` / `livenessProbe` timeouts & thresholds) + config regression guard.
     - On merge (in Lory **or** directly on GitHub.com via `StartPRMergeWatcher`): Fulcrum deletes the active outage, waits for **`127.0.0.1:8081` HTTP 200 OK**, posts the resolution to **Slack**, flips **Service Graph green**, and adds the merged PR into **Learning Loop** (`kb_entries` increments live!).

---

## 4. Fault Injection & Recovery Commands (for Live Demos)

### Trigger real HTTP 500 outage (`currencyservice` pod failure)
```powershell
kubectl --context kind-fulcrum-test apply -f "D:\codered\fulcrum\deploy\online-boutique-chaos\chaos-mesh\experiments\07-currency-pod-failure.yaml"
```

### Manual recovery (if needed outside PR merge)
```powershell
kubectl --context kind-fulcrum-test delete -f "D:\codered\fulcrum\deploy\online-boutique-chaos\chaos-mesh\experiments\07-currency-pod-failure.yaml"
```

### Test Grafana Webhook Correlation (zero LLM call)
```powershell
curl -X POST http://127.0.0.1:8080/api/webhooks/grafana `
  -H "Content-Type: application/json" `
  -d '{"status":"firing","alerts":[{"status":"firing","labels":{"alertname":"BoutiqueDeploymentUnavailable","namespace":"boutique","deployment":"checkoutservice","severity":"critical"}}]}'
```

### Restart Online Boutique Port-Forward (`:8081`)
```powershell
kubectl --context kind-fulcrum-test -n boutique port-forward --address 127.0.0.1 svc/frontend 8081:80
```

---

## 5. Likely Judge Q&A (Short, Crisp Answers)

- **Q: Is the site running on Docker or Kubernetes?**
  *A: Kubernetes (`kind-fulcrum-test`, namespace `boutique`), hosted inside Docker Desktop. All metrics, alerts, logs, and fix PRs target the live Kubernetes Online Boutique deployment.*
- **Q: How do you prevent LLM hallucination and high token cost?**
  *A: Deterministic detection via Prometheus/Grafana webhooks + weighted alert correlation (`LLM skipped` counter) + `proven`/`silent` monitor gates + in-turn tool deduplication cache + `2,400`-rune model context caps + Instant Recall from merged PRs. Every claim cites an exact `[EV-xxx]` tool output.*
- **Q: How is this different from a chatbot wrapper over logs?**
  *A: Closed-loop SRE automation: detects deterministically, correlates storms via graph topology, diagnoses with live Prometheus/Grafana/K8s tools, opens real Kubernetes PRs as a dedicated GitHub App (`app/fulcrum-sre`), auto-watches merges on GitHub.com, verifies HTTP 200 recovery, updates Slack in-thread, and learns every fix into an OKF Instant Recall catalog.*
- **Q: Why does a merged PR show safe changes instead of breaking configs?**
  *A: `isRegressiveConfig` blocks reverting healthy configs back to known-bad markers (`v9-missing`, `circuitBreakerEnabled: false`, `fail-fast`), and `threatcheck` scans every file before pushing to GitHub.*
- **Q: What happens if you run it on an 8 GB laptop?**
  *A: Fulcrum (`~80 MB`), Prometheus (`~73 MB`, `6h`/`256 MB` retention), and Grafana (`~66 MB`) together take **~243 MB RAM**; non-essential Boutique deployments (`adservice`, `emailservice`, `loadgenerator`, `recommendationservice`) stay scaled to `0`.*
