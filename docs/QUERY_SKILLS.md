# Show how Lory investigates

Start a new chat and ask “Why did payment latency spike? Check Grafana and Loki logs.” Open each **Loaded skill** row to see how Lory scopes its search. In the sandbox the model receives examples and sample telemetry. It cannot query your cluster.

In the live workbench, use an ordinary chat with connected telemetry for fresh queries. Inspect the evidence IDs and expand **View trace** for full tool arguments and results. Compare the query with the panel, time window and labels. A failed call or an example is never proof that a service is healthy. Incident reports use the evidence captured during the investigation. Graph conversations use graph tools.

## Teach a teammate

Open **Skills**, select a guide and send the command. The guide opens locally without a model call. **Try prompt** fills the composer so you can change the service before sending.

- `/skill grafana` shows how to identify the right panel.
- `/skill prometheus` explains rates and aggregation.
- `/skill loki` shows a scoped log search. Verify the log provider before using LogQL.

## Maintain the guides

Edit `internal/uiapi/query_skills.json` and rebuild both the Go binary and UI. Use patterns supported by both Go and JavaScript. Keep examples generic and free of credentials. The catalog grants no connector access.

References include [Prometheus query functions](https://prometheus.io/docs/prometheus/latest/querying/functions/) and [Loki query best practices](https://grafana.com/docs/loki/latest/query/bp-query/).

## Live metric snapshots attached by chat research

When researching an incident against a reachable Prometheus server, `internal/uiapi/chat_agent.go` attaches three 60-minute snapshots (`EV-004`–`EV-006`):

- **Unavailable Replicas (`boutique`):** `kube_deployment_status_replicas_unavailable{namespace="boutique"} > 0`
- **Memory Working Set by Service (MiB):** `sum by (pod) (container_memory_working_set_bytes{namespace="boutique",container!="",container!="POD"}) / 1048576`
- **Network Receive by Pod (bytes/s):** `sum by (pod) (rate(container_network_receive_bytes_total{namespace="boutique"}[2m]))`

## Explicit PR commands in demo incidents

For `boutique-currency-demo` and `boutique-cart-demo` incidents, `isDemoCommand()` in `ui/src/storefrontDemo.ts` matches explicit PR commands (`send pr`, `open a pr`, `create pr`). The UI omits prior chat history only for those commands so follow-up questions about an incident keep their normal conversation context.
