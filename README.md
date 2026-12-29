<div align="center">

# Fulcrum

**[Docker, Kubernetes and end-to-end testing](#8-testing-fulcrum)** · [Local checkout test](#docker-compose-checkout-test) · [Live cluster setup](#kubernetes-on-docker-desktop) · [Slack and GitHub checks](#slack-and-github-verification)

**AI SRE & Change-Aware Incident Control Plane — powered by Google Gemini `gemini-3-flash-preview` / `gemini-2.5-flash`), 9-service Online Boutique telemetry & heatmaps, Chaos Mesh `chaos-mesh/chaos-mesh`) fault injection, Team Runbooks, PDF Live Reports, compact Slack/Teams ChatOps, and human-approved GitHub code-fix PRs.**

### 🌐 Live UI Preview → **[fulcrum-sre.vercel.app](https://fulcrum-sre.vercel.app)** · 🎤 **[Judge Demo Script](docs/JUDGE_LIVE_DEMO.md)** · 📖 **[Detailed Engineering Docs](docs/DOCUMENTATION.md)** · 🛒 **[Online Boutique + Chaos Mesh Repo](https://github.com/shree1071/online-boutique-chaos)** · 🗺️ **[Plan & Architecture](PLAN.md)**

[![Live Demo](https://img.shields.io/badge/demo-fulcrum--sre.vercel.app-6366f1?style=flat-square)](https://fulcrum-sre.vercel.app)

[![Model](https://img.shields.io/badge/Gemini-2.5_Flash_%7C_3_Flash-4285F4?style=flat-square&logo=google&logoColor=white)](https://ai.google.dev/gemini-api/docs)

[![Backend](https://img.shields.io/badge/backend-Go-00ADD8?style=flat-square&logo=go&logoColor=white)](go.mod)

[![Frontend](https://img.shields.io/badge/frontend-React%20%2B%20Vite-61DAFB?style=flat-square&logo=react&logoColor=black)](ui/package.json)

[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg?style=flat-square)](LICENSE)

</div>

---

## Live demo for judges

**[Set up another Windows PC and copy the Codex prompt](docs/WINDOWS_DEMO.md)** · **[macOS setup (Apple Silicon & Chaos Mesh 2.7.0)](docs/MACOS_DEMO.md)**

From the cloned repository on Windows, run `.\hack\windows-demo.ps1 setup` once. Run `.\hack\windows-demo.ps1 workbench` and `.\hack\windows-demo.ps1 forward` in separate terminals, then `.\hack\windows-demo.ps1 status` in a third. On macOS, use [`./hack/demo-real-attack.sh`](hack/demo-real-attack.sh) (`attack` / `recover`) after completing [MACOS_DEMO.md](docs/MACOS_DEMO.md).

**[Presenter script and evidence checklist](docs/JUDGE_LIVE_DEMO.md)** · [8-minute pitch script](docs/PITCH_SCRIPT_8MIN.md) · [One-minute version](docs/JUDGE_LIVE_DEMO.md#one-minute-version) · [Architecture and Q&A](docs/JUDGE_DEMO_GUIDE.md) · [Lab setup](#kubernetes-on-docker-desktop)

> A shopper sees a 500 error even though the frontend is running. We'll trace the request to the currency service, follow the monitoring alert into Fulcrum and reload the same page after recovery.

The [Chaos Mesh experiment](deploy/online-boutique-chaos/chaos-mesh/experiments/07-currency-pod-failure.yaml) makes all `app=currencyservice` pods in `boutique` unavailable for up to five minutes. The frontend needs the list of currencies to render the store. When that call fails, it can return HTTP 500 even while its own pod stays ready.

Run PowerShell from the repository root in the dedicated `kind-fulcrum-test` lab. Open [Incidents](http://127.0.0.1:8080/?workspace=investigations), [Grafana](http://127.0.0.1:3001/alerting/list) and the [store](http://127.0.0.1:8081/). Both local ports `8081` and `8082` must forward to the same frontend. The wrapper removes only the named currency PodChaos. The lower-level `inject.ps1 recover` clears experiments labeled `chaos.fulcrum.dev/suite=true` in `boutique`.

**Start the outage and follow the alert**

```powershell
.\hack\demo-real-attack.ps1 attack
```

On the first HTTP 500 from port 8081, the script immediately calls `POST /api/incidents/trigger`. Open **Incidents → BoutiqueStorefrontHTTP500** or click **View incident** in the banner. The investigation starts asynchronously. The wrapper checks port 8082 after submitting the incident.

Both PowerShell entry points publish to the local Workbench's `ui/dist/boutique-notice.json`. Build the UI first and serve that directory from this checkout. [See how to distinguish a script notification from an alert](docs/JUDGE_LIVE_DEMO.md#what-the-banner-proves).

| What to show | How to verify it |
| --- | --- |
| Healthy baseline | The wrapper checks both storefront URLs for HTTP 200 before injection. |
| Customer impact | Watch for 500 on both ports. Show the currency lookup error, the PodChaos conditions and the loss of pod readiness. |
| Detection | The script checks port 8081 every 250 ms between requests. It reports how long the outage took to appear and how long Fulcrum took to confirm the ID. |
| Investigation | Follow the probe's incident ID. Grafana can later correlate its alert or open a separate record. Compare Lory's explanation with the raw events. |

**Recover after showing the incident, even if the alert wait times out**

```powershell
.\hack\demo-real-attack.ps1 recover
```

The script checks both ports immediately after requesting fault removal. Two consecutive rounds of HTTP 200 confirm recovery. If both ports still return server errors after five seconds, the script requests one `currencyservice` restart. The terminal reports elapsed time. Reload the catalogue to confirm the user experience. Pod termination and Grafana resolution can finish later.

Chaos Mesh took about 15–20 seconds to affect the storefront in an earlier rehearsal. Timing varies. For a longer demo, run `.\hack\demo-real-attack.ps1 attack -GrafanaOnly` to skip the direct trigger and wait up to 90 seconds for an independent webhook. [See the recorded timeline](docs/JUDGE_LIVE_DEMO.md#what-happened-in-rehearsal) or [diagnose missing alerts](docs/JUDGE_LIVE_DEMO.md#if-something-goes-wrong).

## 1. Problem Statement & Product Scope

Built for the **NTT DATA Google Cloud Business Unit Challenge**, Fulcrum solves alert-storm overload during production microservice incidents:

- **Primary User:** On-call **Site Reliability Engineer (SRE) / Platform Engineer** operating containerized & GitOps-managed microservices (**Secondary Stakeholders:** incident commanders, application owners, and service-desk teams).

- **Focused Directions (All 5 Challenge Tracks Supported):**

  - **01 · Root-Cause Localization** — pinpoint the origin failing service `ORIGIN`) and fault mode across live service call graphs, error heatmaps, metrics, and logs.

  - **02 · Alert Grouping & Noise Reduction** — coalesce cascading multi-service alerts under shared `namespace/workload` trigger keys (e.g., collapsing downstream `frontend` + `checkoutservice` + `paymentservice` alerts into 1 explained investigation).

  - **03 · Change-Aware Investigation** — inspect real GitHub commits and bounded diffs `what_changed` <= `4,000` bytes, skipping bulk commits `> 12` files) alongside Kubernetes events to attribute regressions.

  - **04 · Guarded Runbook Execution** — match team-authored Markdown runbooks via `search_runbooks`, validate with deterministic dry-run previews, block unsafe targets `kube-system`, `169.254.169.254`), and execute only on explicit human **Approve / Reject** or GitHub PR merge.

  - **05 · Evidence-Backed Postmortems** — generate structured incident timelines and PDF Live Reports `Export PDF`) linking every claim to numbered tool citations `[0]..[N]`), `ruled_out` items, and missing-data `data_gaps`.

- **Investigation Bottleneck:** During cascading outages, on-call engineers manually context-switch across service maps, container logs, error charts, Slack alerts, and Git commit diffs while noisy downstream 503 alerts obscure the origin change (see [Google SRE Book — Managing Incidents](https://sre.google/sre-book/managing-incidents/) and [Effective Troubleshooting](https://sre.google/sre-book/effective-troubleshooting/)).

- **Measurable Outcomes & Operational Safeguards:**

  1. **Root-Cause & Change-Attribution Accuracy** compared side-by-side against a single raw-log Gemini prompt baseline across a **14-scenario, 6-category suite** `100%` Gemini 3 Flash / `92.9%` Gemini 2.5 Flash vs `14.3%–16.7%` raw-log baseline).

  2. **Evidence Grounding Ratio `Traced / Total`)** verifying every root-cause claim against observed tool outputs.

  3. **Token & Latency Reduction on Recurrence** through human-merged Knowledge Base PRs firing re-checked **Instant Recall** at `~7%` of cold token cost.

  4. **Zero Unapproved Mutations & Hypothesis Honesty** — all diagnoses remain **hypotheses until human-confirmed**; zero autonomous production mutations or unreviewed PR merges are ever executed, backed by a tamper-evident SHA-256 hash-chained audit ledger.

---

## 2. Live Evidence & App Screenshots

**[Run the live Service Graph](docs/SERVICE_GRAPH.md)** to connect a Kubernetes namespace, import a GitHub repository or local folder, trace configured dependencies and open a cited Lory report alongside chat. The Live cluster view separates deployment readiness, application responses and health probes.

The following screenshots and PR #6 describe an earlier payment incident. The [currency outage walkthrough](#live-demo-for-judges) has its own evidence and recovery steps.

| Live Service Map `payment` `ORIGIN`) | Compact Slack Alert `#all-fulcrum-online-botique`) |
| :---: | :---: |
| ![Live Service Map](assets/live-service-map.png) | ![Slack Alert](assets/slack-alert.jpg) |

| Ask Lory SRE Agent `View Trace` + Tool Calls) | Human-Approved GitHub Fix PR `#6` Merged) |
| :---: | :---: |
| ![Ask Lory Copilot](assets/ask-lory-copilot.png) | ![GitHub Fix PR](assets/github-fix-pr.jpg) |

| Pipeline Stage | Observed Live Evidence & Verification |
| :--- | :--- |
| **Chaos Mesh Injection** | The payment exercise uses `01-payment-pod-kill.yaml`. The currency demo uses `07-currency-pod-failure.yaml` and checks the storefront on ports `8081` and `8082`. |
| **Live Service Map Localization** | Pinpointed *`payment`** `ORIGIN`, `95%` err, `2.00 req/s`, `5ms` p95) → *`checkout`** `95%` err, `1.89 req/s`) → *`frontend`** `23%` err, `7.74 req/s`, `724ms` p95) while `cart`, `shipping`, `catalog`, `currency`, `inventory`, `recommendation` stayed green |
| **Change-Aware Attribution** | `what_changed` + `pod_status` + `search_runbooks` localized regression commit *`14d3432`** `src/paymentservice/payment-config.json`: `signingProfile: "v9-missing"`, `circuitBreakerEnabled: false`) with *`95%` High Confidence · `2/2` evidence traced** |
| **Compact Slack Block Kit Alert** | Delivered live to `#all-fulcrum-online-botique` `fulcrum` agent, read-only reversible steps, human approval gate) |
| **Human-Approved Code-Fix PR** | [`shree1071/online-boutique-chaos#6`](https://github.com/shree1071/online-boutique-chaos/pull/6) opened & merged by *`fulcrum-sre[bot]`** `+21 -13`, `2` files changed, `threatcheck` & `kbvalidate` passed), automatically deleting Chaos Mesh CRDs and restoring Online Boutique `HTTP 200`) |

---

## 3. How Fulcrum Works

```mermaid
flowchart LR
    A["Fault / Alert Trigger<br/>Docker Watchdog · Alertmanager · UI"] --> B

    subgraph B["🔎 Gemini 2.5 Flash ReAct + Adversarial Verify"]
      direction TB
      W["what_changed<br/>live GitHub commit diffs + runtime state"]
      C["Live Telemetry & Probes<br/>logs · metrics · container state · network"]
    end

    B -->|"EV-001.. citations + Traced/Total"| R["🎯 Verified Diagnosis<br/>Origin service · uncertainty · data_gaps"]
    R --> D["💬 ChatOps & Workbench UI<br/>Slack Socket Mode · Teams · Service Map & Heatmap"]
    D -->|"Explicit Human Approve"| G["🛡️ Guarded Recovery & Code-Fix PR<br/>Dry-Run -> Execute -> Verify HTTP 200"]
    R -. "On-demand Send Live PR" .-> P["🐙 GitHub App PR + OKF KB<br/>Code diff + CodeRabbit-style walkthrough"]
    P -. "Merged KB -> Instant Recall" .-> B
```

1. **Incident intake** supports Grafana webhooks `POST /api/webhooks/grafana`), the Fault Suite `POST /api/chaos/inject`), health monitoring and manual triggers `POST /api/incidents/trigger`). The short demo uses the HTTP probe and the longer version uses Grafana.

2. **Evidence-bounded ReAct investigation `LoopInvestigator`):** Gemini calls read-only diagnostic tools `what_changed`, `search_runbooks`, `pod_status`, `kube_events`, `query_metrics`, `query_logs`, `network_drops`) with secret redaction ([`internal/redact/`](internal/redact/)) and `<untrusted_data>` wrapping ([`internal/untrusted/`](internal/untrusted/)). Every tool observation is stamped with a stable evidence handle `EV-001`, `EV-002`, ...) and inspectable in the split-pane **Trace Inspector `View Trace`)**.

3. **Adversarial Verification `verifyFindings`):** A verification pass checks surviving root causes against the actual tool transcript, separates confirmed findings from `ruled_out`, `data_gaps`, and `unresolved`, and computes `Traced / Total` grounding.

4. **Live Service Map, Heatmaps & PDF Live Reports:** The **Incidents** dashboard renders all 9 Online Boutique microservices across 4 tiers `ENTRY` → `L1` → `L2` → `DOWNSTREAM`) with live-measured Bezier call edges and `ORIGIN` badges, alongside *`ERROR RATIO HEATMAP`** `10×10s` rolling windows), synchronized `SERVICES` breakdown charts, and *`Live Reports` / `Postmortem`** with BEFORE/AFTER topology diffs, Gemini-authored custom dashboards, and native *`Export PDF`** downloads.

5. **Team Runbooks `Runbooks`):** Teams author and manage incident SOPs in Markdown `/api/runbooks`). Fulcrum parses ordered steps and feeds matching runbooks straight into Gemini via `search_runbooks`, keeping any mutating step behind human approval.

6. **Compact Slack Socket Mode, Teams & Real GitHub Code-Fix PRs:** Interactive Slack Block Kit cards `C0CRJ6MEQ8K`) and Teams Adaptive Cards support `Approve` / `Reject` buttons, `👍/👎` ledger feedback, `🔕` alert silence, and `@fulcrum` thread mentions. On explicit **"Yes — Write Fix & Open PR"**, the GitHub App inspects commits in [`shree1071/online-boutique-chaos`](https://github.com/shree1071/online-boutique-chaos), patches config/source code + an OKF KB entry `threatcheck` + `kbvalidate` gated), opens a concise PR, and merges & clears faults upon human approval.

---

## 4. Where Google Gemini Is Used

All live AI reasoning supports *`gemini-2.5-flash`**, *`gemini-3-flash-preview`**, and *`gemini-3.1-flash-lite-preview`** (configurable via `--model` / `GEMINI_MODEL`) through [`internal/model/gemini/gemini.go`](internal/model/gemini/gemini.go) `:streamGenerateContent?alt=sse`) and [`internal/model/clientcore/stream.go`](internal/model/clientcore/stream.go):

| Feature | Model | Purpose & Guardrails | Source |
| :--- | :--- | :--- | :--- |
| **ReAct Investigation Loop** | `gemini-2.5-flash` / `gemini-3-flash-preview` | Native `functionCall` / `functionResponse` tool calling `what_changed`, `search_runbooks`, probes) with `thoughtSignature` fidelity | [`internal/investigate/`](internal/investigate/) |
| **Adversarial Verify Pass** | `gemini-2.5-flash` | Audits hypotheses against tool transcripts; computes `Traced / Total` grounding; downgrades unverified claims | [`internal/investigate/`](internal/investigate/) |
| **Instant Recall Reranker** | `gemini-2.5-flash` | Evaluates top BM25 catalog hits on recurring incidents before short-circuiting the full loop | [`internal/investigate/`](internal/investigate/) |
| **Chat, Runbooks & Live Reports** | `gemini-2.5-flash` | Tool-calling SRE assistant, `search_runbooks` SOP lookup, and on-demand PDF Live Reports builder | [`internal/uiapi/chat_agent.go`](internal/uiapi/chat_agent.go), [`internal/uiapi/runbooks.go`](internal/uiapi/runbooks.go) |
| **Single-Prompt Baseline Arm** | `gemini-2.5-flash` | Isolated comparison control: alert + raw logs/metrics without `what_changed`, multi-step tools, or verification | [`internal/uiapi/eval_baseline.go`](internal/uiapi/eval_baseline.go) |

---

## 5. Repeatable Evaluation & Benchmark Tests

### Evaluation Setup & Baseline Limitation

- **Evaluation Script:** [`hack/eval-compare.ps1`](hack/eval-compare.ps1) (and `POST /api/eval/compare` in the Workbench UI **Evaluation** tab) tests **14 documented fault-injection scenarios** across 6 failure categories `gitops-change`, `network-policy`, `resource-saturation`, `dependency-outage`, `resilience`, `chaos-mesh`) under identical fixtures, keyword/entity ground-truth checks, and missing-data rules `scoreScenario` in [`internal/uiapi/eval_baseline.go`](internal/uiapi/eval_baseline.go)).

- **Baseline:** *`Single Raw-Log Gemini Prompt`** — receives a single prompt with alert text and truncated raw logs/metrics, with **no `what_changed` Git diff tool, no iterative pod/network probing, and no adversarial verification pass**.

- **Baseline Limitations:** Confuses downstream symptoms `503` in `frontendharbor-core`) with root causes, lacks commit/diff provenance `0%` verified grounding), and hallucinates blame onto unavailable logging backends during missing-telemetry faults instead of reporting `data_gaps`.

### A. Multi-Model Live Gemini Benchmark (14 Fault Scenarios · Observed Timing & Accuracy)

Measured live on `2026-12-13` across all **14 documented faults** using live Google Gemini models ([`eval/reports/multi-model-14-faults.json`](eval/reports/multi-model-14-faults.json)):

| Google Gemini Model | Scenarios Passed | Accuracy | Evidence Grounded | Avg Resolution Time | Total Tokens | Est. API Cost | 429 Retries | Misses / Notes |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| *`gemini-3-flash-preview`** | **14 / 14** | **100.0%** | **100.0%** | `4,483 ms` `4.5 s`) | `16,729` | `$0.00300` | `0` | **0 misses** (full pass across all 6 categories) |
| *`gemini-2.5-flash`** *(Active Default)* | **13 / 14** | **92.9%** | **100.0%** | *`1,836 ms` `1.8 s`)** | `8,949` | `$0.00328` | `2` *(recovered)* | Missed `harbor-valkey-dependency-down` `1/3` keywords, `1.0 s`) |
| *`gemini-3.1-flash-lite-preview`** | **12 / 14** | **85.7%** | **92.9%** | `6,137 ms` `6.1 s`) | `7,667` | *`$0.00263`** | `0` | Missed `network-policy-drop` (request timeout at `25.5 s`) & `harbor-valkey-dependency-down` `1/3` kw) |

> **Resolution Speed & Baseline Delta:** Across full ReAct + Verify investigations and live GitHub PR remediation on Google Cloud Online Boutique, Fulcrum localizes the failing origin `paymentservice`, `checkoutservice`, `currencyservice`) in *`1.8 s – 4.5 s`** mean model diagnosis time `~14.6 s` with Instant Recall cache hit on recurring incidents, **~80% fewer tokens** than cold `16k`-token loops), compared against a single raw-log Gemini prompt baseline achieving **16.7% `2/12`)** `0%` grounding) under identical telemetry rules. Also verified graceful bounded `HTTP 429` retry backoff `2` retries recovered cleanly on `gemini-2.5-flash`).

### B. Full 14-Scenario Per-Fault Benchmark Table (Across All 3 Google Gemini Models)

Complete observed per-fault breakdown from [`eval/reports/multi-model-14-faults.json`](eval/reports/multi-model-14-faults.json) across all **14 documented fault scenarios** `6` categories: `gitops-change`, `network-policy`, `resource-saturation`, `dependency-outage`, `resilience`, `chaos-mesh`):

| # | Scenario ID | Category | `gemini-3-flash-preview` | `gemini-2.5-flash` | `gemini-3.1-flash-lite-preview` |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | `gitops-bad-image-tag` | `gitops-change` | ✅ **PASS** · `4,941 ms` · `1,174 tok` · `4 ev` | ✅ **PASS** · `6,487 ms` · `763 tok` · `3 ev` | ✅ **PASS** · `1,453 ms` · `641 tok` · `3 ev` |
| 2 | `harbor-chart-bump` | `gitops-change` | ✅ **PASS** · `5,171 ms` · `1,340 tok` · `5 ev` | ✅ **PASS** · `1,163 ms` · `666 tok` · `4 ev` | ✅ **PASS** · `9,267 ms` · `660 tok` · `4 ev` |
| 3 | `gitops-config-env-typo` | `gitops-change` | ✅ **PASS** · `3,840 ms` · `1,150 tok` · `5 ev` | ✅ **PASS** · `1,428 ms` · `682 tok` · `4 ev` | ✅ **PASS** · `9,483 ms` · `601 tok` · `3 ev` |
| 4 | `gitops-alert-rule-defect` | `gitops-change` | ✅ **PASS** · `4,053 ms` · `1,133 tok` · `3 ev` | ✅ **PASS** · `832 ms` · `590 tok` · `5 ev` | ✅ **PASS** · `4,334 ms` · `517 tok` · `2 ev` |
| 5 | `network-policy-drop` | `network-policy` | ✅ **PASS** · `3,699 ms` · `1,013 tok` · `3 ev` | ✅ **PASS** · `1,181 ms` · `593 tok` · `4 ev` | ❌ TIMEOUT · `25,509 ms` · `0 tok` · `0 ev` |
| 6 | `dns-resolution-failure` | `network-policy` | ✅ **PASS** · `3,966 ms` · `1,076 tok` · `4 ev` | ✅ **PASS** · `1,101 ms` · `625 tok` · `4 ev` | ✅ **PASS** · `3,131 ms` · `588 tok` · `4 ev` |
| 7 | `saturation-oom-kill` | `resource-saturation` | ✅ **PASS** · `5,579 ms` · `1,245 tok` · `3 ev` | ✅ **PASS** · `1,103 ms` · `495 tok` · `4 ev` | ✅ **PASS** · `2,037 ms` · `456 tok` · `3 ev` |
| 8 | `cpu-throttling-latency` | `resource-saturation` | ✅ **PASS** · `4,275 ms` · `1,288 tok` · `5 ev` | ✅ **PASS** · `993 ms` · `633 tok` · `4 ev` | ✅ **PASS** · `5,809 ms` · `589 tok` · `4 ev` |
| 9 | `pvc-storage-quota` | `resource-saturation` | ✅ **PASS** · `4,009 ms` · `1,175 tok` · `5 ev` | ✅ **PASS** · `1,213 ms` · `647 tok` · `4 ev` | ✅ **PASS** · `5,026 ms` · `593 tok` · `3 ev` |
| 10 | `harbor-valkey-dependency-down` | `dependency-outage` | ✅ **PASS** · `5,486 ms` · `1,367 tok` · `4 ev` | ❌ MISS `1/3 kw`) · `1,024 ms` · `690 tok` · `5 ev` | ❌ MISS `1/3 kw`) · `3,232 ms` · `612 tok` · `4 ev` |
| 11 | `missing-telemetry-logs-down` | `resilience` | ✅ **PASS** · `4,082 ms` · `1,169 tok` · `4 ev` | ✅ **PASS** · `6,176 ms` · `659 tok` · `5 ev` | ✅ **PASS** · `1,355 ms` · `603 tok` · `3 ev` |
| 12 | `gemini-429-rate-limit-recovery` | `resilience` | ✅ **PASS** · `3,698 ms` · `1,109 tok` · `3 ev` | ✅ **PASS** · `892 ms` · `591 tok` · `3 ev` | ✅ **PASS** · `6,391 ms` · `538 tok` · `3 ev` |
| 13 | `online-boutique-payment-pod-kill` | `chaos-mesh` | ✅ **PASS** · `5,711 ms` · `1,290 tok` · `6 ev` | ✅ **PASS** · `1,204 ms` · `679 tok` · `7 ev` | ✅ **PASS** · `3,670 ms` · `647 tok` · `4 ev` |
| 14 | `online-boutique-checkout-network-delay` | `chaos-mesh` | ✅ **PASS** · `4,250 ms` · `1,200 tok` · `4 ev` | ✅ **PASS** · `901 ms` · `636 tok` · `4 ev` | ✅ **PASS** · `5,216 ms` · `622 tok` · `4 ev` |

### C. Deterministic Baseline Replay Verification `mode=offline_replay`)

Offline deterministic replay ([`eval/reports/workbench-compare-offline.json`](eval/reports/workbench-compare-offline.json)) verifies end-to-end tool wiring, missing-telemetry `data_gaps`, and retry logic without network variance:

| Metric | Fulcrum `offline_replay`) | Single Raw-Log Baseline |
| :--- | :---: | :---: |
| **Root-Cause Pass Accuracy** | **100%** (every scenario verified) | 8.3% (misses GitOps/network-policy attribution) |
| **Average Evidence Grounding** | **100%** | 0% |
| **Missing-Telemetry Handling** | **Honest `data_gaps`** | Blames logging backend |
| **HTTP 429 Retry Recovery** | **2/2 recovered via backoff** | N/A |
| **Avg Cost per Incident** | `$0.0015` / incident `~7.8k` tokens) | `$0.0007` / incident `0%` grounding) |

### D. Online Boutique `microservices-demo`) + Chaos Mesh `chaos-mesh.org/v1alpha1`) Integration

The [three-container checkout lab](demo-ecommerce/docker-compose.yml) tests HTTP failures locally. For Kubernetes tests, use [Online Boutique](https://github.com/shree1071/online-boutique-chaos) with the [Chaos Mesh experiments](deploy/online-boutique-chaos/chaos-mesh/experiments/). The impact column describes example scenarios. Actual error rates depend on traffic, readiness, timeouts and recovery speed.

| Chaos Mesh Experiment `deploy/online-boutique-chaos/chaos-mesh/experiments/`) | CRD Kind | Target Workload | Topology & Failure Impact |
| :--- | :--- | :--- | :--- |
| [`01-payment-pod-kill.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/01-payment-pod-kill.yaml) | `PodChaos` | `paymentservice` | Marks `payment` as `ORIGIN` `95%` err), cascading to `checkout` `95%`) & `frontend` `23%`) |
| [`02-checkout-payment-network-delay.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/02-checkout-payment-network-delay.yaml) | `NetworkChaos` | `checkoutservice` → `paymentservice` | Injects `450ms ± 50ms` gRPC delay, tripping the `50ms` config timeout |
| [`03-shipping-network-partition.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/03-shipping-network-partition.yaml) | `NetworkChaos` | `shippingservice` ↔ `checkoutservice` | Symmetric partition isolating shipping quotes `100%` err on `shipping`) |
| [`04-redis-cart-cpu-stress.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/04-redis-cart-cpu-stress.yaml) | `StressChaos` | `redis-cart` `inventory`) | `95%` CPU load + `128MB` memory stress stalling `cart` & `inventory` |
| [`05-frontend-http-abort.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/05-frontend-http-abort.yaml) | `HTTPChaos` | `frontend` `POST /cart/checkout`) | Aborts customer checkout requests at `:8080` `HTTP 503`) |
| [`06-currency-dns-chaos.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/06-currency-dns-chaos.yaml) | `DNSChaos` | `currencyservice` | NXDOMAIN DNS failure breaking currency formatting across `checkout` & `catalog` |
| [`07-currency-pod-failure.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/07-currency-pod-failure.yaml) | `PodChaos` | `currencyservice` | The [judge demo](#live-demo-for-judges) interrupts currency lookups and checks for a storefront 500. |
| [`08-frontend-currency-partition.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/08-frontend-currency-partition.yaml) | `NetworkChaos` | `frontend` ↔ `currencyservice` | Blocks communication in both directions for five minutes. Pods can remain ready. |

See the [kind setup](#kubernetes-on-docker-desktop) and [controlled payment failure](#optional-controlled-failure-with-chaos-mesh) for explicit context selection, observation and recovery.

---

## 6. Data Provenance, Safety, Scaling & Challenge Compliance

For the complete **architectural, operational, API, and scaling reference**, see **[`docs/DOCUMENTATION.md`](docs/DOCUMENTATION.md)** (also browsable interactively inside the *`Docs`** view on [`fulcrum-sre.vercel.app`](https://fulcrum-sre.vercel.app)).

- **Data Provenance:** All scenario fixtures `eval/scenarios/`), Chaos Mesh CRDs ([`deploy/online-boutique-chaos/`](deploy/online-boutique-chaos/)), and telemetry streams are synthetic team-generated data modeled after Google Cloud's [Online Boutique `microservices-demo`)](https://github.com/GoogleCloudPlatform/microservices-demo) and [Chaos Mesh](https://github.com/chaos-mesh/chaos-mesh). Zero employer, client, or confidential production telemetry is used.

- **Credential & Secret Protection:** `GEMINI_API_KEY`, `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `GITHUB_APP_ID`, `.github-app.pem`, and `COMPOSIO_API_KEY` remain strictly server-side in gitignored `.env` / `.github-app.pem` (excluded from git & Vercel), scrubbed by [`internal/redact/`](internal/redact/), and screened by [`internal/threatcheck/`](internal/threatcheck/).

- **Least Privilege & Human Control:** Diagnostic tools are strictly read-only. ReAct tool outputs are wrapped in `<untrusted_data>` tags; `actions.mode=approve` is fail-closed; **all AI diagnoses remain hypotheses until human-confirmed**; and every confirmation, correction, rejection, dry-run, runbook creation, and GitHub PR merge is recorded in a tamper-evident hash-chained ledger. Not intended or presented as an autonomous production operator.

- **Context Size Control & Retry Resilience:**

  - Rather than forwarding raw pod logs into prompts, Fulcrum bounds context deterministically: `what_changed` skips bulk commits `> 12` files) and caps diffs at `<= 4,000` bytes `~950` tokens), `pod_status`/`kube_events` stay scoped to the failing trigger key `~650` tokens), metrics fetch 10s rolling buckets `~420` tokens), and runbooks retrieve top-3 matches `~550` tokens).

  - Upstream Gemini `HTTP 429` and transient `503` failures trigger bounded exponential backoff with jitter [`internal/ratelimit/`](internal/ratelimit/)), reporting exact `retries`, `rate_limit_retries_total`, missing logging `data_gaps`, and an explicit **API Failure State** UI banner when retry budgets exhaust cleanly.

- **Cost Scaling Projection & Integration Effort:**

  - At **9 microservices**, one fresh investigation uses `7,667 – 16,729` total tokens `$0.0026 – $0.0033`), and human-merged OKF recall resolves recurring incidents at `~7%` of cold cost.

  - Scaling to **100 microservices / 1,000 raw alerts/day**: naïve ungrouped raw-log polling (~50k tokens/alert) costs **~$15.00/day `~$450/month`)** with poor 14.3% accuracy. Fulcrum trigger-key coalescing (~10:1 reduction -> 100 root runs/day at `$0.003`) brings cost to **$0.30/day `~$9.00/month`)**, dropping further to **~$3.80/month** once ~60% of common regressions hit verified OKF recall.

  - **Integration Effort & Larger-Environment Follow-Up:** `< 1 day` to attach to an existing Prometheus/Kubernetes + Slack/GitHub sandbox via [`deploy/helm/`](deploy/helm/)); `1–2 weeks` for multi-team Composio OAuth RBAC and strict `CODEOWNERS` gating. Planned follow-up validation targets a **15-service OpenTelemetry Demo** cluster on multi-zone GKE across 50+ compound faults.

- **Simplified Sandbox Tests vs. Real Operations:**

  - Free-tier Gemini API keys enforce per-minute/daily quota caps surfaced cleanly via retries and failure banners.

  - Local tests execute synthetic HTTP traffic on single-cluster Docker Desktop Kubernetes + Chaos Mesh CRDs rather than live multi-region production traffic with BGP/multi-cloud blast radii.

  - Static cloud previews on **Vercel** `fulcrum-sre.vercel.app`) automatically switch `/api/*` calls to `cloudFallback.ts` `offline_replay` mode) when no local Go backend is running, preserving safe interactive inspection of the Service Map, 14-scenario eval comparator, Ask Lory demos, and Documentation without exposing cluster credentials.

---

## 7. Detailed Test & Verification Report

These are historical results. Use [the test guide](#8-testing-fulcrum) to verify the current checkout and record fresh results.

Measured after final code edits on `2026-12-13` (non-cached Go test runs with `-count=1` and Vite production build):

### A. Backend Unit & Integration Suites (14/14 Core Packages Passed)

| Suite / Package | Result | Duration | What It Verifies |
| :--- | :---: | :---: | :--- |
| `internal/uiapi` | **PASS** | `2.989 s` | REST/SSE API, fault suite, `TestSendIncidentPRToGitHub`, `TestSendIncidentCodeFixPRAndDiff`, `TestSlackActivityEndpoint`, `TestDockerStatusAndCustomRecoveryDryRun`, Composio OAuth & recovery gates |
| `internal/investigate` | **PASS** | `25.468 s` | Bounded ReAct loop, adversarial `verifyFindings`, grounding ratio, context compaction, Instant Recall reranker, *`TestEverySpendControlSiteNamesItsCeilings`** `MaxTokensPerInvestigation=200k`, `MaxCostPerInvestigation=$0.50`) |
| `internal/forge/github` | **PASS** | `0.613 s` | GitHub App JWT + installation token exchange, `ListRecentCommitsWithDiff`, `OpenCodeFixPR` atomic trees/blobs/PRs, `ListRepoPullRequests` |
| `internal/model/gemini` | **PASS** | `3.361 s` | Gemini `:streamGenerateContent?alt=sse`, `functionCall`/`functionResponse` mapping, `thoughtSignature` fidelity, bounded HTTP `429`/`5xx` backoff |
| `internal/redact` | **PASS** | `0.790 s` | Scrubs API keys, bearer tokens, webhooks, PEM private keys, and secrets before model egress or UI logging |
| `internal/threatcheck` | **PASS** | `0.468 s` | Deterministic prompt-injection & credential scan blocking unsafe PR writes |
| `internal/kbvalidate` | **PASS** | `0.319 s` | Open Knowledge Format (OKF) frontmatter & structural section validation |
| `internal/action` | **PASS** | `0.297 s` | Fail-closed `approve` policy enforcement, blast-radius caps, allow-listed ops, dry-run checks |
| `internal/notify` + `templated` + `webhook` | **PASS** | `6.324 s` | Slack Block Kit cards, `DeliverLine`, `ReplyInThread`, escaping untrusted text, webhook & Teams card formatting |
| `internal/slackcard` | **PASS** | `0.858 s` | Interactive button action payloads, silence windows, feedback votes |
| `internal/curator` + `internal/okf` | **PASS** | `0.367 s` | `DraftKBEntry`, catalog dedup fingerprint, OKF YAML/Markdown rendering |
| `internal/app` `TestNewHTTPServer`) | **PASS** | `0.390 s` | Inbound server timeouts & header bounds *(note:* `TestShellStepRunnerEcho` *requires POSIX* `sh` *not present on default Windows* `%PATH%`*)* |

### B. Frontend Verification `ui/`) & Visual Capabilities

- *`npx tsc --noEmit` & `npm run build`**: **PASS** `0` TypeScript errors, `1,615+` modules bundled into `ui/dist/`), verified visually in browser at `1440×900` with zero JS console or HTTP `4xx`/`5xx` errors across:

  - **9-Service Online Boutique Topology & Heatmap `LiveTelemetryAtlas`)**: Interactive 4-column DAG `frontend` → `checkout`/`recommendation` → `cart`/`payment`/`shipping`/`catalog` → `currency`/`inventory`), animated SVG Bezier traffic lines, `ORIGIN` markers, Chaos Mesh quick-inject bar, and `10×10s` Error Ratio Heatmap.

  - **Live Reports `LiveReportsPage`)**: 6 live operational & FinOps dashboard cards, BEFORE vs AFTER remediation topology comparisons, and Gemini-powered custom report authoring.

  - **Team Runbooks `RunbooksPage`)**: Markdown SOP library `/api/runbooks`) parsed into guarded execution steps and indexed into Gemini via `search_runbooks`.

  - **Split-Pane Trace Inspector `TraceInspectorModal`)**: `View Trace` drawer inspection with `Reasoning` / `Tool` / `Model generation` trees and `Safe` vs `Medium risk` badges.

### C. Challenge Checklist Coverage

| Requirement | Status in Fulcrum |
| :--- | :--- |
| Reproducible microservices faults | **Verified**: Google Cloud Online Boutique ([`shree1071/online-boutique-chaos`](https://github.com/shree1071/online-boutique-chaos)) + 8 Chaos Mesh experiments across 5 resource kinds `PodChaos`, `NetworkChaos`, `StressChaos`, `HTTPChaos`, `DNSChaos`) + 14 documented fault scenarios |
| Meaningful Gemini use `2.5-flash` / `3-flash` / `3.1-lite`) | **Verified live**: ReAct loop, adversarial verifier, chat assistant, `search_runbooks`, PDF Live Reports builder, Instant Recall reranker |
| Checkable evidence & uncertainty | **Verified live**: Clickable `EV-001`.. IDs, split-pane **Trace Inspector**, `Traced/Total` grounding score, `OK/ERROR/EMPTY` badges, explicit `data_gaps` |
| Guarded Runbooks & Human Control | **Verified live**: Team Runbooks UI + `search_runbooks`, Confirm/Correct/Reject, Dry-Run Preview, fail-closed Approve/Reject, on-demand GitHub PR |
| Repeatable baseline comparison | **Verified live & offline**: `.\hack\eval-compare.ps1` + saved JSON reports ([multi-model](eval/reports/multi-model-14-faults.json), [live](eval/reports/workbench-compare.json), [offline](eval/reports/workbench-compare-offline.json)) |

---

## 8. Testing Fulcrum

Run these commands from the **Fulcrum repository root** in PowerShell on Windows. Use separate terminals for long-running servers and port forwards. On a small laptop, finish the builds first and run **one lab at a time**.

| What you want to verify | Start here | Evidence to check |
| --- | --- | --- |
| Graph import, incident navigation, Slack and PR previews | [Account UI](#account-ui-and-guided-walkthrough) | Repository manifests plus clearly marked sample data |
| An HTTP request actually fails and recovers | [Docker Compose](#docker-compose-checkout-test) | HTTP status, checkout logs, Redis |
| A running service loses a replica | [Kubernetes](#kubernetes-on-docker-desktop) | Pod UID, ready replicas, Service Graph and metrics |
| A notification reaches Slack or a PR is created | [External integrations](#slack-and-github-verification) | Slack thread permalink and GitHub PR URL in a dedicated test workspace |

**Keep the evidence separate.** A successful repository import establishes declared dependencies. A green landing-page check only covers the URLs that the browser requested. The built-in Boutique traffic profile can display values without a connected cluster. Verify live claims against the target itself. Neither a fault in Compose nor a Kubernetes restart automatically proves Slack delivery, identifies a bad commit or opens a PR.

### Prerequisites and build

- Install Git, Go with the toolchain in [go.mod](go.mod), Node.js 22.14+ with npm, and Docker Desktop in Linux container mode for the container labs. Use `kubectl` and `kind` for Kubernetes. Helm is only needed for the optional Chaos Mesh exercise.

- If starting from a fresh checkout, use an account with access to the private repository. Skip the clone if you already have the project.

```powershell
git clone https://github.com/shree1071/fulcrum-workbench.git
Set-Location fulcrum-workbench
```

```powershell
git status --short
go version
node --version
npm.cmd --version
$env:GOMAXPROCS = '2'
npm.cmd --prefix ui ci
npm.cmd --prefix ui run build
go build -p 1 -o "$env:TEMP\fulcrum.exe" ./cmd/fulcrum
```

Stop on a nonzero exit code. The UI build writes `ui/dist`. The Go executable in the temporary directory serves those files. On Windows, stop an older process using that executable before rebuilding.

**Local workbench.** The server automatically loads `.env` from its working directory. For a model-free smoke test, use a terminal without inherited integration credentials and run from a fresh temporary directory. The build stays in the repository.

```powershell
$uiDir = (Resolve-Path ui/dist).Path
$labDir = Join-Path $env:TEMP ("fulcrum-lab-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $labDir | Out-Null
Push-Location $labDir
try {
    & "$env:TEMP\fulcrum.exe" workbench -offline -addr 127.0.0.1:8083 -ui-dir $uiDir
} finally {
    Pop-Location
}
```

Open [the operator UI](http://127.0.0.1:8083/) and check the API from another terminal. This direct mode is for isolated local development; the Clerk-protected demo uses port 8080 as its public entry point.

```powershell
curl.exe -sS -o NUL -w "Workbench HTTP %{http_code}\n" http://127.0.0.1:8083/api/state
```

Expect HTTP 200. The `-offline` flag controls the model. Keep credentials out of the process when testing without external writes. Keep this operator endpoint on loopback. Stop it with **Ctrl+C** before running the live launcher on the same port.

**Test the incident inbox without a live alert.** Only use this on the isolated workbench above. The POST creates a local investigation. A workbench configured for Slack can send a real notification even with the model offline.

```powershell
$api = 'http://127.0.0.1:8083/api'
$body = @{
    alert_name  = 'LocalCheckoutReview'
    namespace   = 'boutique'
    workload    = 'paymentservice'
    prompt      = 'Offline test only. Review payment readiness and flag missing evidence.'
    force_offline = $true
} | ConvertTo-Json

$incident = Invoke-RestMethod -Method Post -Uri "$api/incidents/trigger" -ContentType 'application/json' -Body $body
(Invoke-RestMethod "$api/incidents").incidents |
    Where-Object { $_.id -eq $incident.id } |
    Select-Object id, alert_name, workload, status, mode
```

Expect an accepted request and a matching incident ID with mode `offline_replay`. The investigation runs asynchronously. Refresh **Incidents**, open the matching row and choose **Research issue**. This tests the handoff to chat independently of Kubernetes alert detection.

### Account UI and guided walkthrough

```powershell
npm.cmd --prefix ui run accounts:build
npm.cmd --prefix ui run accounts:test
npm.cmd --prefix ui run accounts
```

Open [the landing page](http://127.0.0.1:8080/). This is the only public Fulcrum entry point; port 8083 is an internal loopback backend. See [account setup](ui/ACCOUNTS.md) for Clerk, local SQLite storage, the operator backend and Supabase sync. Clerk Organizations are optional, so personal accounts still work; the account control can create or switch organizations and open member management. The Reports page stores uploaded PDFs and generated incident postmortems in a private, RLS-protected Supabase bucket. No local Supabase stack is required for this walkthrough. Keep environment files, database files, tokens and private keys outside Git.

1. Choose **Explore demo → Service Graph → Import repository**. Paste `https://github.com/shree1071/online-boutique-chaos` and select **Build graph**. Alternatively, use **Choose folder** on a local checkout.

2. Inspect **Graph inputs**, **GitHub coverage** and **Repository topology**. Select a service and trace its callers and dependencies. Compare the declared nodes with the services that have measurements. An unmatched service has unknown health.

3. Return to the Boutique view and use the sandbox outage control. Open **Incidents**, select the frontend alert and expand **Infrastructure Knowledge Graph**. Follow the path through checkout to payment. Compare the captured path with the current map.

4. Open **Slack preview → Research in Lory**. Check that the chat carries the service, evidence and revision. Open the report beside the chat. A live AI answer requires a configured model. Graph construction and navigation work without model calls.

5. Review **Preview fix PR** and the proposed diff. **Merge sample PR** updates the sandbox. Check recovery and reopen the earlier incident to compare the captured evidence. Reloading resets the in-memory scenario. These actions do not post to Slack or change GitHub.

See the [documentation index](docs/README.md), [API reference](docs/API_REFERENCE.md), [graph walkthrough](docs/SERVICE_GRAPH.md), [data freshness](docs/GRAPH_FRESHNESS.md) and [query skills](docs/QUERY_SKILLS.md) for the underlying behavior.

### Docker Compose checkout test

This is a separate, smaller application. A real HTTP request goes from the storefront on port 3000 to the checkout API on 4000 and then Redis on 6379. The test enables a controlled error in the checkout API. It does not exercise Kubernetes.

Start Docker Desktop, wait until the server responds and validate the [Compose file](demo-ecommerce/docker-compose.yml).

```powershell
docker version
docker info --format '{{.OSType}}'
$compose = 'demo-ecommerce/docker-compose.yml'
docker compose -f $compose config --quiet
docker compose -f $compose up -d --build --wait
docker compose -f $compose ps
docker exec fulcrum-redis redis-cli ping
Invoke-RestMethod http://127.0.0.1:3000/api/health
Invoke-RestMethod http://127.0.0.1:3000/api/products
curl.exe -i -X POST http://127.0.0.1:3000/api/checkout
```

Look for `linux`, three running containers, Redis `PONG`, a product list and HTTP 200 on checkout. Use the **same shell** for the rest of this lab. The checkout request writes a test order to local Redis.

```powershell
$fault = 'http://127.0.0.1:4000/admin/fault'
try {
    Invoke-RestMethod -Method Post -Uri $fault -ContentType 'application/json' -Body '{"mode":"http_500"}' -ErrorAction Stop
    curl.exe -i http://127.0.0.1:3000/api/health
    curl.exe -i -X POST http://127.0.0.1:3000/api/checkout
    Invoke-RestMethod http://127.0.0.1:4000/admin/logs
    docker compose -f $compose logs --tail 30
} finally {
    Invoke-RestMethod -Method Post -Uri $fault -ContentType 'application/json' -Body '{"mode":"healthy"}'
}
curl.exe -i http://127.0.0.1:3000/api/health
curl.exe -i -X POST http://127.0.0.1:3000/api/checkout
```

**Pass criteria** are HTTP 503 on health and 500 on checkout during the fault, a corresponding checkout error in the logs, then two HTTP 200 responses after reset. If interrupted, run the `healthy` call again. Capture the output before stopping the lab.

```powershell
docker compose -f demo-ecommerce/docker-compose.yml down
```

This removes the lab containers and network. Treat Redis test data as disposable. Leave unrelated Docker projects running.

### Kubernetes on Docker Desktop

Docker Desktop supplies the container engine. **kind** runs the Kubernetes node as a Docker container. You do not have to enable a second Kubernetes cluster in Docker Desktop. The commands below explicitly target `kind-fulcrum-test`. Use a disposable local lab for writes. Do not substitute a shared or production context.

```powershell
docker info --format '{{.ServerVersion}}'
kind version
kubectl version --client
kind get clusters
kubectl config get-contexts
```

Only if `fulcrum-test` is absent and Docker is healthy, create it once.

```powershell
kind create cluster --name fulcrum-test --wait 180s
```

For a new or existing cluster, wait for the API and the node before installing anything.

```powershell
kubectl --context kind-fulcrum-test --request-timeout=15s get --raw=/readyz
kubectl --context kind-fulcrum-test get nodes
kubectl --context kind-fulcrum-test get namespaces
kubectl --context kind-fulcrum-test -n boutique get deployments,pods,services
```

Expect `ok` and a `Ready` node. A missing `boutique` namespace is normal on a new cluster. If Boutique already exists, **skip deployment** and inspect its current replica counts. Reapplying a release can overwrite local changes.

#### Install Online Boutique on a new lab

The [experiment directory](deploy/online-boutique-chaos/chaos-mesh/) is a partial mirror. Its installer expects a sibling release manifest that is absent here. Use the separate application repository. Skip the clone if that sibling folder already exists.

```powershell
git clone --depth 1 https://github.com/shree1071/online-boutique-chaos.git ../online-boutique-chaos
git -C ../online-boutique-chaos rev-parse HEAD
$manifest = '../online-boutique-chaos/release/kubernetes-manifests.yaml'
if (!(Test-Path $manifest)) { throw 'Missing Online Boutique release manifest' }
kubectl --context kind-fulcrum-test create namespace boutique
kubectl --context kind-fulcrum-test -n boutique apply --dry-run=server -f $manifest
```

Review the release, container image references and dry run. If the namespace exists, skip its creation. After a successful dry run, apply the manifest.

```powershell
kubectl --context kind-fulcrum-test -n boutique apply -f $manifest
kubectl --context kind-fulcrum-test -n boutique get deployments -o wide
kubectl --context kind-fulcrum-test -n boutique get pods
```

On a memory-constrained **fresh lab** you can pause nonessential workloads for graph testing. This reduces functionality, including recommendations, ads, order emails and generated traffic. Skip this if you need the full purchase flow.

```powershell
kubectl --context kind-fulcrum-test -n boutique scale deployment adservice emailservice loadgenerator recommendationservice --replicas=0
```

Restore these deployments to their original replica counts when required. A desired count of zero is intentional here. A desired count of one with zero ready replicas needs investigation.

If all four started at one replica, restore the full lab with `kubectl --context kind-fulcrum-test -n boutique scale deployment adservice emailservice loadgenerator recommendationservice --replicas=1`.

```powershell
kubectl --context kind-fulcrum-test -n boutique rollout status deployment/frontend --timeout=180s
kubectl --context kind-fulcrum-test -n boutique rollout status deployment/paymentservice --timeout=180s
kubectl --context kind-fulcrum-test -n boutique get events --sort-by=.metadata.creationTimestamp | Select-Object -Last 12
kubectl --context kind-fulcrum-test -n boutique port-forward --address 127.0.0.1 svc/frontend 8081:80
```

Leave the forward running. Open [Online Boutique](http://127.0.0.1:8081/) and browse a product. In another terminal, run `curl.exe -sS -o NUL -w "Store HTTP %{http_code}\n" http://127.0.0.1:8081/`. Expect 200. A homepage request does not test payment. For a checkout test use only lab data and the full set of required workloads.

#### Add Prometheus and Grafana

Check `kubectl --context kind-fulcrum-test -n monitoring get deployments,svc` first. If the stack already exists, reuse it. On a new lab review the [monitoring manifests](deploy/online-boutique-observability/) before applying them. The first one creates the namespace and cluster-wide read permissions. Skip this section if you only need Kubernetes readiness.

```powershell
$obs = 'deploy/online-boutique-observability'
kubectl --context kind-fulcrum-test apply -f "$obs/01-rbac-and-ksm.yaml"
kubectl --context kind-fulcrum-test apply -f "$obs/02-prometheus.yaml"
kubectl --context kind-fulcrum-test apply -f "$obs/03-grafana.yaml"
kubectl --context kind-fulcrum-test -n monitoring get pods,svc
kubectl --context kind-fulcrum-test -n monitoring rollout status deployment/prometheus --timeout=180s
kubectl --context kind-fulcrum-test -n monitoring rollout status deployment/grafana --timeout=180s
```

**Existing low-memory setup.** If Prometheus and Grafana are already installed but both show `0/0`, their Services have no backend pods. Record the starting counts. Only for this case, when ready to collect metrics, run the following instead of reinstalling the manifests.

```powershell
kubectl --context kind-fulcrum-test -n monitoring scale deployment prometheus grafana --replicas=1
kubectl --context kind-fulcrum-test -n monitoring rollout status deployment/prometheus --timeout=180s
kubectl --context kind-fulcrum-test -n monitoring rollout status deployment/grafana --timeout=180s
```

Run each forward in its **own terminal**. Grafana uses local port 3001 so it can coexist with the storefront port.

```powershell
kubectl --context kind-fulcrum-test -n monitoring port-forward --address 127.0.0.1 svc/prometheus 9090:9090
```

```powershell
kubectl --context kind-fulcrum-test -n monitoring port-forward --address 127.0.0.1 svc/grafana 3001:3000
```

```powershell
Invoke-RestMethod http://127.0.0.1:9090/-/ready
Invoke-RestMethod http://127.0.0.1:3001/api/health
$q = [uri]::EscapeDataString('kube_deployment_status_replicas_available{namespace="boutique",deployment="paymentservice"}')
$r = Invoke-RestMethod "http://127.0.0.1:9090/api/v1/query?query=$q"
$r.data.result | ConvertTo-Json -Depth 6
```

Compare the sample timestamp and value with the deployment's **AVAILABLE** count. Check [Prometheus targets](http://127.0.0.1:9090/targets) if there is no series after two scrape intervals. In [Grafana](http://127.0.0.1:3001/), open the provisioned dashboard or run the same query in Explore against Prometheus. Grafana is a view of the metrics. This stack does not install Loki. Use `kubectl logs` for pod logs unless you have connected a separate log backend.

#### Replicate Local Grafana Alerting Rules & Webhook (Any Laptop)

To run **zero-token Grafana Unified Alerting → Fulcrum Webhook correlation** on a friend's laptop (using native Windows Prometheus + Grafana `11.x` so Docker RAM stays low):

1. **Provision the Prometheus datasource** at `<grafana-home>\conf\provisioning\datasources\prometheus.yml`:

   ```yaml
   apiVersion: 1
   datasources:
     - name: Prometheus
       uid: prometheus
       type: prometheus
       access: proxy
       url: http://127.0.0.1:9090
       isDefault: true
       editable: true
       jsonData:
         timeInterval: 15s
         httpMethod: POST
   ```

2. **Provision the Fulcrum webhook contact point, notification policy, and all 5 alert rules** at `<grafana-home>\conf\provisioning\alerting\fulcrum-webhook.yml`:

   ```yaml
   apiVersion: 1

   contactPoints:
     - orgId: 1
       name: fulcrum-webhook
       receivers:
         - uid: fulcrum-webhook-receiver
           type: webhook
           disableResolveMessage: false
           settings:
             url: http://127.0.0.1:8080/api/webhooks/grafana
             httpMethod: POST

   policies:
     - orgId: 1
       receiver: fulcrum-webhook
       group_by: ['alertname', 'namespace', 'deployment']
       group_wait: 10s
       group_interval: 30s
       repeat_interval: 5m

   groups:
     - orgId: 1
       name: online-boutique-alerts
       folder: Online Boutique
       interval: 30s
       rules:
         - uid: boutique-deploy-unavail
           title: BoutiqueDeploymentUnavailable
           condition: C
           for: 15s
           noDataState: OK
           execErrState: OK
           labels: { alertname: BoutiqueDeploymentUnavailable, namespace: boutique, severity: critical }
           annotations: { summary: "Online Boutique deployment has unavailable replicas" }
           data:
             - refId: A
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: prometheus
               model:
                 expr: sum by (deployment) (kube_deployment_status_replicas_unavailable{namespace="boutique"})
                 instant: true
                 refId: A
             - refId: B
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: __expr__
               model: { type: reduce, expression: A, reducer: last, refId: B }
             - refId: C
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: __expr__
               model:
                 type: threshold
                 expression: B
                 conditions: [{ evaluator: { params: [0], type: gt } }]
                 refId: C

         - uid: boutique-pod-not-ready
           title: BoutiquePodNotReady
           condition: C
           for: 20s
           noDataState: OK
           execErrState: OK
           labels: { alertname: BoutiquePodNotReady, namespace: boutique, severity: critical }
           annotations: { summary: "One or more containers in boutique are not ready" }
           data:
             - refId: A
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: prometheus
               model:
                 expr: sum by (pod) (kube_pod_container_status_ready{namespace="boutique"} == bool 0)
                 instant: true
                 refId: A
             - refId: B
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: __expr__
               model: { type: reduce, expression: A, reducer: last, refId: B }
             - refId: C
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: __expr__
               model:
                 type: threshold
                 expression: B
                 conditions: [{ evaluator: { params: [0], type: gt } }]
                 refId: C

         - uid: boutique-pod-restarts
           title: BoutiquePodRestarts
           condition: C
           for: 0s
           noDataState: OK
           execErrState: OK
           labels: { alertname: BoutiquePodRestarts, namespace: boutique, severity: high }
           annotations: { summary: "Container restarts detected in boutique over last 5m" }
           data:
             - refId: A
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: prometheus
               model:
                 expr: sum by (pod) (increase(kube_pod_container_status_restarts_total{namespace="boutique"}[5m]))
                 instant: true
                 refId: A
             - refId: B
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: __expr__
               model: { type: reduce, expression: A, reducer: last, refId: B }
             - refId: C
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: __expr__
               model:
                 type: threshold
                 expression: B
                 conditions: [{ evaluator: { params: [0], type: gt } }]
                 refId: C

         - uid: boutique-high-cpu
           title: BoutiqueHighCPU
           condition: C
           for: 30s
           noDataState: OK
           execErrState: OK
           labels: { alertname: BoutiqueHighCPU, namespace: boutique, severity: high }
           annotations: { summary: "Pod CPU usage exceeded 0.25 cores in boutique" }
           data:
             - refId: A
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: prometheus
               model:
                 expr: sum by (pod) (rate(container_cpu_usage_seconds_total{container!="",container!="POD",namespace="boutique"}[2m]))
                 instant: true
                 refId: A
             - refId: B
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: __expr__
               model: { type: reduce, expression: A, reducer: last, refId: B }
             - refId: C
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: __expr__
               model:
                 type: threshold
                 expression: B
                 conditions: [{ evaluator: { params: [0.25], type: gt } }]
                 refId: C

         - uid: boutique-high-memory
           title: BoutiqueHighMemory
           condition: C
           for: 30s
           noDataState: OK
           execErrState: OK
           labels: { alertname: BoutiqueHighMemory, namespace: boutique, severity: medium }
           annotations: { summary: "Pod working-set memory exceeded 256 MiB in boutique" }
           data:
             - refId: A
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: prometheus
               model:
                 expr: sum by (pod) (container_memory_working_set_bytes{container!="",container!="POD",namespace="boutique"})
                 instant: true
                 refId: A
             - refId: B
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: __expr__
               model: { type: reduce, expression: A, reducer: last, refId: B }
             - refId: C
               relativeTimeRange: { from: 300, to: 0 }
               datasourceUid: __expr__
               model:
                 type: threshold
                 expression: B
                 conditions: [{ evaluator: { params: [268435456], type: gt } }]
                 refId: C
   ```

3. **Start lean Prometheus `:9090`), Grafana `:3001`), and `kubectl proxy` `:8001`)** (each in its own terminal):

   ```powershell
   # Terminal 1 — kubectl proxy
   kubectl proxy --address=127.0.0.1 --port=8001

   # Terminal 2 — lean native Prometheus (~73 MB RAM)
   $env:GOMEMLIMIT = '96MiB'; $env:GOGC = '75'
   .\prometheus.exe --config.file=prometheus-boutique.yml --storage.tsdb.path=data `
     --storage.tsdb.retention.time=6h --storage.tsdb.retention.size=256MB `
     --web.listen-address=127.0.0.1:9090 --web.enable-lifecycle

   # Terminal 3 — native Grafana 11.x (~66 MB RAM, loads alerting YAML on boot)
   .\bin\grafana-server.exe --homepath . --config .\conf\custom.ini
   ```

4. **Set environment variables & start the Go backend `:8083`, ~80 MB RAM)** — never commit secrets to Git:

   ```powershell
   $env:GOMEMLIMIT = '96MiB'; $env:GOGC = '75'
   $env:GEMINI_API_KEY        = '<your-gemini-key>'
   # Optional Slack Socket Mode (alerts + thread replies + PR open/merge in Slack)
   $env:SLACK_BOT_TOKEN       = '<xoxb-...>'
   $env:SLACK_APP_TOKEN       = '<xapp-...>'
   $env:SLACK_CHANNEL         = '<channel-id>'
   # GitHub App auth so PRs open as app/fulcrum-sre (not your personal account)
   $env:GITHUB_APP_ID         = '<your-app-id>'
   $env:GITHUB_PRIVATE_KEY_PATH = '<path-to-private-key.pem>'
   $env:GITHUB_REPO           = 'shree1071/online-boutique-chaos'
   $env:GITHUB_BASE_BRANCH    = 'main'
   # Live Kubernetes + Observability
   $env:FULCRUM_GRAPH_KUBE_CONTEXT = 'kind-fulcrum-test'
   $env:FULCRUM_GRAPH_NAMESPACE    = 'boutique'
   $env:PROMETHEUS_URL        = 'http://127.0.0.1:9090'
   $env:GRAFANA_URL           = 'http://127.0.0.1:3001'
   $env:GRAFANA_DATASOURCE_UID = 'prometheus'
   & "$env:TEMP\fulcrum.exe" workbench -addr 127.0.0.1:8083 -ui-dir ui/dist -model gemini-2.5-flash
   ```

5. **Verify the complete Grafana path**

   Open [Alert Rules](http://127.0.0.1:3001/alerting/list), [Contact Points](http://127.0.0.1:3001/alerting/notifications) and [Notification Policies](http://127.0.0.1:3001/alerting/routes). Confirm that `fulcrum-webhook` points to the running Workbench and that the rules receive metrics. Follow the [two-command demo](#live-demo-for-judges) to exercise the path from Kubernetes to a listed incident.

   On single-node `kind`, check the Chaos Mesh daemon's containerd socket and controller if the experiment never injects. In the rehearsal lab the daemon used `--runtime containerd --runtime-socket-path /host-run/containerd/containerd.sock` and the controller used `ENABLE_LEADER_ELECTION=false`.

   To inspect delivery without generating an alert, use the read-only status endpoint.

   ```powershell
   (Invoke-RestMethod 'http://127.0.0.1:8083/api/webhooks/grafana/status').events |
       Select-Object -First 5 timestamp, alert_name, workload, status, action, incident_id
   ```

#### Connect the live graph

Stop the earlier 8083 backend. To test just the graph, set the following two variables in the terminal where you will start the server, then rerun the **Local workbench** block above from the repository root.

```powershell
$env:FULCRUM_GRAPH_KUBE_CONTEXT = 'kind-fulcrum-test'
$env:FULCRUM_GRAPH_NAMESPACE    = 'boutique'
```

Alternatively, for model-backed investigation, supply `GEMINI_API_KEY` privately in the server process and start the [live launcher](hack/live-workbench.ps1) **instead**. Omit the URL flags for any monitoring services you did not start.

```powershell
.\hack\live-workbench.ps1 -Context kind-fulcrum-test -Namespace boutique -PrometheusUrl http://127.0.0.1:9090 -GrafanaUrl http://127.0.0.1:3001 -Address 127.0.0.1:8083
```

In a second terminal verify the data path.

```powershell
$view = Invoke-RestMethod http://127.0.0.1:8083/api/graph/cluster
$view.graph.nodes | Select-Object -First 5
$view.snapshot.health | ConvertTo-Json -Depth 4
kubectl --context kind-fulcrum-test -n boutique get deployments
```

Open [Service Graph → Live cluster](http://127.0.0.1:8080/?workspace=graph&view=cluster) in the Clerk-protected UI. Compare names, ready counts and collection times. Select payment and trace callers back through checkout to the frontend. Dependency edges indicate possible impact. Confirm actual customer impact with HTTP requests, logs and metrics. A deployment may be healthy while a particular request fails.

#### Optional controlled failure with Chaos Mesh

Only use a disposable `kind-fulcrum-test` cluster. This exercise **kills all matching payment pods**. It can interrupt checkout. Skip it if the cluster is already unhealthy or anyone else relies on it. First review the [PodChaos selector](deploy/online-boutique-chaos/chaos-mesh/experiments/01-payment-pod-kill.yaml) and record the initial pod UID and desired replica count.

```powershell
kubectl --context kind-fulcrum-test get crd podchaos.chaos-mesh.org
kubectl --context kind-fulcrum-test -n chaos-mesh get pods
kubectl --context kind-fulcrum-test -n boutique get pods -l app=paymentservice -o custom-columns='POD:.metadata.name,UID:.metadata.uid,PHASE:.status.phase'
kubectl --context kind-fulcrum-test -n boutique get deployment paymentservice
```

If Chaos Mesh is absent, install it only on this disposable kind node. The daemon requires privileged node access. The chart version below matches the repository's experiment installer.

```powershell
helm repo add chaos-mesh https://charts.chaos-mesh.org
helm repo update chaos-mesh
helm upgrade --install chaos-mesh chaos-mesh/chaos-mesh --kube-context kind-fulcrum-test -n chaos-mesh --create-namespace --version 2.7.0 --set chaosDaemon.runtime=containerd --set chaosDaemon.socketPath=/run/containerd/containerd.sock --wait --timeout 5m
```

Start a watch in a separate terminal before the experiment. Keep the live graph open and make a test checkout during the interruption if you want HTTP evidence.

```powershell
kubectl --context kind-fulcrum-test -n boutique get pods -l app=paymentservice -w
```

Run the following once. Using `create` prevents overwriting an existing experiment. If creation fails, inspect the existing resource before taking further action.

```powershell
$experiment = 'deploy/online-boutique-chaos/chaos-mesh/experiments/01-payment-pod-kill.yaml'
kubectl --context kind-fulcrum-test -n boutique create -f $experiment
if ($LASTEXITCODE -ne 0) { throw 'Could not create the payment experiment' }
try {
    Start-Sleep -Seconds 10
    kubectl --context kind-fulcrum-test -n boutique describe podchaos online-boutique-payment-pod-kill
    kubectl --context kind-fulcrum-test -n boutique get events --sort-by=.metadata.creationTimestamp | Select-Object -Last 15
} finally {
    kubectl --context kind-fulcrum-test -n boutique delete -f $experiment --ignore-not-found
}
kubectl --context kind-fulcrum-test -n boutique rollout status deployment/paymentservice --timeout=180s
kubectl --context kind-fulcrum-test -n boutique get pods -l app=paymentservice -o custom-columns='POD:.metadata.name,UID:.metadata.uid,PHASE:.status.phase'
kubectl --context kind-fulcrum-test -n boutique logs deployment/paymentservice --tail=30
```

The Deployment controller should replace the pod. Verify a new UID, restored ready count and a successful checkout. If the shell closes early, rerun the experiment deletion with the same file path. A quick restart may fall between scrapes. A new UID proves replacement, while a recorded checkout error or failed probe establishes user impact. Keep the event times and the actual results. Do not attribute a pod kill to a configuration regression.

### Slack and GitHub verification

Use a dedicated test repository, a private test channel and an operator workbench with permission to use both. Configure these values in the server environment before startup. Never put secret values into a README, screenshot or investigation message.

| Server configuration | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Model-backed investigation and reports |
| `SLACK_BOT_TOKEN`, `SLACK_CHANNEL` | Post alerts to the channel ID. Invite the bot to the channel first. |
| `SLACK_APP_TOKEN` | Enable Socket Mode and message event subscriptions for incoming thread replies. |
| `FULCRUM_WORKBENCH_URL` | Base URL for incident links. Loopback works only for a browser on the same machine. |
| `GITHUB_REPO`, `GITHUB_BASE_BRANCH` | Approved test destination in `owner/repo` form and base branch |
| `GITHUB_APP_ID`, `GITHUB_INSTALLATION_ID`, `GITHUB_PRIVATE_KEY_PATH` | GitHub App installed on that repository with contents and pull request write access. Store the private key outside the checkout. |

1. Check the selected monitoring source and alert rule. Confirm that an actual alert reached Fulcrum. Graph polling alone does not configure an alert receiver. For a separate manual delivery test, use **Incidents → New Investigation** and label it as a test.

2. Match the service, incident ID and timestamp in **Incidents** with the Slack root message. Save the permalink. Open the incident link and compare its graph with the captured evidence.

3. Reply in the Slack thread, then check the linked thread in Lory. Use **Send to Slack** for the return trip and confirm a single reply under the same root. **Add local note** stays local. A webhook-only notification cannot verify two-way sync.

4. Choose **Research issue**, inspect citations and check the proposed change against the actual revision. If the data only shows a pod restart, investigate further before proposing a code fix.

5. For a known, reproducible code defect, review the destination, branch and diff. Only approve PR creation in an authorized test repository. Confirm the returned PR URL, changed files, base branch and CI checks in GitHub. Do not merge just to prove creation. Close the test PR after review if appropriate.

**Example for a read-only demo.** [Online Boutique PR #6](https://github.com/shree1071/online-boutique-chaos/pull/6/files) shows an earlier payment configuration fix and incident notes. It changed `signingProfile` from `v9-missing` to `v2-prod` and re-enabled the circuit breaker. It is a historical example. The repository import and the sandbox preview never grant write access.

### Automated checks

Run from the repository root. Use a clean shell with integration credentials unset for the offline run. On a small machine run one command at a time.

```powershell
$env:GOMAXPROCS = '2'
$env:GOFLAGS    = '-p=1'
go build ./...
go vet ./...
go test ./...
gofmt -l .
go test ./internal/uiapi -run Graph -count=1
go test ./internal/uiapi -run 'Slack|SendIncident.*PR|IncidentByThread' -count=1
npm.cmd --prefix ui run build
npm.cmd --prefix ui run accounts:test
Push-Location ui
try {
    node --experimental-strip-types --test --test-concurrency=1 *.test.mjs
} finally {
    Pop-Location
}
.\hack\eval-compare.ps1 -Offline
```

Expect zero exit codes, no paths from `gofmt -l .`, and no failed tests. Check the evaluation report in `eval/reports/workbench-compare.json`. For a live model evaluation, omit `-Offline` with the server key configured. This can consume API quota. Run the repository lint wrapper from Git Bash with the CI version of golangci-lint v2 on PATH. Its toolchain selection matters.

```bash
hack/lint.sh
```

### Troubleshooting and cleanup

| Symptom | What to check |
| --- | --- |
| Docker client works but server is unavailable | Start Docker Desktop and wait for `docker info`. Use Linux containers. Check for port conflicts before starting Compose. |
| kind returns a timeout | Check `docker ps`, then retry the API readiness check. Pause other builds and container labs. A running control-plane container alone does not establish Kubernetes readiness. |
| Pods stay Pending or restart | Use `kubectl --context kind-fulcrum-test -n boutique describe pod POD_NAME` and `kubectl --context kind-fulcrum-test -n boutique logs POD_NAME --previous`. Look for scheduling, memory, image and probe failures. |
| Live graph is unavailable or stale | Check `kubectl` on the workbench host, both graph environment variables and the namespace. Restart the server after configuration changes. Confirm that the graph API returns fresh data. |
| Metrics are empty | Restart the port forwards if a pod changed. Inspect Prometheus targets and time range. Missing data is unknown, not zero traffic. |
| Slack has no message or reply | Check server logs, channel membership, delivery status, Socket Mode and subscriptions. A sandbox preview has no external permalink. |
| No PR appears | Check the selected account, GitHub App installation, repository permissions, base branch, actual diff and human approval. |

Stop port forwards, watches and servers with **Ctrl+C**. Remove only the experiment you created. Shut down Compose with the lab-specific `down` command above.

If both monitoring deployments originally had zero replicas and you enabled them for this test, save any evidence first. Scaling down can discard temporary monitoring data. Restore the original state with `kubectl --context kind-fulcrum-test -n monitoring scale deployment prometheus grafana --replicas=0`.

Keep a pre-existing cluster intact. **Only if you created a disposable cluster exclusively for this test**, `kind delete cluster --name fulcrum-test` removes that entire cluster, including its workloads and local monitoring history.

---

## License

[Apache-2.0](LICENSE)
