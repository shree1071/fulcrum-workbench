# macOS Live Demo Setup (Apple Silicon & Intel)

Companion guide to [WINDOWS_DEMO.md](WINDOWS_DEMO.md) and [JUDGE_LIVE_DEMO.md](JUDGE_LIVE_DEMO.md) for running Fulcrum, Online Boutique, and real **Chaos Mesh `2.7.0`** experiments on macOS with Docker Desktop.

| Surface | Local Address | Purpose |
| :--- | :--- | :--- |
| Fulcrum Workbench UI | `http://127.0.0.1:8080/` | Operator console, live `BoutiqueNotice` banner, Incidents, Chat |
| Fulcrum Live Service Graph | `http://127.0.0.1:8080/?workspace=graph&view=cluster` | Real-time `kind-fulcrum-test` / `boutique` health & HTTP logs |
| Online Boutique (primary & secondary) | `http://127.0.0.1:8081/` · `http://127.0.0.1:8082/` | Dual forward to `svc/frontend` (verifies recovery on both ports) |
| Demo E-commerce Compose | `http://127.0.0.1:3000/` | Optional 3-container Compose lab (`checkout-api` `:4000`, Redis `:6379`) |

