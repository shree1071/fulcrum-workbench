# Fulcrum — Full Live Demo Script & Screen-by-Screen Dashboard Guide

> **Live Environment URLs**
> - **Google Cloud Online Boutique Storefront (Target App):** [`http://127.0.0.1:3000`](http://127.0.0.1:3000) (running in Kubernetes namespace `boutique`)
> - **Fulcrum Control Plane Workbench:** [`http://127.0.0.1:8080`](http://127.0.0.1:8080) (`gemini-2.5-flash` · Slack `#C0CRJ6MEQ8K` · GitHub App `shree1071/online-boutique-chaos`)
> - **Target Application + Chaos Mesh Repo:** [`https://github.com/shree1071/online-boutique-chaos`](https://github.com/shree1071/online-boutique-chaos)

---

## Quick Terminal Commands (`demo-script.ps1`)

```powershell
# Pre-flight check: shows Online Boutique HTTP 200 & Fulcrum healthy (87.2 req/s)
.\demo-script.ps1 status

# Inject Chaos Mesh PodChaos fault + break Online Boutique :3000 + trigger Gemini RCA & Slack alert
.\demo-script.ps1 fault

# Manual cleanup anytime if needed between dry-runs
.\demo-script.ps1 recover
```

---

## Screen-by-Screen Guide: What Each Fulcrum Dashboard View Does

| Sidebar Tab | What It Does | Key Capabilities to Show |
| --- | --- | --- |
| **Landing Overview** (`home`) | Executive architectural overview & value metrics | Interactive Fulcrum mascot animation, 4-step workflow explainer, live accuracy/grounding stats vs raw-log baseline, and **Launch Fulcrum** entry point. |
| **1. New Chat (`Lory`)** | Free-form Gemini SRE assistant | Multi-turn tool-calling agent (`what_changed`, `search_runbooks`, `query_logs`, `pod_status`, MCP tools, optional `send_github_pr`). Shows `Safe` vs `Medium risk` execution badges and **`View trace`** drawer. |
| **2. Incidents** | Main operational war-room & Live Service Map | **9-service `LIVE SERVICE MAP`** (`ENTRY → L1 → L2 → DOWNSTREAM`), live **`ERROR RATIO HEATMAP`**, 2-col **`SERVICES`** charts, **`Fulcrum Incident Copilot`** PR chat, Ranked Root Causes with clickable `EV-001 ↗` citations, and Human Approval gates. |
| **3. Live Reports** | Executive & FinOps report gallery (`Preview`) | 6 live dashboards (`Online Boutique SRE Command Center`, `Incident ROI & MTTR Economics`, `Change-Aware PR Audit`, `FinOps & Gemini Token Budget`, `Chaos Mesh Matrix`, `Human-Gated Audit`), **BEFORE vs AFTER** topology diff, Markdown export, and `+ New report` Gemini author. |
| **4. Runbooks** | Team-contributed Markdown SOP library | Teams add service playbooks (`/api/runbooks`); parsed into numbered triage steps and read automatically by Gemini via `search_runbooks` during investigations. |
| **5. Actions & Policy** | Fail-closed safety & SHA-256 audit log | Displays enforced spend ceilings (`200k` tok / `$0.50` per investigation), read-only defaults, egress redaction (`redact.Secrets`), `threatcheck` PR gate, and immutable audit trail. |
| **6. Connectors & MCP** | Tool integrations & Streamable HTTP MCP server | Managed OAuth via Composio + built-in Fulcrum MCP server (`/mcp`) with live interactive tool runner (`kb_search`, `gitops_what_changed`, etc.). |
| **7. Fault Suite** | Reproducible Chaos Mesh & cluster fault launcher | 6 `chaos-mesh.org/v1alpha1` CRD cards (`PodChaos`, `NetworkChaos`, `StressChaos`, `HTTPChaos`, `DNSChaos`) with live YAML previews + `Recover All Chaos Mesh Faults` + 12 documented benchmark fault scenarios. |
| **8. Logs & Traces** | Real-time SSE log & event stream | Streams container lifecycle probes, health checks, and service error logs (`frontend`, `checkoutservice`, `paymentservice`, `redis-cart`, `chaos-mesh-controller`) with one-click **Investigate** on any error line. |
| **9. Slack & KB PRs** | Bidirectional ChatOps & GitHub PR hub | Live `#C0CRJ6MEQ8K` Slack Block Kit feed + interactive `Approve` / `Reject` buttons + live Pull Request diffs & OKF Knowledge Catalog (`Instant Recall`) viewer. |
| **10. Models** | Gemini model & runtime routing inspection | Shows active Gemini model (`gemini-2.5-flash` / `gemini-4-hydrogen`), `:streamGenerateContent?alt=sse` streaming transport, and `HTTP 429` retry counters. |
| **11. Monitor & Eval** | Head-to-head Fulcrum vs Baseline scorecard | Runs 12 fault scenarios side-by-side against a single raw-log Gemini prompt, reporting pass rate, grounding ratio (`Traced/Total`), token spend, and cost per incident. |

---

## Full 5-Minute Live Presentation Walkthrough

### Part 1 — Baseline: Show Online Boutique Healthy (`0:00 – 0:45`)
1. Open Chrome tab **1**: **`http://127.0.0.1:3000`**
   - *Say:* *"Here is Google Cloud's real 11-microservice Online Boutique running in Kubernetes (`boutique` namespace). Customers can browse products, switch currencies, and check out normally."*
2. Open Chrome tab **2**: **`http://127.0.0.1:8080`** → start on **Landing Overview**, briefly highlight the architecture, then click **`Launch Fulcrum`** → open **`Incidents`**.
   - *Say:* *"On Fulcrum's Live Service Map, we see all 9 active Online Boutique services across 4 tiers (`frontend`, `checkout`, `recommendation`, `cart`, `payment`, `shipping`, `catalog`, `currency`, `inventory`) streaming live over SSE at ~87 req/s with 0% errors."*
3. Quick tour (**20s**):
   - Open **`Runbooks`**: *"Teams store their Markdown SOPs here. Notice our `PaymentService Signing Profile Rollback` playbook—Gemini reads this automatically via `search_runbooks`."*
   - Open **`Fault Suite`**: *"At the top are our Chaos Mesh `chaos-mesh.org/v1alpha1` experiments targeting `shree1071/online-boutique-chaos`."*

### Part 2 — Inject Chaos Mesh Fault (`0:45 – 1:45`)
1. In PowerShell, run:
   ```powershell
   .\demo-script.ps1 fault
   ```
   *(Or click **`Inject + RCA`** on `PodChaos` / `Kill paymentservice pods` inside **Fault Suite**.)*
   - *Say:* *"We just applied Chaos Mesh `PodChaos` into the Kubernetes cluster and alerted Fulcrum."*
2. Switch to Chrome tab **1 (`http://127.0.0.1:3000`)** and hit **Refresh (`F5`)**:
   - *Show:* Online Boutique immediately displays **`HTTP 500 Internal Server Error`**!
3. Open **Slack (`#C0CRJ6MEQ8K`)** (or **Slack & KB PRs** tab):
   - *Say:* *"Immediately, Fulcrum posts a structured Slack alert to our on-call channel with severity, blast radius, and quick-action buttons."*

### Part 3 — Visual Diagnosis & Evidence Trace (`1:45 – 3:00`)
1. Switch to **`http://127.0.0.1:8080` → `Incidents`**:
   - **LIVE SERVICE MAP:** Show **`frontend` (23%) → `checkout` (95%) → `payment` (95%, red `ORIGIN` badge)** lighting up red while unrelated services (`cart`, `catalog`, `shipping`) remain green.
   - **ERROR RATIO HEATMAP:** Hover over the crimson buckets to show exact failure timestamps & cross-service error correlation.
   - **SERVICES Breakdown Charts:** Show the synchronized `Error ratio · 100s` spike vs dashed `SLO 5%` line.
2. Scroll to the active investigation timeline:
   - Click a clickable citation chip **`EV-001 ↗`** → jumps cleanly to `what_changed`, showing Gemini read the actual regression commit `82ad3b6` in `shree1071/online-boutique-chaos` (`src/paymentservice/payment-config.json`: `signingProfile: "v9-missing"`, `circuitBreakerEnabled: false`).
   - Click **`View Trace`** → opens the split-pane **Trace Inspector Modal** showing `Reasoning`, `Tool (Safe)`, and `Model generation` inputs/outputs side by side.
   - Open **`Live Reports`** → click **`Online Boutique SRE Command Center`** to show the **BEFORE vs AFTER Remediation Topology Diagram** and 9-service live ledger.

### Part 4 — Conversational Copilot PR Fix & Human-Approved Recovery (`3:00 – 4:15`)
1. Return to **`Incidents`** → scroll to the **`Fulcrum Incident Copilot`** chat box:
   - Show that **Fulcrum Bot** already diagnosed the failure and asked: *"Would you like me to write the code fix and open a Pull Request?"*
2. Type **`yes`** (or click **`Yes — Write Fix & Open PR`**):
   - *Say:* *"Nothing mutates without explicit human approval. We tell Fulcrum `yes`, and the GitHub App writes the fix restoring `signingProfile: v2-prod`, passes `threatcheck` secret/injection scanning, adds an OKF KB entry, and opens a real PR on `shree1071/online-boutique-chaos`."*
3. Click the **GitHub PR link** printed right inside the chat bubble to show the live GitHub PR + diff + Mermaid sequence diagram on GitHub.
4. Click **`Approve & Merge PR #N → Restore App`** right inside Fulcrum:
   - Fulcrum merges the GitHub PR, deletes all Chaos Mesh CRDs from Kubernetes `boutique`, posts confirmation to Slack `#C0CRJ6MEQ8K`, and marks all actions executed.
5. Refresh **`http://127.0.0.1:3000`**:
   - **Online Boutique loads HTTP 200 cleanly!** And **`LIVE SERVICE MAP`** turns green (`All services healthy`).

### Part 5 — Benchmark & Safety Wrap-Up (`4:15 – 5:00`)
1. Open **`Monitor & Eval`**: show side-by-side comparison (`100%` grounding & exact commit provenance vs single raw-log baseline `0%` grounding that blames symptoms or unavailable tools).
2. Open **`Actions & Policy`**: point out spend limits (`$0.50` / `200k` tokens), fail-closed approvals, and SHA-256 hash-chained audit trail.
