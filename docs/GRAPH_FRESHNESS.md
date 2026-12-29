# Keeping Lory’s service graph current

**Design recommendation.** Give Lory two views. The current graph answers “What depends on payment now?” A frozen investigation answers “What did we see when checkout failed?” Keep the original timestamps, source revisions and evidence IDs in that investigation so recovery never rewrites the incident.

## What each source can establish

| Source | Evidence and refresh rule |
| --- | --- |
| Repository or folder | Manifests describe intended dependencies. Replace a project’s declarations after a complete import. Keep the previous revision on failure. [GitHub’s tree API](https://docs.github.com/en/rest/git/trees#get-a-tree) flags incomplete listings with `truncated`. [Fulcrum’s importer](../ui/src/graphImport.ts) rejects those listings. |
| Kubernetes | A complete list gives a baseline for a cluster and namespace. For a watch-based collector, process additions, updates and deletions from that version. Rebuild from a new list if the watch expires with HTTP 410. [Kubernetes API concepts](https://kubernetes.io/docs/reference/using-api/api-concepts/#efficient-detection-of-changes) |
| Metrics | Track collection time separately from the latest sample time. A successful query can still return an older point. [Prometheus](https://prometheus.io/docs/prometheus/latest/querying/basics/#staleness) omits stale series. Show missing observations as unknown and retain the last reading only as historical evidence. |
| Connectors and tools | [Resolve AI](https://docs.resolve.ai/setup-and-integrations) combines deployment, observability, Git and collaboration context. For Fulcrum, distinguish declared integrations, configured connectors, individual tool results and delivery receipts. A configured Slack connector alone cannot demonstrate alert delivery. |

## Recommended reconciliation policy

1. Scope each fact by workspace, environment, service, relationship and source. Require a confirmed match before joining identically named services across environments.
2. Accept newer observations from the same source. Ignore late results from superseded refreshes. A failed read should mark that source stale without deleting unrelated facts. Show the last successful check and a retry action.
3. Use source-specific freshness windows. A repo revision remains useful until reimport, while a health sample can expire within a few collection intervals. A graph refresh must never advance timestamps for sources it did not read.
4. Traverse caller → dependency edges to choose what to inspect. Walk in reverse to find potentially affected callers. Require independent evidence before naming a cause. Preserve conflicts between declared configuration and observed behavior.

## Demo acceptance check

Start with [the service graph demo](SERVICE_GRAPH.md). Inspect checkout’s dependency on payment, capture a simulated payment failure in Lory, then recover. Confirm the current view shows recovery while the saved conversation retains the failure. Finally, interrupt the telemetry source in a test environment. The graph should show an aging reading and unknown current health. Reconnect and verify a new observation restores the current view.

## Interpreting point-in-time checks vs Prometheus scrapes

During a Chaos Mesh `pod-failure` experiment, an immediate `deployments` check (`EV-002`) can still report `currencyservice ready 1/1` seconds after `AllInjected=True` (`EV-001`), before Kubernetes readiness probes fail. Subsequent Prometheus scrapes (`EV-004`, `kube_deployment_status_replicas_unavailable{namespace="boutique"} > 0`) record the unavailable replica window. When reviewing `EV-005` (memory working set), a sharp drop after a brief bump typically marks a container restart rather than memory exhaustion.

## Storefront demo map scoping

`storefrontMap()` in `ui/src/incidentMap.ts` only activates when both the scenario ID and namespace match the expected demo (`boutique-currency-demo` in `boutique` for `currencyservice`, or `boutique-cart-demo` in `boutique-cart-demo` for `cartservice`). This prevents observations from an unrelated namespace or a recovered storefront from overwriting the recorded incident card.
