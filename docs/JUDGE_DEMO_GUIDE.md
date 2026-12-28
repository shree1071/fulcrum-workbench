# Fulcrum AI SRE — Complete Judge Demo & Architecture Guide

**Presenting today?** Start with the [live judge script](JUDGE_LIVE_DEMO.md) for the spoken walkthrough, two PowerShell commands and proof at each step.

> Fulcrum connects a shopper’s failed request to the Kubernetes workload behind it. Grafana fires the alert, Fulcrum groups related signals, and Lory helps the operator check the cause against live evidence.

---

## 1. Where the Demo Site Runs (Kubernetes vs Docker)

- **The demo site is Google Online Boutique running on Kubernetes** (`kind-fulcrum-test` cluster, namespace **`boutique`**), hosted inside Docker Desktop's single-node kind container.
- The [Docker Compose exercise](DEMO_COMMANDS.md) uses a separate checkout service. Keep the live judge demo on the Kubernetes `boutique` workloads.
- **Separate application repository:** [`shree1071/online-boutique-chaos`](https://github.com/shree1071/online-boutique-chaos) (`main`) holds the full Online Boutique codebase (`src/`, `kubernetes-manifests/`, `helm-chart/`, `kustomize/`, `istio-manifests/`, `terraform/`).
- **Workbench repository:** [`shree1071/fulcrum-workbench`](https://github.com/shree1071/fulcrum-workbench) (`main`).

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

## 3. What to show on stage

Follow the [full walkthrough](JUDGE_LIVE_DEMO.md) or [one-minute version](JUDGE_LIVE_DEMO.md#one-minute-version). The short version assumes the outage is already visible. A complete run includes alert delivery and rollout time.

| Judge’s question | Where to look |
| --- | --- |
| What broke? | Compare the working catalogue with the 500, then show the currency pod and frontend logs. |
| How did Fulcrum find it? | Match the Grafana firing event to its `incident_id` in Incidents. A correlated alert can reuse a record. |
| What did the AI contribute? | Show the proposed explanation and verify the cited events against the cluster. |
| Is it fixed? | Check the rollout, both HTTP responses and the reloaded catalogue. Allow time for the resolved webhook. |

## 4. Fault injection and recovery

Use PowerShell from the repository root on the dedicated `kind-fulcrum-test` lab. Both `8081` and `8082` must forward to `svc/frontend:80`. Recovery clears all experiments of the five supported Chaos Mesh kinds in `boutique` and restarts `currencyservice`.

For just the lower-level Kubernetes and port 8081 checks, run `.\deploy\online-boutique-chaos\chaos-mesh\inject.ps1 attack` and then `.\deploy\online-boutique-chaos\chaos-mesh\inject.ps1 recover`. For the presentation, use the wrapper below.

### Full attack-to-incident demo

```powershell
# Run first and inspect the alert and incident.
.\hack\demo-real-attack.ps1 attack
```

```powershell
# Run after showing the evidence, including if the alert wait timed out.
.\hack\demo-real-attack.ps1 recover
```

The wrapper waits up to 90 seconds for a matching firing event after the storefront fails. [Troubleshoot a missing incident](JUDGE_LIVE_DEMO.md#if-something-goes-wrong) using the real webhook history. The [additional demo commands](DEMO_COMMANDS.md) cover separate scale, Compose and manual trigger exercises.

---

## 5. Likely Judge Q&A (Short, Crisp Answers)

- **Q: Is the site running on Docker or Kubernetes?**
  *A: Kubernetes (`kind-fulcrum-test`, namespace `boutique`), hosted inside Docker Desktop. All metrics, alerts, logs, and fix PRs target the live Kubernetes Online Boutique deployment.*
- **Q: How do you prevent LLM hallucination and high token cost?**
  *A: Grafana detects the failure using rules. Fulcrum can group alerts before invoking a model. Check each AI claim against the pod events, frontend logs and HTTP probes. Call out any untraced evidence.*
- **Q: How is this different from a chatbot wrapper over logs?**
  *A: Closed-loop SRE automation: detects deterministically, correlates storms via graph topology, diagnoses with live Prometheus/Grafana/K8s tools, opens real Kubernetes PRs as a dedicated GitHub App (`app/fulcrum-sre`), auto-watches merges on GitHub.com, verifies HTTP 200 recovery, updates Slack in-thread, and learns every fix into an OKF Instant Recall catalog.*
- **Q: Why does a merged PR show safe changes instead of breaking configs?**
  *A: `isRegressiveConfig` blocks reverting healthy configs back to known-bad markers (`v9-missing`, `circuitBreakerEnabled: false`, `fail-fast`), and `threatcheck` scans every file before pushing to GitHub.*
- **Q: What happens if you run it on an 8 GB laptop?**
  *A: Fulcrum (`~80 MB`), Prometheus (`~73 MB`, `6h`/`256 MB` retention), and Grafana (`~66 MB`) together take **~243 MB RAM**; non-essential Boutique deployments (`adservice`, `emailservice`, `loadgenerator`, `recommendationservice`) stay scaled to `0`.*
