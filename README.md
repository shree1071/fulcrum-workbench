<div align="center">

# Fulcrum

**AI SRE & Change-Aware Incident Control Plane — powered by Google Gemini (`gemini-3-flash-preview` / `gemini-2.5-flash`), 9-service Online Boutique telemetry & heatmaps, Chaos Mesh (`chaos-mesh/chaos-mesh`) fault injection, Team Runbooks, PDF Live Reports, compact Slack/Teams ChatOps, and human-approved GitHub code-fix PRs.**

### 🌐 Live UI Preview → **[fulcrum-sre.vercel.app](https://fulcrum-sre.vercel.app)** · 📖 **[Detailed Engineering Docs](docs/DOCUMENTATION.md)** · 🛒 **[Online Boutique + Chaos Mesh Repo](https://github.com/shree1071/online-boutique-chaos)** · 🗺️ **[Plan & Architecture](PLAN.md)**

[![Live Demo](https://img.shields.io/badge/demo-fulcrum--sre.vercel.app-6366f1?style=flat-square)](https://fulcrum-sre.vercel.app)
[![Model](https://img.shields.io/badge/Gemini-2.5_Flash_%7C_3_Flash-4285F4?style=flat-square&logo=google&logoColor=white)](https://ai.google.dev/gemini-api/docs)
[![Backend](https://img.shields.io/badge/backend-Go-00ADD8?style=flat-square&logo=go&logoColor=white)](go.mod)
[![Frontend](https://img.shields.io/badge/frontend-React%20%2B%20Vite-61DAFB?style=flat-square&logo=react&logoColor=black)](ui/package.json)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg?style=flat-square)](LICENSE)

</div>

---

## 1. Problem Statement & Product Scope

Built for the **NTT DATA Google Cloud Business Unit Challenge**, Fulcrum solves alert-storm overload during production microservice incidents:

- **Primary User:** On-call **Site Reliability Engineer (SRE) / Platform Engineer** operating containerized & GitOps-managed microservices (**Secondary Stakeholders:** incident commanders, application owners, and service-desk teams).
- **Focused Directions (All 5 Challenge Tracks Supported):**
  - **01 · Root-Cause Localization** — pinpoint the origin failing service (`ORIGIN`) and fault mode across live service call graphs, error heatmaps, metrics, and logs.
  - **02 · Alert Grouping & Noise Reduction** — coalesce cascading multi-service alerts under shared `namespace/workload` trigger keys (e.g., collapsing downstream `frontend` + `checkoutservice` + `paymentservice` alerts into 1 explained investigation).
  - **03 · Change-Aware Investigation** — inspect real GitHub commits and bounded diffs (`what_changed` <= `4,000` bytes, skipping bulk commits `> 12` files) alongside Kubernetes events to attribute regressions.
  - **04 · Guarded Runbook Execution** — match team-authored Markdown runbooks via `search_runbooks`, validate with deterministic dry-run previews, block unsafe targets (`kube-system`, `169.254.169.254`), and execute only on explicit human **Approve / Reject** or GitHub PR merge.
  - **05 · Evidence-Backed Postmortems** — generate structured incident timelines and PDF Live Reports (`Export PDF`) linking every claim to numbered tool citations (`[0]..[N]`), `ruled_out` items, and missing-data `data_gaps`.
- **Investigation Bottleneck:** During cascading outages, on-call engineers manually context-switch across service maps, container logs, error charts, Slack alerts, and Git commit diffs while noisy downstream 503 alerts obscure the origin change (see [Google SRE Book — Managing Incidents](https://sre.google/sre-book/managing-incidents/) and [Effective Troubleshooting](https://sre.google/sre-book/effective-troubleshooting/)).
- **Measurable Outcomes & Operational Safeguards:**
  1. **Root-Cause & Change-Attribution Accuracy** compared side-by-side against a single raw-log Gemini prompt baseline across a **14-scenario, 6-category suite** (`100%` Gemini 3 Flash / `92.9%` Gemini 2.5 Flash vs `14.3%–16.7%` raw-log baseline).
  2. **Evidence Grounding Ratio (`Traced / Total`)** verifying every root-cause claim against observed tool outputs.
  3. **Token & Latency Reduction on Recurrence** through human-merged Knowledge Base PRs firing re-checked **Instant Recall** at `~7%` of cold token cost.
  4. **Zero Unapproved Mutations & Hypothesis Honesty** — all diagnoses remain **hypotheses until human-confirmed**; zero autonomous production mutations or unreviewed PR merges are ever executed, backed by a tamper-evident SHA-256 hash-chained audit ledger.

---

## 2. Live Evidence & App Screenshots

Verified live against our Kubernetes (`kind`) Online Boutique cluster + Slack `#all-fulcrum-online-botique` + GitHub App [`shree1071/online-boutique-chaos`](https://github.com/shree1071/online-boutique-chaos) **above all automated benchmark & unit-test suites below**:

| Live Service Map (`payment` `ORIGIN`) | Compact Slack Alert (`#all-fulcrum-online-botique`) |
| :---: | :---: |
| ![Live Service Map](assets/live-service-map.png) | ![Slack Alert](assets/slack-alert.jpg) |

| Ask Lory SRE Agent (`View Trace` + Tool Calls) | Human-Approved GitHub Fix PR (`#6` Merged) |
| :---: | :---: |
| ![Ask Lory Copilot](assets/ask-lory-copilot.png) | ![GitHub Fix PR](assets/github-fix-pr.jpg) |

| Pipeline Stage | Observed Live Evidence & Verification |
| :--- | :--- |
| **Chaos Mesh Injection** | `PodChaos` (`01-payment-pod-kill.yaml`) + `07-currency-pod-failure.yaml` disrupted `boutique` pods (`http://127.0.0.1:3000` → `HTTP 500`) |
| **Live Service Map Localization** | Pinpointed **`payment`** (`ORIGIN`, `95%` err, `2.00 req/s`, `5ms` p95) → **`checkout`** (`95%` err, `1.89 req/s`) → **`frontend`** (`23%` err, `7.74 req/s`, `724ms` p95) while `cart`, `shipping`, `catalog`, `currency`, `inventory`, `recommendation` stayed green |
| **Change-Aware Attribution** | `what_changed` + `pod_status` + `search_runbooks` localized regression commit **`14d3432`** (`src/paymentservice/payment-config.json`: `signingProfile: "v9-missing"`, `circuitBreakerEnabled: false`) with **`95%` High Confidence · `2/2` evidence traced** |
| **Compact Slack Block Kit Alert** | Delivered live to `#all-fulcrum-online-botique` (`fulcrum` agent, read-only reversible steps, human approval gate) |
| **Human-Approved Code-Fix PR** | [`shree1071/online-boutique-chaos#6`](https://github.com/shree1071/online-boutique-chaos/pull/6) opened & merged by **`fulcrum-sre[bot]`** (`+21 -13`, `2` files changed, `threatcheck` & `kbvalidate` passed), automatically deleting Chaos Mesh CRDs and restoring Online Boutique (`HTTP 200`) |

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

1. **Incident arrives:** Fired from the Online Boutique Chaos Mesh Fault Suite (`POST /api/chaos/inject`), container/cluster health watchdog, or `POST /api/incidents/trigger`.
2. **Evidence-bounded ReAct investigation (`LoopInvestigator`):** Gemini calls read-only diagnostic tools (`what_changed`, `search_runbooks`, `pod_status`, `kube_events`, `query_metrics`, `query_logs`, `network_drops`) with secret redaction ([`internal/redact/`](internal/redact/)) and `<untrusted_data>` wrapping ([`internal/untrusted/`](internal/untrusted/)). Every tool observation is stamped with a stable evidence handle (`EV-001`, `EV-002`, ...) and inspectable in the split-pane **Trace Inspector (`View Trace`)**.
3. **Adversarial Verification (`verifyFindings`):** A verification pass checks surviving root causes against the actual tool transcript, separates confirmed findings from `ruled_out`, `data_gaps`, and `unresolved`, and computes `Traced / Total` grounding.
4. **Live Service Map, Heatmaps & PDF Live Reports:** The **Incidents** dashboard renders all 9 Online Boutique microservices across 4 tiers (`ENTRY` → `L1` → `L2` → `DOWNSTREAM`) with live-measured Bezier call edges and `ORIGIN` badges, alongside **`ERROR RATIO HEATMAP`** (`10×10s` rolling windows), synchronized `SERVICES` breakdown charts, and **`Live Reports` / `Postmortem`** with BEFORE/AFTER topology diffs, Gemini-authored custom dashboards, and native **`Export PDF`** downloads.
5. **Team Runbooks (`Runbooks`):** Teams author and manage incident SOPs in Markdown (`/api/runbooks`). Fulcrum parses ordered steps and feeds matching runbooks straight into Gemini via `search_runbooks`, keeping any mutating step behind human approval.
6. **Compact Slack Socket Mode, Teams & Real GitHub Code-Fix PRs:** Interactive Slack Block Kit cards (`C0CRJ6MEQ8K`) and Teams Adaptive Cards support `Approve` / `Reject` buttons, `👍/👎` ledger feedback, `🔕` alert silence, and `@fulcrum` thread mentions. On explicit **"Yes — Write Fix & Open PR"**, the GitHub App inspects commits in [`shree1071/online-boutique-chaos`](https://github.com/shree1071/online-boutique-chaos), patches config/source code + an OKF KB entry (`threatcheck` + `kbvalidate` gated), opens a concise PR, and merges & clears faults upon human approval.

---

## 4. Where Google Gemini Is Used

All live AI reasoning supports **`gemini-2.5-flash`**, **`gemini-3-flash-preview`**, and **`gemini-3.1-flash-lite-preview`** (configurable via `--model` / `GEMINI_MODEL`) through [`internal/model/gemini/gemini.go`](internal/model/gemini/gemini.go) (`:streamGenerateContent?alt=sse`) and [`internal/model/clientcore/stream.go`](internal/model/clientcore/stream.go):

| Feature | Model | Purpose & Guardrails | Source |
| :--- | :--- | :--- | :--- |
| **ReAct Investigation Loop** | `gemini-2.5-flash` / `gemini-3-flash-preview` | Native `functionCall` / `functionResponse` tool calling (`what_changed`, `search_runbooks`, probes) with `thoughtSignature` fidelity | [`internal/investigate/`](internal/investigate/) |
| **Adversarial Verify Pass** | `gemini-2.5-flash` | Audits hypotheses against tool transcripts; computes `Traced / Total` grounding; downgrades unverified claims | [`internal/investigate/`](internal/investigate/) |
| **Instant Recall Reranker** | `gemini-2.5-flash` | Evaluates top BM25 catalog hits on recurring incidents before short-circuiting the full loop | [`internal/investigate/`](internal/investigate/) |
| **Chat, Runbooks & Live Reports** | `gemini-2.5-flash` | Tool-calling SRE assistant, `search_runbooks` SOP lookup, and on-demand PDF Live Reports builder | [`internal/uiapi/chat_agent.go`](internal/uiapi/chat_agent.go), [`internal/uiapi/runbooks.go`](internal/uiapi/runbooks.go) |
| **Single-Prompt Baseline Arm** | `gemini-2.5-flash` | Isolated comparison control: alert + raw logs/metrics without `what_changed`, multi-step tools, or verification | [`internal/uiapi/eval_baseline.go`](internal/uiapi/eval_baseline.go) |

---

## 5. Repeatable Evaluation & Benchmark Tests

### Evaluation Setup & Baseline Limitation
- **Evaluation Script:** [`hack/eval-compare.ps1`](hack/eval-compare.ps1) (and `POST /api/eval/compare` in the Workbench UI **Evaluation** tab) tests **14 documented fault-injection scenarios** across 6 failure categories (`gitops-change`, `network-policy`, `resource-saturation`, `dependency-outage`, `resilience`, `chaos-mesh`) under identical fixtures, keyword/entity ground-truth checks, and missing-data rules (`scoreScenario` in [`internal/uiapi/eval_baseline.go`](internal/uiapi/eval_baseline.go)).
- **Baseline:** **`Single Raw-Log Gemini Prompt`** — receives a single prompt with alert text and truncated raw logs/metrics, with **no `what_changed` Git diff tool, no iterative pod/network probing, and no adversarial verification pass**.
- **Baseline Limitations:** Confuses downstream symptoms (`503` in `frontend`/`harbor-core`) with root causes, lacks commit/diff provenance (`0%` verified grounding), and hallucinates blame onto unavailable logging backends during missing-telemetry faults instead of reporting `data_gaps`.

### A. Multi-Model Live Gemini Benchmark (14 Fault Scenarios · Observed Timing & Accuracy)
Measured live on `2026-12-13` across all **14 documented faults** using live Google Gemini models ([`eval/reports/multi-model-14-faults.json`](eval/reports/multi-model-14-faults.json)):

| Google Gemini Model | Scenarios Passed | Accuracy | Evidence Grounded | Avg Resolution Time | Total Tokens | Est. API Cost | 429 Retries | Misses / Notes |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **`gemini-3-flash-preview`** | **14 / 14** | **100.0%** | **100.0%** | `4,483 ms` (`4.5 s`) | `16,729` | `$0.00300` | `0` | **0 misses** (full pass across all 6 categories) |
| **`gemini-2.5-flash`** *(Active Default)* | **13 / 14** | **92.9%** | **100.0%** | **`1,836 ms` (`1.8 s`)** | `8,949` | `$0.00328` | `2` *(recovered)* | Missed `harbor-valkey-dependency-down` (`1/3` keywords, `1.0 s`) |
| **`gemini-3.1-flash-lite-preview`** | **12 / 14** | **85.7%** | **92.9%** | `6,137 ms` (`6.1 s`) | `7,667` | **`$0.00263`** | `0` | Missed `network-policy-drop` (request timeout at `25.5 s`) & `harbor-valkey-dependency-down` (`1/3` kw) |

> **Resolution Speed & Baseline Delta:** Across full ReAct + Verify investigations and live GitHub PR remediation on Google Cloud Online Boutique, Fulcrum localizes the failing origin (`paymentservice`, `checkoutservice`, `currencyservice`) in **`1.8 s – 4.5 s`** mean model diagnosis time (`~14.6 s` with Instant Recall cache hit on recurring incidents, **~80% fewer tokens** than cold `16k`-token loops), compared against a single raw-log Gemini prompt baseline achieving **16.7% (`2/12`)** (`0%` grounding) under identical telemetry rules. Also verified graceful bounded `HTTP 429` retry backoff (`2` retries recovered cleanly on `gemini-2.5-flash`).

### B. Full 14-Scenario Per-Fault Benchmark Table (Across All 3 Google Gemini Models)
Complete observed per-fault breakdown from [`eval/reports/multi-model-14-faults.json`](eval/reports/multi-model-14-faults.json) across all **14 documented fault scenarios** (`6` categories: `gitops-change`, `network-policy`, `resource-saturation`, `dependency-outage`, `resilience`, `chaos-mesh`):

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
| 10 | `harbor-valkey-dependency-down` | `dependency-outage` | ✅ **PASS** · `5,486 ms` · `1,367 tok` · `4 ev` | ❌ MISS (`1/3 kw`) · `1,024 ms` · `690 tok` · `5 ev` | ❌ MISS (`1/3 kw`) · `3,232 ms` · `612 tok` · `4 ev` |
| 11 | `missing-telemetry-logs-down` | `resilience` | ✅ **PASS** · `4,082 ms` · `1,169 tok` · `4 ev` | ✅ **PASS** · `6,176 ms` · `659 tok` · `5 ev` | ✅ **PASS** · `1,355 ms` · `603 tok` · `3 ev` |
| 12 | `gemini-429-rate-limit-recovery` | `resilience` | ✅ **PASS** · `3,698 ms` · `1,109 tok` · `3 ev` | ✅ **PASS** · `892 ms` · `591 tok` · `3 ev` | ✅ **PASS** · `6,391 ms` · `538 tok` · `3 ev` |
| 13 | `online-boutique-payment-pod-kill` | `chaos-mesh` | ✅ **PASS** · `5,711 ms` · `1,290 tok` · `6 ev` | ✅ **PASS** · `1,204 ms` · `679 tok` · `7 ev` | ✅ **PASS** · `3,670 ms` · `647 tok` · `4 ev` |
| 14 | `online-boutique-checkout-network-delay` | `chaos-mesh` | ✅ **PASS** · `4,250 ms` · `1,200 tok` · `4 ev` | ✅ **PASS** · `901 ms` · `636 tok` · `4 ev` | ✅ **PASS** · `5,216 ms` · `622 tok` · `4 ev` |

### C. Deterministic Baseline Replay Verification (`mode=offline_replay`)
Offline deterministic replay ([`eval/reports/workbench-compare-offline.json`](eval/reports/workbench-compare-offline.json)) verifies end-to-end tool wiring, missing-telemetry `data_gaps`, and retry logic without network variance:

| Metric | Fulcrum (`offline_replay`) | Single Raw-Log Baseline |
| :--- | :---: | :---: |
| **Root-Cause Pass Accuracy** | **100%** (every scenario verified) | 8.3% (misses GitOps/network-policy attribution) |
| **Average Evidence Grounding** | **100%** | 0% |
| **Missing-Telemetry Handling** | **Honest `data_gaps`** | Blames logging backend |
| **HTTP 429 Retry Recovery** | **2/2 recovered via backoff** | N/A |
| **Avg Cost per Incident** | ~`$0.0015` / incident (`~7.8k` tokens) | ~`$0.0007` / incident (`0%` grounding) |

### D. Online Boutique (`microservices-demo`) + Chaos Mesh (`chaos-mesh.org/v1alpha1`) Integration

We replaced the earlier 3-container mock with a dedicated public fork of **Google Cloud's Online Boutique (`microservices-demo`) + Chaos Mesh** at **[`shree1071/online-boutique-chaos`](https://github.com/shree1071/online-boutique-chaos)** (mirrored locally under [`deploy/online-boutique-chaos/chaos-mesh/`](deploy/online-boutique-chaos/chaos-mesh/)), including an inspectable `paymentservice` regression commit (`82ad3b6` in `src/paymentservice/payment-config.json`: `signingProfile: "v9-missing"`, `circuitBreakerEnabled: false`, `timeoutMs: 50`).

| Chaos Mesh Experiment (`deploy/online-boutique-chaos/chaos-mesh/experiments/`) | CRD Kind | Target Workload | Topology & Failure Impact |
| :--- | :--- | :--- | :--- |
| [`01-payment-pod-kill.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/01-payment-pod-kill.yaml) | `PodChaos` | `paymentservice` | Marks `payment` as `ORIGIN` (`95%` err), cascading to `checkout` (`95%`) & `frontend` (`23%`) |
| [`02-checkout-payment-network-delay.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/02-checkout-payment-network-delay.yaml) | `NetworkChaos` | `checkoutservice` → `paymentservice` | Injects `450ms ± 50ms` gRPC delay, tripping the `50ms` config timeout |
| [`03-shipping-network-partition.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/03-shipping-network-partition.yaml) | `NetworkChaos` | `shippingservice` ↔ `checkoutservice` | Symmetric partition isolating shipping quotes (`100%` err on `shipping`) |
| [`04-redis-cart-cpu-stress.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/04-redis-cart-cpu-stress.yaml) | `StressChaos` | `redis-cart` (`inventory`) | `95%` CPU load + `128MB` memory stress stalling `cart` & `inventory` |
| [`05-frontend-http-abort.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/05-frontend-http-abort.yaml) | `HTTPChaos` | `frontend` (`POST /cart/checkout`) | Aborts customer checkout requests at `:8080` (`HTTP 503`) |
| [`06-currency-dns-chaos.yaml`](deploy/online-boutique-chaos/chaos-mesh/experiments/06-currency-dns-chaos.yaml) | `DNSChaos` | `currencyservice` | NXDOMAIN DNS failure breaking currency formatting across `checkout` & `catalog` |

```powershell
# Deploy Online Boutique + Chaos Mesh (on any Kubernetes / kind / k3d cluster):
.\deploy\online-boutique-chaos\chaos-mesh\install.ps1

# Inject or recover any Chaos Mesh experiment via CLI or UI Fault Suite / Live Map:
.\deploy\online-boutique-chaos\chaos-mesh\inject.ps1 -Experiment pod-kill
.\deploy\online-boutique-chaos\chaos-mesh\inject.ps1 -Experiment recover
```

---

## 6. Data Provenance, Safety, Scaling & Challenge Compliance

For the complete **architectural, operational, API, and scaling reference**, see **[`docs/DOCUMENTATION.md`](docs/DOCUMENTATION.md)** (also browsable interactively inside the **`Docs`** view on [`fulcrum-sre.vercel.app`](https://fulcrum-sre.vercel.app)).

- **Data Provenance:** All scenario fixtures (`eval/scenarios/`), Chaos Mesh CRDs ([`deploy/online-boutique-chaos/`](deploy/online-boutique-chaos/)), and telemetry streams are synthetic team-generated data modeled after Google Cloud's [Online Boutique (`microservices-demo`)](https://github.com/GoogleCloudPlatform/microservices-demo) and [Chaos Mesh](https://github.com/chaos-mesh/chaos-mesh). Zero employer, client, or confidential production telemetry is used.
- **Credential & Secret Protection:** `GEMINI_API_KEY`, `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `GITHUB_APP_ID`, `.github-app.pem`, and `COMPOSIO_API_KEY` remain strictly server-side in gitignored `.env` / `.github-app.pem` (excluded from git & Vercel), scrubbed by [`internal/redact/`](internal/redact/), and screened by [`internal/threatcheck/`](internal/threatcheck/).
- **Least Privilege & Human Control:** Diagnostic tools are strictly read-only. ReAct tool outputs are wrapped in `<untrusted_data>` tags; `actions.mode=approve` is fail-closed; **all AI diagnoses remain hypotheses until human-confirmed**; and every confirmation, correction, rejection, dry-run, runbook creation, and GitHub PR merge is recorded in a tamper-evident hash-chained ledger. Not intended or presented as an autonomous production operator.
- **Context Size Control & Retry Resilience:**
  - Rather than forwarding raw pod logs into prompts, Fulcrum bounds context deterministically: `what_changed` skips bulk commits (`> 12` files) and caps diffs at `<= 4,000` bytes (`~950` tokens), `pod_status`/`kube_events` stay scoped to the failing trigger key (`~650` tokens), metrics fetch 10s rolling buckets (`~420` tokens), and runbooks retrieve top-3 matches (`~550` tokens).
  - Upstream Gemini `HTTP 429` and transient `503` failures trigger bounded exponential backoff with jitter (`internal/ratelimit/`), reporting exact `retries`, `rate_limit_retries_total`, missing logging `data_gaps`, and an explicit **API Failure State** UI banner when retry budgets exhaust cleanly.
- **Cost Scaling Projection & Integration Effort:**
  - At **9 microservices**, one fresh investigation uses `7,667 – 16,729` total tokens (`$0.0026 – $0.0033`), and human-merged OKF recall resolves recurring incidents at `~7%` of cold cost.
  - Scaling to **100 microservices / 1,000 raw alerts/day**: naïve ungrouped raw-log polling (~50k tokens/alert) costs **~$15.00/day (`~$450/month`)** with poor 14.3% accuracy. Fulcrum trigger-key coalescing (~10:1 reduction -> 100 root runs/day at `$0.003`) brings cost to **$0.30/day (`~$9.00/month`)**, dropping further to **~$3.80/month** once ~60% of common regressions hit verified OKF recall.
  - **Integration Effort & Larger-Environment Follow-Up:** `< 1 day` to attach to an existing Prometheus/Kubernetes + Slack/GitHub sandbox via [`deploy/helm/`](deploy/helm/); `1–2 weeks` for multi-team Composio OAuth RBAC and strict `CODEOWNERS` gating. Planned follow-up validation targets a **15-service OpenTelemetry Demo** cluster on multi-zone GKE across 50+ compound faults.
- **Simplified Sandbox Tests vs. Real Operations:**
  - Free-tier Gemini API keys enforce per-minute/daily quota caps surfaced cleanly via retries and failure banners.
  - Local tests execute synthetic HTTP traffic on single-cluster Docker Desktop Kubernetes + Chaos Mesh CRDs rather than live multi-region production traffic with BGP/multi-cloud blast radii.
  - Static cloud previews on **Vercel** (`fulcrum-sre.vercel.app`) automatically switch `/api/*` calls to `cloudFallback.ts` (`offline_replay` mode) when no local Go backend is running, preserving safe interactive inspection of the Service Map, 14-scenario eval comparator, Ask Lory demos, and Documentation without exposing cluster credentials.

---

## 7. Detailed Test & Verification Report

Measured after final code edits on `2026-12-13` (non-cached Go test runs with `-count=1` and Vite production build):

### A. Backend Unit & Integration Suites (14/14 Core Packages Passed)

| Suite / Package | Result | Duration | What It Verifies |
| :--- | :---: | :---: | :--- |
| `internal/uiapi` | **PASS** | `2.989 s` | REST/SSE API, fault suite, `TestSendIncidentPRToGitHub`, `TestSendIncidentCodeFixPRAndDiff`, `TestSlackActivityEndpoint`, `TestDockerStatusAndCustomRecoveryDryRun`, Composio OAuth & recovery gates |
| `internal/investigate` | **PASS** | `25.468 s` | Bounded ReAct loop, adversarial `verifyFindings`, grounding ratio, context compaction, Instant Recall reranker, **`TestEverySpendControlSiteNamesItsCeilings`** (`MaxTokensPerInvestigation=200k`, `MaxCostPerInvestigation=$0.50`) |
| `internal/forge/github` | **PASS** | `0.613 s` | GitHub App JWT + installation token exchange, `ListRecentCommitsWithDiff`, `OpenCodeFixPR` atomic trees/blobs/PRs, `ListRepoPullRequests` |
| `internal/model/gemini` | **PASS** | `3.361 s` | Gemini `:streamGenerateContent?alt=sse`, `functionCall`/`functionResponse` mapping, `thoughtSignature` fidelity, bounded HTTP `429`/`5xx` backoff |
| `internal/redact` | **PASS** | `0.790 s` | Scrubs API keys, bearer tokens, webhooks, PEM private keys, and secrets before model egress or UI logging |
| `internal/threatcheck` | **PASS** | `0.468 s` | Deterministic prompt-injection & credential scan blocking unsafe PR writes |
| `internal/kbvalidate` | **PASS** | `0.319 s` | Open Knowledge Format (OKF) frontmatter & structural section validation |
| `internal/action` | **PASS** | `0.297 s` | Fail-closed `approve` policy enforcement, blast-radius caps, allow-listed ops, dry-run checks |
| `internal/notify` + `templated` + `webhook` | **PASS** | `6.324 s` | Slack Block Kit cards, `DeliverLine`, `ReplyInThread`, escaping untrusted text, webhook & Teams card formatting |
| `internal/slackcard` | **PASS** | `0.858 s` | Interactive button action payloads, silence windows, feedback votes |
| `internal/curator` + `internal/okf` | **PASS** | `0.367 s` | `DraftKBEntry`, catalog dedup fingerprint, OKF YAML/Markdown rendering |
| `internal/app` (`TestNewHTTPServer`) | **PASS** | `0.390 s` | Inbound server timeouts & header bounds *(note: `TestShellStepRunnerEcho` requires POSIX `sh` not present on default Windows `%PATH%`)* |

### B. Frontend Verification (`ui/`) & Visual Capabilities
- **`npx tsc --noEmit` & `npm run build`**: **PASS** (`0` TypeScript errors, `1,615+` modules bundled into `ui/dist/`), verified visually in browser at `1440×900` with zero JS console or HTTP `4xx`/`5xx` errors across:
  - **9-Service Online Boutique Topology & Heatmap (`LiveTelemetryAtlas`)**: Interactive 4-column DAG (`frontend` → `checkout`/`recommendation` → `cart`/`payment`/`shipping`/`catalog` → `currency`/`inventory`), animated SVG Bezier traffic lines, `ORIGIN` markers, Chaos Mesh quick-inject bar, and `10×10s` Error Ratio Heatmap.
  - **Live Reports (`LiveReportsPage`)**: 6 live operational & FinOps dashboard cards, BEFORE vs AFTER remediation topology comparisons, and Gemini-powered custom report authoring.
  - **Team Runbooks (`RunbooksPage`)**: Markdown SOP library (`/api/runbooks`) parsed into guarded execution steps and indexed into Gemini via `search_runbooks`.
  - **Split-Pane Trace Inspector (`TraceInspectorModal`)**: `View Trace` drawer inspection with `Reasoning` / `Tool` / `Model generation` trees and `Safe` vs `Medium risk` badges.

### C. Challenge Checklist Coverage

| Requirement | Status in Fulcrum |
| :--- | :--- |
| Reproducible microservices faults | **Verified**: Google Cloud Online Boutique ([`shree1071/online-boutique-chaos`](https://github.com/shree1071/online-boutique-chaos)) + 6 Chaos Mesh CRDs (`PodChaos`, `NetworkChaos`, `StressChaos`, `HTTPChaos`, `DNSChaos`) + 14 documented fault scenarios |
| Meaningful Gemini use (`2.5-flash` / `3-flash` / `3.1-lite`) | **Verified live**: ReAct loop, adversarial verifier, chat assistant, `search_runbooks`, PDF Live Reports builder, Instant Recall reranker |
| Checkable evidence & uncertainty | **Verified live**: Clickable `EV-001`.. IDs, split-pane **Trace Inspector**, `Traced/Total` grounding score, `OK/ERROR/EMPTY` badges, explicit `data_gaps` |
| Guarded Runbooks & Human Control | **Verified live**: Team Runbooks UI + `search_runbooks`, Confirm/Correct/Reject, Dry-Run Preview, fail-closed Approve/Reject, on-demand GitHub PR |
| Repeatable baseline comparison | **Verified live & offline**: `.\hack\eval-compare.ps1` + saved JSON reports ([multi-model](eval/reports/multi-model-14-faults.json), [live](eval/reports/workbench-compare.json), [offline](eval/reports/workbench-compare-offline.json)) |

---

## 8. Quickstart & Demo Commands

### Prerequisites
- **Go 1.24+** (tested on `go1.26`), **Node.js 20+ / npm 10+**
- Optional: **Docker Desktop** (for the local 3-container Online Boutique stack on `:3000`)
- Server-side gitignored `.env` keys (never committed):
  - `GEMINI_API_KEY` — enables live `gemini-2.5-flash` (omit or pass `-offline` for deterministic `offline_replay`)
  - `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `SLACK_CHANNEL` — live Slack Socket Mode alerts, buttons & `@fulcrum` replies
  - `GITHUB_REPO`, `GITHUB_BASE_BRANCH`, `GITHUB_APP_ID`, `GITHUB_INSTALLATION_ID`, `GITHUB_PRIVATE_KEY_PATH` — live GitHub App code-fix PRs

### Start Online Boutique Chaos Mesh + Fulcrum Workbench

```powershell
# 1. (Optional with k8s/kind) Deploy Google Cloud Online Boutique + Chaos Mesh into namespace 'boutique'
.\deploy\online-boutique-chaos\chaos-mesh\install.ps1

# 2. Build frontend UI & Go backend
cd ui; npm install; npm run build; cd ..
go build -p 1 -ldflags="-s -w" -o fulcrum.exe ./cmd/fulcrum

# 3. Launch Fulcrum Workbench on http://127.0.0.1:8080
.\fulcrum.exe workbench -addr 127.0.0.1:8080 -ui-dir ui/dist
```

### Run Tests & Repeatable Evaluation

```powershell
# Backend unit tests (UI API, GitHub PR forge, Gemini SSE client)
go test -p 1 ./internal/forge/github/... ./internal/uiapi/... ./internal/model/gemini/...

# Frontend type-check & production bundle
cd ui; npx tsc --noEmit; npm run build; cd ..

# 14-Scenario Evaluation Script (saves eval/reports/workbench-compare.json)
.\hack\eval-compare.ps1          # Live Gemini when GEMINI_API_KEY is set
.\hack\eval-compare.ps1 -Offline # Full 14/14 deterministic offline comparison
```

---

## License

[Apache-2.0](LICENSE)
