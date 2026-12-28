# Run the Fulcrum demo on another Windows PC

## Paste this into Codex after cloning

```text
Set up the Fulcrum demo in this checkout on Windows using docs/WINDOWS_DEMO.md
and hack/windows-demo.ps1. Check Git, Go, Node/npm, Docker Desktop in Linux
container mode, kind, kubectl and Helm. Identify any missing prerequisites.
Use only the local kind-fulcrum-test cluster. Preserve other clusters, running
services and local edits. Run .\hack\windows-demo.ps1 setup once if needed.
Start workbench and forward in separate long-running terminals, then run status.
Confirm both deployments are ready and all four HTTP checks return 200.
Use offline investigation unless I supplied my own GEMINI_API_KEY and asked
for live mode. Do not print credentials. Open the local Incidents page.
Leave the store healthy and give me the attack and recover commands to run
on stage. If a step fails, identify the exact blocker and fix it where possible.
```

## First setup

Use Windows PowerShell from the repository root. The commands below use the same folder layout on any drive. Each additional terminal must also start in `fulcrum-workbench`.

Install Git, Go with the [project toolchain](../go.mod), Node.js 22.14+ with npm, Docker Desktop using Linux containers, kind, kubectl and Helm. Start Docker Desktop and wait for its engine. The first setup downloads packages, the application source, container images and the Chaos Mesh chart. Allow time before presenting.

```powershell
git clone https://github.com/shree1071/fulcrum-workbench.git
Set-Location fulcrum-workbench
.\hack\windows-demo.ps1 setup
```

If the repository is already cloned, open it and run `git pull --ff-only` before setup. If Git requests access, sign in with an account that can read both repositories. Setup uses the [Online Boutique release](https://github.com/shree1071/online-boutique-chaos/tree/82ad3b627445ec0dcf1b1660a0712552581a8c06/release) in a separate checkout under `%LOCALAPPDATA%\FulcrumDemo`. It saves the Go binary there and builds the UI into `ui/dist`.

The script creates the local `fulcrum-test` kind cluster if missing. It installs Boutique if the frontend deployment is absent and installs Chaos Mesh 2.8.9 if its controller is absent. It uses the lab’s containerd socket and one controller. Keep this disposable cluster dedicated to the demo. Setup can take several minutes. Rerun setup after pulling changes to rebuild the app, with the old Workbench stopped.

## Start the demo

**Terminal 1** serves the Workbench at [Incidents](http://127.0.0.1:8080/?workspace=investigations).

```powershell
.\hack\windows-demo.ps1 workbench
```

The default uses offline investigation replay. The storefront, Chaos Mesh experiment, HTTP probes and incident creation still run locally. For live AI analysis, set your own `GEMINI_API_KEY` in this terminal and run `.\hack\windows-demo.ps1 workbench -Live` instead. Use a clean shell without unrelated messaging integrations. The default attack uses direct HTTP detection. Prometheus and Grafana are optional and require the [separate monitoring setup](../README.md#add-prometheus-and-grafana).

**Terminal 2** keeps the two storefront URLs connected to the same frontend.

```powershell
.\hack\windows-demo.ps1 forward
```

**Terminal 3** checks the deployments, monitoring components and HTTP responses.

```powershell
.\hack\windows-demo.ps1 status
```

Look for ready frontend and currency deployments, running Chaos Mesh pods, HTTP 200 on the incident API and notice file, and HTTP 200 on both [8081](http://127.0.0.1:8081/) and [8082](http://127.0.0.1:8082/). If a port is busy, identify its owner before changing anything. Use Ctrl+C in the corresponding demo terminal to stop a previous demo process.

## On stage

Keep both server terminals running. In terminal 3, start the experiment.

```powershell
.\hack\demo-real-attack.ps1 attack
```

Open **BoutiqueStorefrontHTTP500** in Incidents. The probe starts the investigation on the first HTTP 500. Show the failed page and the evidence in the [presenter guide](JUDGE_LIVE_DEMO.md).

Run recovery even if incident submission failed.

```powershell
.\hack\demo-real-attack.ps1 recover
```

Recovery requests deletion of the named currency PodChaos and checks both ports immediately. It needs two consecutive successful rounds. If both still report server errors after five seconds, it requests one currency deployment restart. Kubernetes can continue draining old pods after the store works. Reload the catalogue and run `.\hack\windows-demo.ps1 status` for the deployment view.

If a forward is missing, restart terminal 2. If recovery cannot confirm service, inspect the lab in terminal 3.

```powershell
kubectl --context kind-fulcrum-test -n boutique get podchaos
kubectl --context kind-fulcrum-test -n boutique get pods -l app=currencyservice
kubectl --context kind-fulcrum-test -n boutique rollout status deployment/currencyservice --timeout=90s
```

After recovery, Ctrl+C in terminals 1 and 2 stops the local processes. The cluster remains available for the next demo.
