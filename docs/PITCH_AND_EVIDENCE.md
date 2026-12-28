# Fulcrum Pitch Script, Evidence & Alignment Guide

Verified framing, primary-source citations, presenter script (Slides 1–3), and judge Q&A for **Fulcrum** (**PS 02, Direction 03** — CODERED’26).

---

## 1. Slide 1 — Title (~12 sec)

> “Hi everyone — we’re **Team Fulcrum**, led by Shreeharsha, presenting **PS 02, Direction 03**: **Fulcrum**, a change-aware AI incident investigation control plane built on Google Cloud.”

---

## 2. Slide 2 — Opening Hook (~20 sec)

> “Picture getting paged at 2 AM during a production outage. One failing service triggers cascading alerts across the stack — and in Grafana’s **2026 Observability Survey** of over 1,300 engineers, **30%** say alert fatigue is the #1 blocker to faster incident response, and **38%** cite complexity and overhead.”

### Query-Language Barrier (~10 sec)

> “Worse, once you look at the alert, most engineers **don’t have the specialized skills or time to write PromQL, LogQL, and Grafana queries under pressure** — just like Grafana’s own blog points out.”

### Fulcrum Solution (~15 sec)

> “**Fulcrum** solves this end to end. It coalesces cascading alerts into one incident, runs a **Go 1.26** multi-agent loop on **Gemini** equipped with reusable **Query Skills** for Grafana, Prometheus, and Loki, and posts **`EV-001` cited proof** to Slack or Teams.”

### Guardrails & Live Proof (~15 sec)

> “And because **15%** of engineers don’t trust autonomous AI yet, **zero production changes happen without human approval** — backed by secret redaction, ThreatCheck scanning, a `$0.50` per-run cap, and a SHA-256 hash-chained audit ledger. Live across **14 fault scenarios**, Fulcrum scored **14/14** with **100%** grounding — versus **16.7%** for a raw-log baseline.”

---

## 3. Slide 3 — Novelty & Market Analysis (~38 sec)

> “So what makes Fulcrum different from existing tools? Four things:
> 1. **A Learning Loop** — every fix PR adds a validated KB entry, so repeat incidents use **~80% fewer tokens**.
> 2. **An Evidence Gate** — every claim is quote-checked; weak evidence becomes an explicit data gap, never a guess.
> 3. **Change-to-PR** — we pin outages to the exact commit diff and open a human-gated fix PR.
> 4. **Tamper-evident auditing** via a SHA-256 hash chain.
>
> At roughly **\$0.003 per incident** on Gemini 3 Flash, our wedge is simple: **small GKE teams of 10 to 100 developers without a dedicated SRE**, already running Prometheus and Slack — with zero SaaS lock-in thanks to open MCP.”

---

## 4. Presenter Timing & Cue Notes

| Slide | Target Time | Visual Cue |
| :--- | :---: | :--- |
| Slide 1 (Title) | `~12 s` | Keep crisp and advance immediately |
| Slide 2 (Overview) | `~55 s` | Point to **30% / 15%** stats, then the **yellow highlight** on the query-language quote |
| Slide 3 (Novelty) | `~38 s` | Close on **\$0.003/incident** and **10–100 dev teams without a dedicated SRE** |

---

## 5. Framing Note: Alert Fatigue vs. Multi-Signal SRE Triage

Fulcrum should **not** claim to replace upstream alert-rule hygiene (tuning noisy Prometheus thresholds or converting cause-based rules to SLO burn-rate alerts). Instead, state clearly what the implementation delivers:

- **Alert noise reduction (fan-out control):** coalesces cascading downstream alerts under a shared `namespace/workload` trigger key (`internal/coalesce/`) and correlates active webhook alerts (`llm_skipped=true`).
- **Multi-signal SRE triage (core value):** eliminates manual tab-hopping across metrics, logs, pod readiness, events, network drops, runbooks, and Git diffs — returning one `EV-001`-cited hypothesis behind human approval.

---

## 6. Closing the On-Call Query-Language Skills Gap

Under 2 AM pressure, most developers and generalist on-call engineers are not fluent in **PromQL**, **LogQL**, or navigating unfamiliar **Grafana** panels. Fulcrum addresses this through reusable guides in `internal/uiapi/query_skills.json` (documented in [QUERY_SKILLS.md](QUERY_SKILLS.md)):

- `/skill grafana` — identify the right panel, variables, and time window
- `/skill prometheus` — apply `rate()`, aggregation, and label scoping correctly
- `/skill loki` — scope log stream selectors before filtering (verifying the log provider first)

Every executed query stays visible in **View Trace** so engineers can audit the exact panel, labels, and time range rather than trusting a black box.

---

## 7. Verified Primary-Source Evidence

### Grafana Labs — 4th Annual Observability Survey (2026, `n = 1,363`)

Source: <https://grafana.com/observability-survey/2026/>

| Metric | Verified Finding | Relevance to Fulcrum |
| :--- | :--- | :--- |
| **30%** | Alert fatigue is the **biggest obstacle to faster incident response** (most common response by a wide margin) | Opening problem motivation |
| **38%** | **Complexity and overhead** is the #1 overall observability concern | Motivates single-binary Go runtime + unified triage |
| **77% / 15%** | 77% see value in autonomous AI action, **but 15% don’t trust AI to do it yet** | Motivates human-only approval gate + `EV-001` citations |

### Grafana Labs Blog — Query-Language Adoption Barrier (Oct 23, 2024)

Source: [From multi-line queries to no-code investigations](https://grafana.com/blog/from-multi-line-queries-to-no-code-investigations-meeting-grafana-users-where-they-are/) (Jen Villa, Grafana Labs Blog)

> “Getting developers to learn observability query languages is one of the biggest blockers to adopting observability. Developers want the benefits of observability but don’t want to learn an entire new language in order to realize them.”

### Google SRE Book (Reference Context)

- **Monitoring Distributed Systems (Ch. 6):** <https://sre.google/sre-book/monitoring-distributed-systems/> — documents how noisy paging causes engineers to *“second-guess, skim, or even ignore incoming alerts, sometimes even ignoring a ‘real’ page that’s masked by the noise.”*
- **Effective Troubleshooting (Ch. 12):** <https://sre.google/sre-book/effective-troubleshooting/> — emphasizes checking component metrics/logs and identifying *what changed* in the system, inputs, or environment.

---

## 8. Technical Alignment Notes (Slides vs. Repo)

- **Agent runtime:** Fulcrum runs a **Go 1.26** `LoopInvestigator` calling Gemini’s `:streamGenerateContent?alt=sse` endpoint directly (rebuilt from the earlier FastAPI/ADK prototype noted on Slide 6).
- **Model compatibility:** The live 14-fault benchmark was recorded on `gemini-3-flash-preview` (**14/14**) and `gemini-2.5-flash` (**13/14**). Some newer Google AI Studio keys return `404` for `gemini-2.5-flash` and recommend `gemini-3.5-flash-lite`; pass `-model gemini-3.5-flash-lite` to switch models with zero code changes.
- **No fabricated stats:** Do **not** cite `43%` low-signal time or `38%` missed incidents as Grafana alert-fatigue stats; use the verified 2026 figures in Section 7 above.

---

## 9. Benchmark & Cost Snapshot

| Metric | Live Fulcrum (`gemini-3-flash-preview`) | Single Raw-Log Baseline |
| :--- | :---: | :---: |
| Scenarios Passed | **14 / 14 (`100%`)** | `16.7%` |
| Evidence Grounding (`Traced / Total`) | **100%** | `0%` |
| Avg Cost / Incident (cold loop) | `~$0.003` (`16.7k` tokens) | `~$0.0007` (no tool grounding) |
| Repeat Incident (Instant Recall) | **~80% fewer tokens** (`~3.3k` tok) | N/A |
| Unapproved Production Mutations | **0** (fail-closed `approve` + `ThreatCheck`) | N/A |

---

## 10. Judge Q&A Quick Answers

- **“How do you prevent alert fatigue at the source?”**  
  *“Coalescing and webhook correlation stop cascading fan-out during outages; tuning noisy thresholds and SLO burn-rate rules is upstream monitoring hygiene that complements Fulcrum.”*
- **“Why not let the AI auto-remediate?”**  
  *“Even in Grafana’s 2026 survey, 15% of engineers don’t trust autonomous AI yet. Fulcrum keeps every mutation and PR merge behind explicit human approval, secret redaction, ThreatCheck, and a SHA-256 hash-chained audit ledger.”*
- **“What if a new Gemini key rejects `gemini-2.5-flash`?”**  
  *“The model is a single CLI flag (`-model gemini-3.5-flash-lite` or `FULCRUM_GEMINI_MODEL`), so switching models requires no rebuild.”*
- **“What about PromQL/LogQL expertise?”**  
  *“Query Skills encode scoped Grafana, Prometheus, and Loki patterns for the agent, and every executed query is exposed in View Trace for human verification.”*
