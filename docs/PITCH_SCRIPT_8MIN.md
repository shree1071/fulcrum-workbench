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

