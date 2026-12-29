# 8-Minute Presentation Script & Pacing Guide (CODERED’26)

Stage-ready script calibrated to **8 minutes total** across all **11 slides** of the CODERED’26 Round 2 deck (**PS 02, Direction 03 — Fulcrum**).

| Segment | Slides | Budget | Cumulative |
| :--- | :---: | :---: | :---: |
| Title | 1 | `0:15` | `0:15` |
| Problem, Solution, Proof & Guardrails | 2 | `1:05` | `1:20` |
| Novelty, `9/9` Matrix & Wedge | 3 | `0:50` | `2:10` |
| Working Prototype + Live Slack & PR | 4–5 | `2:00` | `4:10` |
| Technical Stack & Architecture | 6–7 | `1:20` | `5:30` |
| Testing, Validation & Results | 8 | `1:10` | `6:40` |
| Plan, Feasibility & Team | 9–11 | `1:20` | `8:00` |

---

## Slide 1 — Title (`0:00 – 0:15` · 15 sec)

> “Good morning judges — we’re **Team Fulcrum**, led by Shreeharsha, presenting **PS 02, Direction 03**: **Fulcrum** — change-aware AI incident investigation on Google Cloud.”

---

## Slide 2 — Overview: From Incident to Mitigation (`0:15 – 1:20` · 65 sec)

> “When a service breaks at 2 AM, one fault triggers a cascade of alerts across the stack. In Grafana’s **2026 Observability Survey** of **1,363 engineers**, **30%** call alert fatigue the #1 blocker to faster incident response, and **38%** cite complexity and overhead.
>
> Then comes the second bottleneck — as Grafana’s blog puts it, **developers don’t want to learn a whole new query language** like PromQL or LogQL just to debug an outage.
>
> **Fulcrum** closes both gaps. *(point to flow diagram)* When alerts fire, it coalesces them into one incident and runs a **Go 1.26** multi-agent pipeline on **Gemini** — equipped with reusable **Query Skills** for Grafana, Prometheus, and Loki, plus read-only MCP access to GKE, Git, and our runbooks.
>
> Every finding comes back with **`EV-001` cited proof** in Slack or Teams. And because **15%** of engineers don’t trust autonomous AI yet, **zero writes happen without human approval** — guarded by secret redaction, ThreatCheck, a **`\$0.50` cap**, and a **SHA-256 audit ledger**. Live on **14 fault scenarios**, we hit **14/14** with **100%** grounding versus **16.7%** for a raw-log baseline.”

---

## Slide 3 — Novelty & Market Analysis (`1:20 – 2:10` · 50 sec)

> “*(point to bar chart)* Across **9 core SRE capabilities**, **Fulcrum covers all 9** — ahead of Datadog Bits AI at 6, Aurora at 5, and Resolve AI at 4.
>
> Four things make it new:
> 1. **Learning loop:** every fix PR ships a validated KB entry — repeat incidents use **~80% fewer tokens**.
> 2. **Quote-verified evidence gate:** we’re the only tool here that checks every claim against quotes and turns weak evidence into a **data gap**, never a guess.
> 3. **Change-to-PR:** we pin the outage to the exact commit diff and open a human-gated fix PR.
> 4. **Tamper-evident auditing** with a SHA-256 hash chain.
>
> At just **\$0.003 per incident** on Gemini 3 Flash, our wedge is clear: **small GKE teams of 10 to 100 developers with no dedicated SRE**, already on Prometheus and Slack — with zero SaaS lock-in via open MCP. *(advance to Slide 4)* Let me show you the working prototype.”

---

## Slides 4–11 — Checkpoints (`2:10 – 8:00`)

- **Slide 4 (`2:10 – 3:10`):** Show the 9-service Live Service Map & Error Heatmap, `EV-001` cited RCA with Adversarial Verify, and the fail-closed approval bar.
- **Slide 5 (`3:10 – 4:10`):** Walk through the live Slack Socket Mode alert card, the GitHub App fix PR, and the bundled OKF postmortem diff.
- **Slide 6 (`4:10 – 4:50`):** Highlight the Go 1.26 single-binary rebuild, dependencies, and fallbacks (`-offline` replay, bounded 429 retries, simulation mesh).
- **Slide 7 (`4:50 – 5:30`):** Trace the read-only dashed paths vs. the single human-approved red write path in the architecture diagram.
- **Slide 8 (`5:30 – 6:40`):** Call out **14/14** (`gemini-3-flash-preview`), **13/14** (`gemini-2.5-flash`) vs. **16.7%** baseline, **~80%** Instant Recall token savings, and **0** unsafe mutations.
- **Slides 9–11 (`6:40 – 8:00`):** Cover the hackathon run of show, scalability/risk mitigations, and team responsibilities (Shreeharsha, Hunain Baig, Ubaid Siraj Mujawar).

---

## Quick Judge Q&A & Verified Sources

- **“Are you curing alert fatigue at the source?”** — *Coalescing and correlation cut cascading fan-out during outages; fixing noisy alert thresholds and SLO burn-rate rules is upstream hygiene that complements Fulcrum.*
- **“Why human-in-the-loop instead of full auto-remediation?”** — *In Grafana’s 2026 survey, 77% see value in autonomous AI, yet **15%** don’t trust it yet. Fulcrum keeps every write and PR merge behind single-use human approval + ThreatCheck + SHA-256 audit.*
- **“Why might a live key use `gemini-3.5-flash-lite`?”** — *Our 14/14 benchmark ran on `gemini-3-flash-preview`; newer AI Studio keys can reject `gemini-2.5-flash` with `404`, and the model switches with one `-model` flag.*

### Sources Cited on Slide 2
- **Grafana Labs 4th Annual Observability Survey (2026, `n = 1,363`):** <https://grafana.com/observability-survey/2026/> — **30%** alert fatigue (#1 incident-response blocker), **38%** complexity/overhead (#1 concern), **15%** don’t trust autonomous AI yet.
- **Grafana Labs Blog (Jen Villa, Oct 23, 2024):** [From multi-line queries to no-code investigations](https://grafana.com/blog/from-multi-line-queries-to-no-code-investigations-meeting-grafana-users-where-they-are/) — *“Getting developers to learn observability query languages is one of the biggest blockers to adopting observability. Developers want the benefits of observability but don’t want to learn an entire new language in order to realize them.”*
