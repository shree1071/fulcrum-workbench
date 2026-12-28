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

See [PITCH_AND_EVIDENCE.md](PITCH_AND_EVIDENCE.md) for the verified query-language adoption research cited in the deck and [DEMO_COMMANDS.md](DEMO_COMMANDS.md) for the 30-command live demo runbook.
