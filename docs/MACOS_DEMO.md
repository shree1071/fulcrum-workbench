# macOS Live Demo Setup (Apple Silicon & Intel)

Companion guide to [WINDOWS_DEMO.md](WINDOWS_DEMO.md) and [JUDGE_LIVE_DEMO.md](JUDGE_LIVE_DEMO.md) for running Fulcrum, Online Boutique, and real **Chaos Mesh `2.7.0`** experiments on macOS with Docker Desktop.

| Surface | Local Address | Purpose |
| :--- | :--- | :--- |
| Fulcrum Workbench UI | `http://127.0.0.1:8080/` | Operator console, live `BoutiqueNotice` banner, Incidents, Chat |
| Fulcrum Live Service Graph | `http://127.0.0.1:8080/?workspace=graph&view=cluster` | Real-time `kind-fulcrum-test` / `boutique` health & HTTP logs |
| Online Boutique (primary & secondary) | `http://127.0.0.1:8081/` · `http://127.0.0.1:8082/` | Dual forward to `svc/frontend` (verifies recovery on both ports) |
| Demo E-commerce Compose | `http://127.0.0.1:3000/` | Optional 3-container Compose lab (`checkout-api` `:4000`, Redis `:6379`) |

## 1. Prerequisites & Build

Install Docker Desktop (Linux containers enabled), Node.js 22.14+, and Git, then install the missing CLI tools via Homebrew:

```bash
brew install go kind helm
export PATH="/Applications/Docker.app/Contents/Resources/bin:/opt/homebrew/bin:$PATH"
```

Verify the toolchain and build both the React UI (`ui/dist/`, which includes `boutique-notice.json`) and the Go binary:

```bash
go version && node --version && npm --version && kind version && helm version
npm --prefix ui ci && npm --prefix ui run build
go build -o /tmp/fulcrum ./cmd/fulcrum
```

## 2. Cluster Setup & Apple Silicon (`arm64`) Tuning

Create the disposable `kind-fulcrum-test` cluster and apply the sibling `online-boutique-chaos` manifest:

```bash
kind create cluster --name fulcrum-test --wait 180s
kubectl --context kind-fulcrum-test create namespace boutique
kubectl --context kind-fulcrum-test -n boutique apply -f ../online-boutique-chaos/release/kubernetes-manifests.yaml
```

> **Apple Silicon (`arm64`) note:** Online Boutique `v0.10.7` images are `amd64`-only and run under emulation on Apple Silicon. Default `128Mi` memory limits and `1s` gRPC probes can cause `OOMKilled` or restart loops on `cartservice`, `currencyservice`, `paymentservice`, `adservice`, `emailservice`, and `recommendationservice`. Patch those six live deployments with higher limits and `5s` probe timeouts:

```bash
for d in adservice cartservice currencyservice emailservice paymentservice recommendationservice; do
  MEM="512Mi"; [ "$d" = "adservice" ] || [ "$d" = "recommendationservice" ] && MEM="640Mi"
  kubectl --context kind-fulcrum-test -n boutique patch deploy "$d" --type='strategic' -p "{\"spec\":{\"template\":{\"spec\":{\"containers\":[{\"name\":\"server\",\"resources\":{\"limits\":{\"cpu\":\"1000m\",\"memory\":\"$MEM\"},\"requests\":{\"cpu\":\"100m\",\"memory\":\"128Mi\"}},\"livenessProbe\":{\"initialDelaySeconds\":30,\"periodSeconds\":10,\"timeoutSeconds\":5,\"failureThreshold\":6},\"readinessProbe\":{\"initialDelaySeconds\":15,\"periodSeconds\":10,\"timeoutSeconds\":5,\"failureThreshold\":6}}]}}}}"
done
```

## 3. Install Chaos Mesh `2.7.0`

Install Chaos Mesh into `kind-fulcrum-test` with containerd socket settings:

```bash
helm repo add chaos-mesh https://charts.chaos-mesh.org --force-update
helm repo update chaos-mesh
helm upgrade --install chaos-mesh chaos-mesh/chaos-mesh \
  --kube-context kind-fulcrum-test -n chaos-mesh --create-namespace \
  --version 2.7.0 \
  --set chaosDaemon.runtime=containerd \
  --set chaosDaemon.socketPath=/run/containerd/containerd.sock \
  --set controllerManager.replicaCount=1 \
  --wait --timeout 5m
```

Verify all 4 pods are `Running` and the 5 CRDs exist (`podchaos`, `networkchaos`, `stresschaos`, `httpchaos`, `dnschaos`):

```bash
kubectl --context kind-fulcrum-test -n chaos-mesh get pods
kubectl --context kind-fulcrum-test get crd podchaos.chaos-mesh.org networkchaos.chaos-mesh.org stresschaos.chaos-mesh.org httpchaos.chaos-mesh.org dnschaos.chaos-mesh.org
```

## 4. Start Dual Port-Forward & Live Workbench

**Terminal 1 — Forward both `8081` and `8082` to `svc/frontend`:**

```bash
kubectl --context kind-fulcrum-test -n boutique port-forward --address 127.0.0.1 svc/frontend 8081:80 8082:80
```

**Terminal 2 — Start Fulcrum Workbench with a `chmod 600` `.env` outside git:**

```bash
export FULCRUM_GRAPH_KUBE_CONTEXT=kind-fulcrum-test
export FULCRUM_GRAPH_NAMESPACE=boutique
UI_DIR="$(pwd)/ui/dist"
LAB_DIR="$(mktemp -d)" # place your chmod 600 .env here (never commit secrets)
cd "$LAB_DIR" && /tmp/fulcrum workbench -addr 127.0.0.1:8080 -ui-dir "$UI_DIR" -model gemini-3.5-flash-lite
```

- **Model note:** Some newer Google AI Studio keys return `HTTP 404` for `gemini-2.5-flash`; pass `-model gemini-3.5-flash-lite` with no rebuild required.
- **Slack Socket Mode:** Set `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, and `SLACK_CHANNEL` in `.env` and look for `slack socket mode connected`.
- **GitHub App PRs:** Set `GITHUB_APP_ID`, `GITHUB_PRIVATE_KEY_PATH` (a valid local macOS path — not a Windows `D:\...` path), `GITHUB_REPO=shree1071/online-boutique-chaos`, and `GITHUB_BASE_BRANCH=main`. Without push access, GitHub write calls return `404 Not Found`.

