# Workbench API Reference

Routes registered by `NewHandler` in `internal/uiapi/http.go`. All endpoints live under `/api/` and return JSON except SSE event streams.

## State, events, incidents, and actions

| Method & Path | Handler | Purpose |
| --- | --- | --- |
| `GET /api/state` | `handleState` | Current workbench mode, configuration, and health summary |
| `GET /api/events` | `handleEvents` | Server-Sent Events stream for incident, PR, Slack, and MCP updates |
| `GET /api/incidents` | `handleListIncidents` | List recorded incidents |
| `POST /api/incidents/trigger` | `handleTriggerIncident` | Start an investigation from a scenario or storefront probe |
| `GET /api/incidents/{id}` | `handleGetIncident` | Retrieve a single incident record |
| `POST /api/incidents/{id}/diagnosis` | `handleReviewDiagnosis` | Confirm, reject, or correct a diagnosis |
| `POST /api/incidents/{id}/followup` | `handleFollowUpIncident` | Append a follow-up question or note to an incident |
| `POST /api/actions/{id}/dry-run` | `handleDryRunAction` | Preview a proposed remediation action |
| `POST /api/actions/{id}/approve` | `handleApproveAction` | Approve a pending remediation action |
| `POST /api/actions/{id}/reject` | `handleRejectAction` | Reject a pending remediation action |

## Slack, pull requests, and catalog

| Method & Path | Handler | Purpose |
| --- | --- | --- |
| `POST /api/slack/interact` | `handleSlackInteract` | Handle Slack interactive actions |
| `GET /api/slack/activity` | `handleSlackActivity` | List recorded Slack activity and threads |
| `POST /api/incidents/{id}/send-pr` | `handleSendPR` | Open a review PR for an eligible incident |
| `POST /api/prs/{number}/merge` | `handleMergePR` | Merge an open PR tracked by the workbench |
| `POST /api/prs/{number}/close` | `handleClosePR` | Close an open PR tracked by the workbench |
| `GET /api/catalog` | `handleCatalog` | List available scenarios and catalog entries |

## Connectors, Composio, and MCP

| Method & Path | Handler | Purpose |
| --- | --- | --- |
| `GET /api/connectors` | `handleConnectors` | List configured connectors and MCP servers |
| `POST /api/connectors/connect` | `handleConnectorConnect` | Connect or update a connector |
| `GET /api/composio/status` | `handleComposioStatus` | Inspect Composio integration status |
| `POST /api/composio/configure` | `handleComposioConfigure` | Configure Composio settings |
| `POST /api/composio/connect` | `handleComposioConnect` | Connect a Composio-backed integration |
| `POST /api/mcp/connect` | `handleMCPConnect` | Register and connect an MCP server |
| `POST /api/mcp/disconnect` | `handleMCPDisconnect` | Disconnect an MCP server |
| `POST /api/mcp/toggle` | `handleMCPToggle` | Enable or disable an MCP server |
| `POST /api/mcp/call` | `handleMCPCall` | Invoke a tool on a connected MCP server |

## Graph, observability, and chat

| Method & Path | Handler | Purpose |
| --- | --- | --- |
| `GET /api/graph/cluster` | `handleCluster` | Read live Kubernetes deployment topology and readiness |
| `POST /api/graph` | `handleGraph` | Analyze or reconcile an imported service graph |
| `GET /api/observability/status` | `handleObservabilityStatus` | Check Prometheus and Grafana connectivity |
| `POST /api/observability/configure` | `handleObservabilityConfigure` | Update observability endpoint settings |
| `POST /api/observability/snapshot` | `handleObservabilitySnapshot` | Fetch a time-windowed Prometheus metric snapshot |
| `POST /api/chat` | `handleChatAgent` | Run a Lory investigation or follow-up chat turn |

## Evaluation, fault injection, runbooks, and checks

| Method & Path | Handler | Purpose |
| --- | --- | --- |
| `POST /api/eval/compare` | `handleRunEval` | Run an evaluation comparison |
| `GET /api/eval/report` | `handleGetEval` | Retrieve the latest evaluation report |
| `GET /api/docker/status` | `handleDockerStatus` | Check Docker engine availability and containers |
| `POST /api/docker/fault` | `handleDockerFault` | Trigger or clear a Docker fault |
| `GET /api/chaos/status` | `handleChaosStatus` | Check lab Chaos Mesh status |
| `POST /api/chaos/inject` | `handleChaosInject` | Inject or remove a Chaos Mesh experiment |
| `GET /api/runbooks` | `handleListRunbooks` | List saved runbooks |
| `POST /api/runbooks` | `handleAddRunbook` | Add a runbook entry |
| `DELETE /api/runbooks/{id}` | `handleDeleteRunbook` | Delete a runbook entry |
| `GET /api/checks` | `handleListChecks` | List configured checks |
| `POST /api/checks` | `handleAddCheck` | Add a check |
| `POST /api/checks/run-all` | `handleRunAllChecks` | Execute all enabled checks |
| `POST /api/checks/{id}/run` | `handleRunCheck` | Execute a single check |
| `POST /api/checks/{id}/toggle` | `handleToggleCheck` | Enable or disable a check |
| `DELETE /api/checks/{id}` | `handleDeleteCheck` | Delete a check |

## Telemetry, Grafana webhooks, and learning loop

| Method & Path | Handler | Purpose |
| --- | --- | --- |
| `GET /api/telemetry` | `handleTelemetry` | Fetch current service health, edges, and recent events |
| `GET /api/telemetry/stream` | `handleTelemetryStream` | Stream live telemetry snapshots over SSE |
| `POST /api/webhooks/grafana` | `handleGrafanaWebhook` | Receive and correlate Grafana alert webhooks |
| `GET /api/webhooks/grafana/status` | `handleGrafanaWebhookStatus` | Inspect webhook counters and recent routing decisions |
| `POST /api/learning/sync` | `handleSyncLearningLoop` | Synchronize resolved incident learnings |
