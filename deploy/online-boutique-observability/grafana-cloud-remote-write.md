# Optional: Push Google Online Boutique metrics from local Prometheus to Grafana Cloud Free.
#
# 1. Sign up free at https://grafana.com/products/cloud/ (Free forever tier).
# 2. In Grafana Cloud -> My Account -> Prometheus -> "Details", copy:
#    - Remote Write Endpoint (e.g. https://prometheus-prod-XX-prod-XX-0.grafana.net/api/prom/push)
#    - Username / Instance ID (numeric)
#    - Create an Access Policy Token with `metrics:write` (and `metrics:read` / `stacks:read` if querying from Fulcrum).
# 3. Create the secret in your cluster (never commit real tokens!):
#    kubectl -n monitoring create secret generic grafana-cloud-rw `
#      --from-literal=username='<INSTANCE_ID>' `
#      --from-literal=password='<GRAFANA_CLOUD_TOKEN>'
# 4. Add this block at the top level of prometheus.yml in 02-prometheus.yaml
#    (keep the filter so you stay well under the Free tier 10k active series limit!):
#
#    remote_write:
#      - url: https://prometheus-prod-XX-prod-XX-0.grafana.net/api/prom/push
#        basic_auth:
#          username: "<INSTANCE_ID>"
#          password_file: /etc/grafana-cloud/password
#        write_relabel_configs:
#          - source_labels: [namespace]
#            regex: "(boutique|monitoring)"
#            action: keep
#
# 5. Mount the secret into deployment/prometheus at /etc/grafana-cloud (readOnly: true).
# 6. Point Fulcrum at your hosted Grafana Cloud stack:
#    - UI: Connectors & MCP -> Grafana & Prometheus -> Setup details
#    - Or env vars:
#        $env:GRAFANA_URL = 'https://<your-stack>.grafana.net'
#        $env:GRAFANA_API_KEY = '<GRAFANA_CLOUD_SERVICE_ACCOUNT_TOKEN>'
#        $env:GRAFANA_DATASOURCE_UID = 'grafanacloud-prom'
#        $env:PROMETHEUS_URL = 'http://127.0.0.1:9090'   # keep fast local queries, or swap to Grafana Cloud Mimir!
