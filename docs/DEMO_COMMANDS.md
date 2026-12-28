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

