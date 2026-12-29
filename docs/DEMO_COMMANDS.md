# Fulcrum Live Demo Commands (Show → Break → Fix)

A numbered, copy-paste-ready 30-command runbook for demonstrating **Fulcrum** end-to-end with:
- **Fulcrum Workbench UI:** `http://127.0.0.1:8080/` · [Live Service Graph](http://127.0.0.1:8080/?workspace=graph&view=cluster)
- **Online Boutique (Kubernetes via `kind-fulcrum-test`, namespace `boutique`):** `http://127.0.0.1:8081/`
- **Demo E-commerce Compose Stack (Docker):** Storefront `http://127.0.0.1:3000/` · Checkout API `http://127.0.0.1:4000/` · Redis `127.0.0.1:6379`

> **Shell note (macOS / Linux):** Commands use Bash/Zsh. On macOS with Docker Desktop, run this once per terminal if `docker`, `kubectl`, or `kind` is not on your `PATH`:
> ```bash
> export PATH="/Applications/Docker.app/Contents/Resources/bin:/opt/homebrew/bin:$PATH"
> ```

---

## 1. Setup & Build (Commands 1–6)

**1. Clone both repositories side by side**
```bash
git clone https://github.com/shree1071/fulcrum-workbench.git
git clone --depth 1 https://github.com/shree1071/online-boutique-chaos.git
cd fulcrum-workbench
```

**2. Check installed prerequisites**
```bash
git --version && go version && node --version && npm --version && docker version --format '{{.Server.Version}}' && kubectl version --client && kind version
```

**3. Install dependencies and build the Fulcrum React UI (`ui/dist/`)**
```bash
npm --prefix ui ci && npm --prefix ui run build
```

**4. Build the Fulcrum Go binary**
```bash
go build -o /tmp/fulcrum ./cmd/fulcrum && ls -lh /tmp/fulcrum
```

**5. Create the disposable `kind-fulcrum-test` Kubernetes cluster**
```bash
kind create cluster --name fulcrum-test --wait 180s && kubectl --context kind-fulcrum-test --request-timeout=15s get --raw=/readyz
```

**6. Deploy Online Boutique into the `boutique` namespace**
```bash
kubectl --context kind-fulcrum-test create namespace boutique
kubectl --context kind-fulcrum-test -n boutique apply --dry-run=server -f ../online-boutique-chaos/release/kubernetes-manifests.yaml
kubectl --context kind-fulcrum-test -n boutique apply -f ../online-boutique-chaos/release/kubernetes-manifests.yaml
```

---

## 2. Start Services & Show Healthy Websites (Commands 7–13)

**7. *(Apple Silicon only)* Patch memory/CPU/probe headroom for `amd64`-emulated Online Boutique pods**

Skip on `amd64` hosts. On Apple Silicon (`arm64`), Online Boutique `v0.10.7` images run under emulation, so default `128Mi` limits and `1s` gRPC probes can trigger `OOMKilled` / restarts:
```bash
for d in adservice cartservice currencyservice emailservice paymentservice recommendationservice; do
  MEM="512Mi"; [ "$d" = "adservice" ] || [ "$d" = "recommendationservice" ] && MEM="640Mi"
  kubectl --context kind-fulcrum-test -n boutique patch deploy "$d" --type='strategic' -p "{\"spec\":{\"template\":{\"spec\":{\"containers\":[{\"name\":\"server\",\"resources\":{\"limits\":{\"cpu\":\"1000m\",\"memory\":\"$MEM\"},\"requests\":{\"cpu\":\"100m\",\"memory\":\"128Mi\"}},\"livenessProbe\":{\"initialDelaySeconds\":30,\"periodSeconds\":10,\"timeoutSeconds\":5,\"failureThreshold\":6},\"readinessProbe\":{\"initialDelaySeconds\":15,\"periodSeconds\":10,\"timeoutSeconds\":5,\"failureThreshold\":6}}]}}}}"
done
```

**8. Wait for rollouts and confirm all 12 deployments are `1/1` READY**
```bash
kubectl --context kind-fulcrum-test -n boutique rollout status deployment/frontend --timeout=180s
kubectl --context kind-fulcrum-test -n boutique rollout status deployment/currencyservice --timeout=180s
kubectl --context kind-fulcrum-test -n boutique rollout status deployment/paymentservice --timeout=180s
kubectl --context kind-fulcrum-test -n boutique get deployments
```

**9. Port-forward Online Boutique on `127.0.0.1:8081` & `127.0.0.1:8082` *(keep running in Terminal 1)***
```bash
kubectl --context kind-fulcrum-test -n boutique port-forward --address 127.0.0.1 svc/frontend 8081:80 8082:80
```
> Both ports forward to `svc/frontend` so recovery checks match [JUDGE_LIVE_DEMO.md](JUDGE_LIVE_DEMO.md). Rebuilding `ui/dist/` copies `boutique-notice.json`, enabling the live `BoutiqueNotice` banner in **Incidents**.

**10. Start Fulcrum Workbench on `127.0.0.1:8080` *(keep running in Terminal 2)***
```bash
UI_DIR="$(pwd)/ui/dist"
FULCRUM_GRAPH_KUBE_CONTEXT=kind-fulcrum-test FULCRUM_GRAPH_NAMESPACE=boutique \
  sh -c 'cd "$(mktemp -d)" && exec /tmp/fulcrum workbench -offline -addr 127.0.0.1:8080 -ui-dir "$1"' _ "$UI_DIR"
```
> Drop `-offline` and export `GEMINI_API_KEY` (plus optional Slack/GitHub App vars) to run live Gemini investigations.

**11. Start the 3-container Demo E-commerce Docker Compose stack**
```bash
docker compose -f demo-ecommerce/docker-compose.yml up -d --build --wait
```

**12. Verify all three websites and Redis are healthy**
```bash
curl -sS -o /dev/null -w "Fulcrum UI (8080): HTTP %{http_code}\n" http://127.0.0.1:8080/
curl -sS -o /dev/null -w "Online Boutique (8081): HTTP %{http_code}\n" http://127.0.0.1:8081/
curl -sS -o /dev/null -w "Demo Storefront (3000): HTTP %{http_code}\n" http://127.0.0.1:3000/api/health
docker exec fulcrum-redis redis-cli ping
```

**13. Verify Fulcrum's live Kubernetes Service Graph shows all 12 services `up`**
```bash
curl -sS http://127.0.0.1:8080/api/graph/cluster | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(JSON.stringify({nodes:(d.graph?.nodes||[]).length,edges:(d.graph?.edges||[]).length,http:d.snapshot?.http,health:d.snapshot?.health},null,2));"
```

Open in browser before injecting faults:
- Online Boutique: `http://127.0.0.1:8081/` (and product page `http://127.0.0.1:8081/product/OLJCESPC7Z`)
- Fulcrum Live Service Graph: `http://127.0.0.1:8080/?workspace=graph&view=cluster`
- Demo Storefront: `http://127.0.0.1:3000/`

---

## 3. Demo A — Break & Fix Online Boutique (`:8081`) (Commands 14–20)

**14. Break (sustained outage): scale `currencyservice` down to `0` replicas**
```bash
kubectl --context kind-fulcrum-test -n boutique scale deployment/currencyservice --replicas=0
```

**15. Confirm the homepage and product page return `HTTP 500`**
```bash
curl -sS -o /dev/null -w "Homepage HTTP %{http_code}\n" http://127.0.0.1:8081/
curl -sS -o /dev/null -w "Product HTTP %{http_code}\n" http://127.0.0.1:8081/product/OLJCESPC7Z
```

**16. Inspect `frontend` logs to show the exact gRPC connection error**
```bash
kubectl --context kind-fulcrum-test -n boutique logs deployment/frontend --tail=15 | grep -i error
```

**17. Confirm Fulcrum's live graph marks `currencyservice` as `down`**
```bash
curl -sS http://127.0.0.1:8080/api/graph/cluster | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(JSON.stringify({http:d.snapshot?.http,health:d.snapshot?.health},null,2));"
```

**18. *(Alternative — self-healing pod kill)* Record `paymentservice` UID and delete its pod**
```bash
kubectl --context kind-fulcrum-test -n boutique get pods -l app=paymentservice -o custom-columns='POD:.metadata.name,UID:.metadata.uid,PHASE:.status.phase'
kubectl --context kind-fulcrum-test -n boutique delete pod -l app=paymentservice
kubectl --context kind-fulcrum-test -n boutique get pods -l app=paymentservice -o custom-columns='POD:.metadata.name,UID:.metadata.uid,PHASE:.status.phase'
```

**19. Fix: scale `currencyservice` back to `1` replica and wait for readiness**
```bash
kubectl --context kind-fulcrum-test -n boutique scale deployment/currencyservice --replicas=1 && \
  kubectl --context kind-fulcrum-test -n boutique rollout status deployment/currencyservice --timeout=180s
```

**20. Verify recovery across storefront, deployments, and Fulcrum graph**
```bash
curl -sS -o /dev/null -w "Homepage HTTP %{http_code}\n" http://127.0.0.1:8081/
kubectl --context kind-fulcrum-test -n boutique get deployments
curl -sS http://127.0.0.1:8080/api/graph/cluster | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(JSON.stringify({http:d.snapshot?.http,health:d.snapshot?.health},null,2));"
```
> `frontend` may stay `degraded` briefly until the earlier `500` errors rotate out of the log window.

---

## 4. Demo B — Break & Fix Demo E-Commerce Compose (`:3000` / `:4000`) (Commands 21–27)

**21. Confirm baseline healthy checkout (`HTTP 200`)**
```bash
curl -sS http://127.0.0.1:3000/api/products && echo "" && \
  curl -sS -w "\nCheckout HTTP %{http_code}\n" -X POST http://127.0.0.1:3000/api/checkout
```

**22. Break: inject `http_500` fault in `checkout-api`**
```bash
curl -sS -X POST http://127.0.0.1:4000/admin/fault -H "Content-Type: application/json" -d '{"mode":"http_500"}' && echo ""
```

**23. Confirm health returns `HTTP 503` and checkout returns `HTTP 500`**
```bash
curl -sS -w "\nHealth HTTP %{http_code}\n" http://127.0.0.1:3000/api/health
curl -sS -w "\nCheckout HTTP %{http_code}\n" -X POST http://127.0.0.1:3000/api/checkout
```

**24. Inspect Checkout API logs, metrics, and Fulcrum's live Docker telemetry**
```bash
curl -sS http://127.0.0.1:4000/admin/logs && echo ""
curl -sS http://127.0.0.1:4000/admin/metrics | head -c 600 && echo ""
curl -sS http://127.0.0.1:8080/api/docker/status && echo ""
curl -sS http://127.0.0.1:8080/api/telemetry | head -c 800 && echo ""
```

**25. *(Alternative fault modes)* Inject `db_timeout` (`504`), `bad_config` (`502`), `crash` (exit `137`), or stop Redis (`503`)**
```bash
# Run ONE at a time:
curl -sS -X POST http://127.0.0.1:4000/admin/fault -H "Content-Type: application/json" -d '{"mode":"db_timeout"}'
curl -sS -X POST http://127.0.0.1:4000/admin/fault -H "Content-Type: application/json" -d '{"mode":"bad_config"}'
curl -sS -X POST http://127.0.0.1:4000/admin/fault -H "Content-Type: application/json" -d '{"mode":"crash"}'
docker stop fulcrum-redis
```

**26. Fix: bring crashed/stopped containers back up and reset fault mode to `healthy`**
```bash
docker compose -f demo-ecommerce/docker-compose.yml up -d --wait && \
  curl -sS -X POST http://127.0.0.1:4000/admin/fault -H "Content-Type: application/json" -d '{"mode":"healthy"}' && echo ""
```

**27. Verify recovery across storefront, checkout, and Fulcrum**
```bash
curl -sS -w "\nHealth HTTP %{http_code}\n" http://127.0.0.1:3000/api/health
curl -sS -w "\nCheckout HTTP %{http_code}\n" -X POST http://127.0.0.1:3000/api/checkout
curl -sS http://127.0.0.1:8080/api/docker/status && echo ""
```

---

## 5. Incident Trigger & Cleanup (Commands 28–30)

**28. Trigger an offline incident investigation in Fulcrum and verify it in `/api/incidents`**
```bash
curl -sS -X POST http://127.0.0.1:8080/api/incidents/trigger \
  -H "Content-Type: application/json" \
  -d '{"alert_name":"CurrencyServiceDown","namespace":"boutique","workload":"currencyservice","prompt":"Online Boutique returning HTTP 500 because currencyservice has 0 ready replicas.","force_offline":true}' && echo ""
curl -sS http://127.0.0.1:8080/api/incidents | head -c 800 && echo ""
```

**29. Shut down the Demo E-commerce Docker Compose stack**
```bash
docker compose -f demo-ecommerce/docker-compose.yml down
```

**30. Delete the disposable `kind-fulcrum-test` cluster (when completely done)**
```bash
kind delete cluster --name fulcrum-test
```

---

## Quick Reference

| Surface | URL / Env Vars | Purpose |
| :--- | :--- | :--- |
| Fulcrum Workbench UI | `http://127.0.0.1:8080/` | Operator UI, Fault Suite, Telemetry, Incidents |
| Fulcrum Live Service Graph | `http://127.0.0.1:8080/?workspace=graph&view=cluster` | Real-time `kind-fulcrum-test` / `boutique` health & HTTP logs |
| Online Boutique Storefront | `http://127.0.0.1:8081/` | 12-service Kubernetes e-commerce demo |
| Demo E-commerce Storefront | `http://127.0.0.1:3000/` | 3-container Docker Compose storefront |
| Checkout Fault Endpoint | `POST http://127.0.0.1:4000/admin/fault` | Modes: `healthy`, `http_500`, `db_timeout`, `bad_config`, `crash` |
| Optional Live Integrations | `GEMINI_API_KEY`, `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `SLACK_CHANNEL`, `GITHUB_APP_ID`, `GITHUB_INSTALLATION_ID`, `GITHUB_PRIVATE_KEY_PATH`, `GITHUB_REPO` | Enable live Gemini AI, Slack Socket Mode, and GitHub App PR creation |
| Optional Chaos Mesh CRDs | `deploy/online-boutique-chaos/chaos-mesh/experiments/` | Requires Helm + Chaos Mesh `2.7.0` on `kind-fulcrum-test` |
| macOS Setup Guide | `docs/MACOS_DEMO.md` | Homebrew, Apple Silicon patch, Chaos Mesh `2.7.0`, troubleshooting |
| Windows Setup Guide | `docs/WINDOWS_DEMO.md` | Portable PowerShell setup and presenter handoff |
| Judge Live Demo | `docs/JUDGE_LIVE_DEMO.md` | Evidence checklist and one-minute script |
| 8-Minute Pitch Script | `docs/PITCH_SCRIPT_8MIN.md` | All-11-slide timing, Slides 1–3 script, verified citations |

---

## Chaos Mesh `2.7.0` Real Outage Path (Alternative to Scale-to-Zero)

With Chaos Mesh `2.7.0` installed on `kind-fulcrum-test` (see [MACOS_DEMO.md](MACOS_DEMO.md#3-install-chaos-mesh-270)), use the manifest from [JUDGE_LIVE_DEMO.md](JUDGE_LIVE_DEMO.md) to break `currencyservice` without changing desired replica counts:

```bash
# Attack (returns HTTP 500 on 8081 & 8082 while frontend stays 1/1 Ready)
kubectl --context kind-fulcrum-test create -f deploy/online-boutique-chaos/chaos-mesh/experiments/07-currency-pod-failure.yaml

# Recover (delete named PodChaos and wait for rollout if restarted)
kubectl --context kind-fulcrum-test -n boutique delete podchaos online-boutique-currency-pod-failure --ignore-not-found --wait=false
```
