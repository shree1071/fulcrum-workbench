# Demo the Service Graph

## Incident navigation and model usage

**Incidents** shows a searchable list. Open a row to see the suspected cause and the graph. The Slack preview’s **View incident graph** opens that same incident. Browser Back returns to the previous view. The tab retains up to 30 captured paths. Completed investigations can also use their saved chat path. The graph labels current topology separately when there is no capture.

Graph import, layout, health matching and incident navigation run without a language model. **Research issue** starts or reopens a Lory conversation. The model receives a summary of the path with evidence and relevant source details. The UI keeps full chart samples. Automatic incident investigation can still use the model independently of opening the graph.

To include a graph link on new Slack alerts set `FULCRUM_WORKBENCH_URL` in the workbench process to the HTTPS base URL of the operator UI. Local testing also accepts `http://127.0.0.1:8080`. A loopback link works only on the same machine. With no URL, Slack still delivers alerts without a link.

For the linked workspace repository, select **Repository topology** to inspect every imported service. Use **Fit graph** or **Full screen** for larger maps. Return to the repository name to simulate an outage. Other projects start with unknown health in the sandbox.

## Website outage walkthrough

1. Open **Explore demo → Service Graph → Import repository**, paste **https://github.com/shree1071/online-boutique-chaos** and choose **Build graph**. Fulcrum matches the workspace repository on its default branch. The monitored services stay on the same map. Expand **GitHub coverage** for dependencies that have no measurements.
2. Choose **Simulate website outage**. Read the frontend HTTP 500 alert and inspect payment. The telemetry and Slack messages in this exercise are samples. The GitHub manifests come from the public repository.
3. Choose **View incident**. Expand **Infrastructure Knowledge Graph** and select the change, suspect, checkout metric and alert. Read “called by” from payment back to the frontend. A captured path shows the investigation snapshot even after recovery. **Open service map** shows current health. Follow **Slack preview → Research in Lory**. The investigation retains the dependency path, observed errors and source revision. Open the report to review the suspected change.
4. Choose **Preview fix PR** and inspect the payment configuration change. Open the Slack preview to check the same thread. **Merge sample PR** simulates recovery. Return to the map and compare it with the captured outage in Lory.

Use in-app navigation during this exercise. The sample fault and preview thread live in memory and reset on a page reload. No external Slack or GitHub writes occur in the demo.

## Other repositories

1. Open **Explore demo → Service Graph → Graph inputs**. Show the dependency count, telemetry coverage and workspace connections. A connection means a source is available or simulated. Open a specific investigation to show which tools actually ran.
2. Click **Import repository**. Paste https://github.com/GoogleCloudPlatform/microservices-demo/tree/main/release and choose **Build graph**. Select **paymentservice**. Click the **GitHub** badge to see the manifest and revision. Imported services stay unknown until a matching health reading arrives.
3. Choose **Simulate outage**. Show the potential callers in the service inspector. Explain that the arrows show dependency direction and the reverse traversal identifies possible impact. End the simulation before switching views.
4. Switch back to **Online Boutique** in Service Graph and choose **PodChaos (payment)** in the isolated demo. Select payment, inspect the source badges, then open **Incidents**. Choose **Research issue** and use **Replay path** in Lory. Return to Service Graph, recover, and reopen Lory to compare current health with saved evidence.
5. For the update demo, reimport a changed folder or choose **Refresh GitHub** after a manifest change. Expand **Last refresh**. It compares services, dependency links and declared integration names. An unsuccessful import preserves the prior graph.

Live views expire telemetry frames after 30 seconds. The backend also checks Prometheus scrape timestamps separately. Repository snapshots change on explicit refresh. See [graph freshness research](GRAPH_FRESHNESS.md) for the rationale.


## Live Kubernetes demo on Docker Desktop

For the local kind cluster, run the following from the Fulcrum root. Supply the path to a file that defines GEMINI_API_KEY when it is not already in the process environment.

```powershell
npm.cmd --prefix ui run build
.\hack\live-workbench.ps1 -Context kind-fulcrum-test -Namespace boutique -GeminiEnvPath ..\runlore\.env
```

Choose **Map a repository** and **Live cluster**. The server uses the pinned FULCRUM_GRAPH_KUBE_CONTEXT and FULCRUM_GRAPH_NAMESPACE. A fresh tab loads this view automatically when configured. Choose **Kubernetes** as the source after importing a repository to compare those names against the same runtime.

Each Deployment becomes a node. For example, checkoutservice has PAYMENT_SERVICE_ADDR pointing to paymentservice. Matching the hostname to a deployment in this namespace produces a directed edge. Select paymentservice and look under **Used by** to see the setting. Labels show ready replicas out of desired replicas. Restart counts refer to current pods matched by the app or app.kubernetes.io/name label. A deployment requesting zero replicas is shown as scaled. It is excluded from fault propagation. The map does not infer calls from packets, or resolve arbitrary Kubernetes Service aliases.

For Online Boutique the server reads up to 2,000 recent log lines (1 MB) from one frontend pod. It separates recognized health endpoints from application responses. Application 5xx responses in the last two minutes flag frontend as degraded even when its pod is ready. HTTP percentiles describe the sampled responses. No sample means no latency estimate. A rolling window can age out an error without proving recovery.

The server needs read access to deployments and pods and optional frontend logs. No changes to replicas or traffic are required. The graph sends aggregate evidence to Gemini when you request an investigation. Raw request URLs, session IDs and deployment environment values are excluded from the cluster graph response.

## Standalone import

From the repository root, build and run the workbench in PowerShell.

```powershell
npm.cmd --prefix ui ci
npm.cmd --prefix ui run build
go run ./cmd/fulcrum workbench -addr 127.0.0.1:8080 -ui-dir ui/dist
```

1. Open [Fulcrum](http://127.0.0.1:8080). Click **Simulate outage** to show how a payments failure can affect checkout and storefront. Restore the service.
2. Click **Import repository** and paste [the release folder](https://github.com/GoogleCloudPlatform/microservices-demo/tree/main/release) and click **Build graph**. For a network-free import choose the local `demo-ecommerce` folder.
3. Choose **paymentservice** in Find service. The local equivalent is **redis**. Walk through the **Used by** list, or switch to **Full graph**.
4. Click **Simulate outage** on the dependency. Its callers turn amber. Animated red links show the potential failure path. Choose a caller such as **frontend** and click **Trace simulation**. Inspect the graph traversal in chat. This exercise uses synthetic status and deterministic traversal, without changing any services.
5. Reopen **Service Graph** to return to live health. The imported graph stays in the browser tab. Reimport after manifest changes.

## Bring real telemetry

Use one source per view. Auto selects Prometheus if configured, otherwise Docker. A fresh poll starts five seconds after each response while the page is open.

- **Docker** uses the engine accessible to the Go process. To run the bundled example locally, start Docker and run `docker compose -f demo-ecommerce/docker-compose.yml up -d --build`. Import that folder and select Docker. The service label or standalone container name must match. The top-level Compose project name, if present, scopes the lookup. Running containers can still return application errors. Stopped and unhealthy containers appear down. Removed containers have unknown status. Clean up the example with `docker compose -f demo-ecommerce/docker-compose.yml down`.
- **Prometheus** uses a server-side URL. Set `$env:FULCRUM_GRAPH_PROMETHEUS_URL = 'http://127.0.0.1:9090'` before starting Fulcrum. Use a Prometheus instance scoped to the intended environment. The latest sample of `up[2m]` matches by the first populated label among `service`, `service_name` and `job`. A failed scrape appears down. Mixed replicas appear degraded. Stale or missing targets stay unknown.
- **Investigate with Lory** takes a fresh snapshot and traces the selected component. With Gemini configured, the model receives graph evidence and can call the read-only traversal tool. Without a key the server generates a deterministic report. No remediation is executed.

## Import boundaries

Public GitHub repositories use the default branch or a folder URL with a single-segment ref. For private code, select a local checkout. The browser reads manifests and sends service names, edges and scope to the workbench. The graph is in memory and session storage. No Neo4j installation is required.

Compose dependencies, environment endpoints, Kubernetes workload names and local npm dependencies are inferred links. They do not prove traffic or causation. Same-name nodes merge, so select a single environment or subfolder. Limits are 200 files, 500 KiB each, 4 MB total, 100 nodes and 300 edges.

Run `go test ./internal/uiapi -run Graph` and, from `ui`, `node --experimental-strip-types --test discover.test.mjs` on Node 22.14 or newer.

## Research in Lory

Use **Research issue** on an incident or a failing Online Boutique service. Lory waits for the investigation to finish. Click the blue underlined Markdown filename to open its report alongside chat. Click a source ID to inspect the original evidence. Hover or focus a citation to preview it. The side panel offers Markdown source, preview, copy and download.

A report captures a point in time. The browser keeps the last 25 turns in tab storage when space allows. Download important reports before closing the tab. With Gemini enabled, follow-up questions can include up to 12,000 characters from the open document. Offline reports and simulated outages use deterministic evidence summaries.

The PR controls operate on the selected incident and require explicit confirmation in chat. The workbench GitHub integration determines the destination repository. Importing a graph does not grant repository write access.

## Slack threads

Configure SLACK_BOT_TOKEN and SLACK_CHANNEL (use the Slack channel ID) for live incident threads. Configure SLACK_APP_TOKEN and Socket Mode with message subscriptions for incoming replies. Restart the workbench after changing configuration. Webhook-only notifications cannot provide an interactive thread root.

Expand the incident thread in Lory or open Slack & KB PRs. **Send to Slack** posts to the linked thread. **Add local note** stays in the workbench and retains the existing KB capture behavior. Socket event retries are deduplicated for 15 minutes. This is session-local synchronization, without history backfill or edit/delete replay.

## Storefront incident map vs dependency graph

For `boutique-currency-demo` and `boutique-cart-demo` incidents, the UI builds a recorded `StorefrontMap` card (`ui/src/components/StorefrontMap.tsx`) from the incident's own `podchaos`, `deployments`, `storefront`, and `frontend_logs` tool outputs. This preserves the point-in-time failure summary even after the cluster recovers.

For non-cart incidents—including `boutique-currency-demo`—the page also renders `IncidentGraph` (**Infrastructure Knowledge Graph**) right below the postmortem panel so operators can inspect the target service, upstream callers (`checkout`, `catalog`, `frontend`), correlated alerts, and live or captured topology side by side.

### Pull request node behavior

`IncidentGraph` only renders a right-hand `PR` node when an actual pull request is attached to the incident (`incident.pull_request`). Proposed `suggested_action` text is kept in the postmortem and investigation timeline panels rather than drawn as a synthetic `Action` node in the dependency graph.
