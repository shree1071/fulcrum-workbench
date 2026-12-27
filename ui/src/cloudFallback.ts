import { readLibrary, writeLibrary, procedureSteps } from './runbookLibrary';
import type {
  ActionView,
  AuditEntry,
  BoutiqueChaosStatus,
  CatalogEntryView,
  ChaosExperiment,
  ComposioConnectResult,
  ComposioStatus,
  ConnectorView,
  DiagnosisReviewStatus,
  DockerEcommerceStatus,
  EvalCompareReport,
  IncidentRecord,
  MCPCallResult,
  MCPServerView,
  RunbookCheck,
  RunbookEntry,
  ScenarioSpec,
  ServiceEdge,
  ServiceTelemetry,
  SlackActivitySnapshot,
  SystemState,
  TelemetrySnapshot,
} from './types';

const nowIso = () => new Date().toISOString();

const SCENARIOS: ScenarioSpec[] = [
  {
    id: 'gitops-bad-rollout',
    name: 'GitOps Bad Rollout (Nonexistent Image)',
    category: 'gitops-change',
    severity: 'critical',
    environment: 'prod',
    namespace: 'boutique',
    workload: 'checkoutservice',
    alert_name: 'KubePodCrashLooping',
    prompt: 'Investigate checkoutservice ImagePullBackOff / CrashLoopBackOff after GitOps rollout.',
    fault_injection_cmd: 'kubectl -n boutique set image deploy/checkoutservice server=gcr.io/demo/checkout:v9.9.9-missing',
    known_root_cause: 'PR #482 bumped checkoutservice image tag to non-existent v9.9.9-missing.',
    expected_change_ref: 'PR #482 (aaa111..bbb222)',
  },
  {
    id: 'cilium-egress-deny',
    name: 'Cilium NetworkPolicy Blocking Payment Egress',
    category: 'network-policy',
    severity: 'critical',
    environment: 'prod',
    namespace: 'boutique',
    workload: 'paymentservice',
    alert_name: 'PaymentGatewayErrors',
    prompt: 'Diagnose sudden TLS dial timeouts from paymentservice to Stripe gateway.',
    fault_injection_cmd: 'kubectl -n boutique apply -f hack/faults/payment-egress-deny.yaml',
    known_root_cause: 'CiliumNetworkPolicy payment-egress-deny dropped TCP/443 egress.',
    expected_change_ref: 'CiliumNetworkPolicy/payment-egress-deny',
  },
  {
    id: 'redis-oomkill',
    name: 'Helm Bump Lowered Redis Memory Limit (OOMKilled)',
    category: 'resource-saturation',
    severity: 'critical',
    environment: 'prod',
    namespace: 'boutique',
    workload: 'cartservice',
    alert_name: 'KubeContainerOOMKilled',
    prompt: 'cartservice pods terminating with exitCode=137 under peak checkout load.',
    fault_injection_cmd: 'helm upgrade cartservice --set resources.limits.memory=128Mi',
    known_root_cause: 'Helm rev 19 reduced memory limit from 512Mi to 128Mi causing OOMKilled.',
    expected_change_ref: 'Helm rev 19 (88f10b)',
  },
  {
    id: 'missing-telemetry-logs-down',
    name: 'Missing Logs Backend (VictoriaLogs 503 Resilience)',
    category: 'resilience',
    severity: 'warning',
    environment: 'prod',
    namespace: 'boutique',
    workload: 'shippingservice',
    alert_name: 'ShippingServiceHigh5xx',
    prompt: 'Investigate elevated 5xx on shippingservice while VictoriaLogs returns 503.',
    fault_injection_cmd: 'kubectl -n monitoring scale deploy/victorialogs --replicas=0',
    known_root_cause: 'GitOps PR #419 lowered worker concurrency; VictoriaLogs outage isolated in data_gaps.',
    expected_change_ref: 'PR #419 (55d21a)',
    has_missing_data: true,
  },
  {
    id: 'online-boutique-payment-pod-kill',
    name: 'Online Boutique PaymentService PodChaos & Config Drift',
    category: 'dependency-outage',
    severity: 'critical',
    environment: 'sandbox',
    namespace: 'boutique',
    workload: 'paymentservice',
    alert_name: 'ChaosMesh_PodChaos_payment',
    prompt: 'Investigate cascading checkout 5xx after Chaos Mesh PodChaos + commit 14d3432 on paymentservice.',
    fault_injection_cmd: 'kubectl apply -n boutique -f deploy/online-boutique-chaos/01-payment-pod-kill.yaml',
    known_root_cause: 'Commit 14d3432 set signingProfile=v9-missing & circuitBreakerEnabled=false alongside PodChaos kill.',
    expected_change_ref: '14d3432 (shree1071/online-boutique-chaos)',
  },
  {
    id: 'redis-cart-cpu-stress',
    name: 'Redis cart CPU saturation slows checkout',
    category: 'dependency-outage',
    severity: 'critical',
    environment: 'sandbox',
    namespace: 'boutique',
    workload: 'redis-cart',
    alert_name: 'ChaosMesh_StressChaos_inventory',
    prompt: 'Investigate Redis CPU pressure and cart latency.',
    fault_injection_cmd: 'kubectl apply -n boutique -f deploy/online-boutique-chaos/04-redis-cart-cpu-stress.yaml',
    known_root_cause: 'StressChaos saturated redis-cart, delaying cart lookups and checkout.',
    expected_change_ref: 'StressChaos/redis-cart-cpu-stress',
  },
  {
    id: 'online-boutique-checkout-network-delay',
    name: 'Online Boutique Checkout NetworkChaos 1500ms Partition',
    category: 'network-policy',
    severity: 'critical',
    environment: 'sandbox',
    namespace: 'boutique',
    workload: 'checkoutservice',
    alert_name: 'ChaosMesh_NetworkChaos_checkout',
    prompt: 'Checkout p95 jumped past 1,500ms following NetworkChaos CRD application.',
    fault_injection_cmd: 'kubectl apply -n boutique -f deploy/online-boutique-chaos/02-checkout-network-delay.yaml',
    known_root_cause: 'NetworkChaos online-boutique-frontend-currency-partition injected 1500ms jitter.',
    expected_change_ref: 'NetworkChaos/boutique-checkout-delay',
  },
  {
    id: 'currency-service-grpc-abort',
    name: 'CurrencyService gRPC :7000 Unavailable Crash',
    category: 'dependency-outage',
    severity: 'critical',
    environment: 'sandbox',
    namespace: 'boutique',
    workload: 'currencyservice',
    alert_name: 'FrontendCurrencyRpcUnavailable',
    prompt: 'Online Boutique storefront returns HTTP 500 (/src/handlers.go:64 could not retrieve currencies).',
    fault_injection_cmd: 'kubectl apply -n boutique -f deploy/online-boutique-chaos/07-currency-pod-failure.yaml',
    known_root_cause: 'PodChaos online-boutique-currency-pod-failure stopped currencyservice :7000 gRPC endpoint.',
    expected_change_ref: 'PodChaos/online-boutique-currency-pod-failure',
  },
  {
    id: 'payment-signing-config-regression',
    name: 'Payment Signing Profile Config Regression (commit 14d3432)',
    category: 'gitops-change',
    severity: 'critical',
    environment: 'sandbox',
    namespace: 'boutique',
    workload: 'paymentservice',
    alert_name: 'PaymentConfigValidationError',
    prompt: 'paymentservice CrashLoopBackOff immediately after config update in online-boutique-chaos.',
    fault_injection_cmd: 'git commit src/paymentservice/payment-config.json (signingProfile=v9-missing)',
    known_root_cause: 'Commit 14d3432 updated src/paymentservice/payment-config.json to invalid v9-missing.',
    expected_change_ref: 'commit 14d3432 -> Fix PR #6',
  },
  {
    id: 'secret-rotation-mismatch',
    name: 'Mounted Kubernetes Secret Checksum Drift',
    category: 'gitops-change',
    severity: 'warning',
    environment: 'staging',
    namespace: 'boutique',
    workload: 'emailservice',
    alert_name: 'SMTPAuthRejected',
    prompt: 'emailservice returning 401 after secret rotation without deployment pod template hash bump.',
    fault_injection_cmd: 'kubectl -n boutique create secret generic smtp-creds --dry-run=client -o yaml | kubectl apply -f -',
    known_root_cause: 'Secret smtp-creds rotated out-of-band without pod-template checksum annotation update.',
    expected_change_ref: 'Event SecretUpdated/boutique',
  },
  {
    id: 'redis-connection-pool-exhaustion',
    name: 'Checkout Connection Pool Exhaustion (pool_size 50 -> 10)',
    category: 'resource-saturation',
    severity: 'critical',
    environment: 'prod',
    namespace: 'boutique',
    workload: 'checkoutservice',
    alert_name: 'RedisPoolSaturation',
    prompt: 'checkoutservice queuing requests and timing out on Redis semaphore acquisition.',
    fault_injection_cmd: 'git commit config/redis.yaml (pool_size: 10)',
    known_root_cause: 'Pool max_connections reduced from 50 to 10 in config/redis.yaml causing semaphore timeouts.',
    expected_change_ref: 'PR #319 (7c91f2)',
  },
  {
    id: 'coredns-ndots-resolution-storm',
    name: 'CoreDNS ndots:5 External TLS Resolution Storm',
    category: 'network-policy',
    severity: 'warning',
    environment: 'prod',
    namespace: 'boutique',
    workload: 'shippingservice',
    alert_name: 'CoreDNSLatencySpike',
    prompt: 'shippingservice outbound carrier webhooks failing intermittently with UDP DNS timeouts.',
    fault_injection_cmd: 'kubectl -n boutique patch deploy/shippingservice (dnsConfig ndots=5)',
    known_root_cause: 'Deployment patch bumped ndots from 2 to 5, multiplying CoreDNS search-path amplification 6x.',
    expected_change_ref: 'DeployRev/shippingservice-42',
  },
  {
    id: 'liveness-probe-misconfigured-timeout',
    name: 'Aggressive Liveness Probe Timeout Restart Loop',
    category: 'gitops-change',
    severity: 'warning',
    environment: 'prod',
    namespace: 'boutique',
    workload: 'recommendationservice',
    alert_name: 'KubePodRestartsHigh',
    prompt: 'recommendationservice restarting every 40 seconds despite normal heap usage.',
    fault_injection_cmd: 'kubectl -n boutique patch deploy/recommendationservice (timeoutSeconds=1)',
    known_root_cause: 'Manifest patch lowered livenessProbe.timeoutSeconds from 5s to 1s during JVM GC pause.',
    expected_change_ref: 'PR #501 (d82e11)',
  },
  {
    id: 'otel-collector-drop-overload',
    name: 'OTel Collector Partial Span Drop Under Burst',
    category: 'resilience',
    severity: 'warning',
    environment: 'staging',
    namespace: 'monitoring',
    workload: 'productcatalogservice',
    alert_name: 'CatalogTailLatencyDrift',
    prompt: 'productcatalogservice p95 elevated while 40% of trace spans dropped at collector.',
    fault_injection_cmd: 'kubectl -n monitoring set env deploy/otel-collector GOMEMLIMIT=64MiB',
    known_root_cause: 'Memory-capped collector dropped spans (recorded in data_gaps); catalog latency traced via PromQL.',
    expected_change_ref: 'Helm/otel-collector rev 8',
    has_missing_data: true,
  },
  {
    id: 'simulated-gemini-429-rate-limit',
    name: 'Gemini API HTTP 429 / 503 Backoff Recovery Stress',
    category: 'resilience',
    severity: 'warning',
    environment: 'sandbox',
    namespace: 'boutique',
    workload: 'paymentservice',
    alert_name: 'RateLimitStressCheck',
    prompt: 'Verify bounded exponential backoff, retry telemetry, and explicit failure transparency under HTTP 429.',
    fault_injection_cmd: 'POST /api/incidents/trigger { "simulate_429": true }',
    known_root_cause: 'Bounded retry controller absorbed 2 HTTP 429/503 responses and recovered investigation cleanly.',
    expected_change_ref: 'ratelimit/exponential-jitter',
    simulates_429: true,
  },
];

const DEFAULT_CONNECTORS: ConnectorView[] = [
  { id: 'composio', name: 'Composio Managed Auth', category: 'AI & Control', status: 'ready', detail: 'Managed OAuth & 250+ MCP toolkits (Slack, GitHub, PagerDuty, Jira, Datadog, Sentry)', config_hint: 'COMPOSIO_API_KEY=...' },
  { id: 'gemini', name: 'Google Gemini API', category: 'AI & Control', status: 'simulated', detail: 'Cloud replay active on static Vercel preview (run fulcrum workbench locally for live Gemini streaming)', config_hint: 'GEMINI_API_KEY=...', icon_path: '/logos/google.svg' },
  { id: 'mcp-server', name: 'Fulcrum MCP Server (/mcp)', category: 'AI & Control', status: 'connected', detail: 'Exposes kb_search, kb_get, gitops_what_changed, and fulcrum_incidents over Streamable HTTP', config_hint: 'POST /mcp', endpoint: '/mcp' },
  { id: 'kubectl', name: 'Kubernetes & GitOps', category: 'Infrastructure', status: 'connected', detail: 'Read-only pod, Deployment, Event, Chaos Mesh CRD & Flux/ArgoCD diff inspection', config_hint: 'gitops.engine: flux | argocd', icon_path: '/logos/kubernetes.svg' },
  { id: 'gcp', name: 'Google Cloud', category: 'Infrastructure', status: 'ready', detail: 'GKE clusters, Cloud Logging (via Composio), Cloud Monitoring, and Vertex AI', config_hint: 'Composio google_cloud_logging', icon_path: '/logos/gcp.svg', composio_slug: 'google_cloud_logging' },
  { id: 'aws', name: 'AWS & CloudWatch', category: 'Infrastructure', status: 'ready', detail: 'EKS clusters, CloudWatch SNS alarms, and IAM change tracking', config_hint: 'AWS_ROLE_ARN', icon_path: '/logos/aws.ico' },
  { id: 'azure', name: 'Microsoft Azure', category: 'Infrastructure', status: 'ready', detail: 'AKS clusters and Azure Monitor alerts', config_hint: 'AZURE_TENANT_ID', icon_path: '/logos/azure.ico' },
  { id: 'cloudflare', name: 'Cloudflare', category: 'Infrastructure', status: 'ready', detail: 'WAF events, DNS records, and origin 502 triage', config_hint: 'CF_API_TOKEN', icon_path: '/logos/cloudflare.svg' },
  { id: 'tailscale', name: 'Tailscale', category: 'Infrastructure', status: 'ready', detail: 'Tailnet reachability and ACL diffs', config_hint: 'TAILSCALE_OAUTH_CLIENT_ID', icon_path: '/logos/tailscale.svg' },
  { id: 'grafana', name: 'Grafana & Prometheus', category: 'Monitoring', status: 'connected', detail: 'PromQL time-series anomaly queries, Tempo traces, and alert rules', config_hint: 'GRAFANA_URL', icon_path: '/logos/grafana.svg' },
  { id: 'datadog', name: 'Datadog', category: 'Monitoring', status: 'ready', detail: 'Datadog logs, APM flamegraphs, and monitor alerts', config_hint: 'DD_API_KEY + DD_APP_KEY', icon_path: '/logos/datadog.svg', composio_slug: 'datadog' },
  { id: 'elastic', name: 'Elastic Cloud', category: 'Monitoring', status: 'ready', detail: 'Elasticsearch logs and Kibana alerting rules', config_hint: 'ELASTIC_CLOUD_ID', icon_path: '/logos/elastic.svg' },
  { id: 'splunk', name: 'Splunk', category: 'Monitoring', status: 'ready', detail: 'SPL log search and saved correlation searches', config_hint: 'SPLUNK_BASE_URL', icon_path: '/logos/splunk.svg' },
  { id: 'sentry', name: 'Sentry', category: 'Monitoring', status: 'ready', detail: 'Stacktraces, regression commits, and release error spikes', config_hint: 'SENTRY_AUTH_TOKEN', icon_path: '/logos/sentry.svg', composio_slug: 'sentry' },
  { id: 'dynatrace', name: 'Dynatrace', category: 'Monitoring', status: 'ready', detail: 'Davis problem notifications and trace spans', config_hint: 'DT_ENV_URL', icon_path: '/logos/dynatrace.svg' },
  { id: 'newrelic', name: 'New Relic', category: 'Monitoring', status: 'ready', detail: 'NRQL metrics, logs, and NerdGraph alert issues', config_hint: 'NEW_RELIC_API_KEY', icon_path: '/logos/newrelic.svg' },
  { id: 'netdata', name: 'Netdata', category: 'Monitoring', status: 'ready', detail: 'Per-second node telemetry and cgroup saturation', config_hint: 'NETDATA_CLOUD_TOKEN', icon_path: '/logos/netdata.svg' },
  { id: 'coroot', name: 'Coroot', category: 'Monitoring', status: 'ready', detail: 'eBPF service maps and SLO burn rate diagnostics', config_hint: 'COROOT_URL', icon_path: '/logos/coroot.svg' },
  { id: 'thousandeyes', name: 'ThousandEyes', category: 'Monitoring', status: 'ready', detail: 'BGP path visualization and DNS/HTTP synthetic probes', config_hint: 'THOUSANDEYES_BEARER_TOKEN', icon_path: '/logos/thousandeyes.svg' },
  { id: 'pagerduty', name: 'PagerDuty', category: 'Incident Management', status: 'ready', detail: 'Trigger grounded Fulcrum RCA from PagerDuty v3 webhooks', config_hint: 'PAGERDUTY_WEBHOOK_SECRET', icon_path: '/logos/pagerduty.svg', composio_slug: 'pagerduty' },
  { id: 'opsgenie', name: 'OpsGenie / JSM', category: 'Incident Management', status: 'ready', detail: 'On-call schedule lookup and alert deduplication', config_hint: 'OPSGENIE_API_KEY', icon_path: '/logos/opsgenie.svg' },
  { id: 'incidentio', name: 'incident.io', category: 'Incident Management', status: 'ready', detail: 'Severity-filtered RCA dispatch and timeline sync', config_hint: 'INCIDENT_IO_API_KEY', icon_path: '/logos/incidentio.svg' },
  { id: 'servicenow', name: 'ServiceNow', category: 'Incident Management', status: 'ready', detail: 'Investigate ITSM tickets and write work notes', config_hint: 'SERVICENOW_INSTANCE', icon_path: '/logos/servicenow.svg' },
  { id: 'bigpanda', name: 'BigPanda', category: 'Incident Management', status: 'ready', detail: 'Ingest pre-correlated alert clusters', config_hint: 'BIGPANDA_API_KEY', icon_path: '/logos/bigpanda.svg' },
  { id: 'github', name: 'GitHub & Fix PRs', category: 'Development', status: 'connected', detail: 'shree1071/online-boutique-chaos diffs & fulcrum-sre[bot] Fix PRs', config_hint: 'GITHUB_APP_ID + .pem', icon_path: '/logos/github.svg', composio_slug: 'github' },
  { id: 'gitlab', name: 'GitLab', category: 'Development', status: 'ready', detail: 'Merge request diffs and CI pipeline failures', config_hint: 'GITLAB_TOKEN', icon_path: '/logos/gitlab.svg', composio_slug: 'gitlab' },
  { id: 'bitbucket', name: 'Bitbucket', category: 'Development', status: 'ready', detail: 'Repository commits and deployment PRs', config_hint: 'BITBUCKET_APP_PASSWORD', icon_path: '/logos/bitbucket.svg', composio_slug: 'bitbucket' },
  { id: 'jenkins', name: 'Jenkins', category: 'CI/CD', status: 'ready', detail: 'Inspect failing pipeline stages and builds', config_hint: 'JENKINS_URL', icon_path: '/logos/jenkins.svg' },
  { id: 'spinnaker', name: 'Spinnaker', category: 'CI/CD', status: 'ready', detail: 'Correlate canary rollouts with latency spikes', config_hint: 'SPINNAKER_GATE_URL', icon_path: '/logos/spinnaker.svg' },
  { id: 'slack', name: 'Slack ChatOps', category: 'Communication', status: 'connected', detail: 'Socket Mode compact cards & @fulcrum thread PR escalation', config_hint: 'SLACK_BOT_TOKEN', icon_path: '/logos/slack.png', composio_slug: 'slack' },
  { id: 'teams', name: 'Microsoft Teams', category: 'Communication', status: 'ready', detail: 'Adaptive Cards for @fulcrum mentions and approvals', config_hint: 'TEAMS_WEBHOOK_URL', icon_path: '/logos/teams.svg', composio_slug: 'microsoft_teams' },
  { id: 'google-chat', name: 'Google Chat', category: 'Communication', status: 'ready', detail: 'Post grounded incident summaries into Spaces', config_hint: 'GOOGLE_CHAT_WEBHOOK_URL', icon_path: '/logos/google-chat.svg', composio_slug: 'google_chat' },
  { id: 'jira', name: 'Jira', category: 'Documentation', status: 'ready', detail: 'Link postmortem action items and release tickets', config_hint: 'ATLASSIAN_API_TOKEN', icon_path: '/logos/jira.svg', composio_slug: 'jira' },
  { id: 'confluence', name: 'Confluence', category: 'Documentation', status: 'ready', detail: 'Index team runbooks for unified instant recall', config_hint: 'ATLASSIAN_API_TOKEN', icon_path: '/logos/confluence.svg', composio_slug: 'confluence' },
  { id: 'notion', name: 'Notion', category: 'Documentation', status: 'ready', detail: 'Export postmortems and sync SOP pages', config_hint: 'NOTION_INTEGRATION_TOKEN', icon_path: '/logos/notion.svg', composio_slug: 'notion' },
];

const DEFAULT_SERVERS: MCPServerView[] = [
  {
    id: 'fulcrum-local',
    name: 'Fulcrum Built-in MCP Server',
    transport: 'builtin',
    url: '/mcp',
    status: 'connected',
    connected_at: nowIso(),
    tools: [
      { name: 'gitops_what_changed', full_name: 'fulcrum-local__gitops_what_changed', description: 'Inspect recent GitOps commits and bounded unified diffs for a namespace.', input_schema: {}, enabled: true, sample_args: '{"namespace": "boutique"}' },
      { name: 'kb_search', full_name: 'fulcrum-local__kb_search', description: 'Search merged OKF knowledge entries.', input_schema: {}, enabled: true, sample_args: '{"query": "paymentservice signingProfile", "k": 5}' },
      { name: 'kb_get', full_name: 'fulcrum-local__kb_get', description: 'Fetch full OKF incident markdown by path.', input_schema: {}, enabled: true, sample_args: '{"path": "incidents/paymentservice-signing.md"}' },
      { name: 'fulcrum_incidents', full_name: 'fulcrum-local__fulcrum_incidents', description: 'List recent Fulcrum investigations and verdicts.', input_schema: {}, enabled: true, sample_args: '{"limit": 10}' },
    ],
  },
];

let seededIncidents: IncidentRecord[] = [
  {
    id: 'inc-live-boutique-6',
    scenario_id: 'payment-signing-config-regression',
    fault_category: 'gitops-change',
    title: 'Paymentservice failure due to bad signingProfile configuration commit 14d3432',
    alert_name: 'ChaosMesh_PodChaos_payment',
    severity: 'critical',
    environment: 'sandbox',
    namespace: 'boutique',
    workload: 'paymentservice',
    trigger_key: 'boutique/paymentservice',
    coalesced_workloads: ['frontend', 'checkoutservice', 'paymentservice'],
    status: 'completed',
    mode: 'offline_replay',
    model: 'gemini-3-flash-preview',
    started_at: nowIso(),
    completed_at: nowIso(),
    duration_ms: 4120,
    recalled: false,
    verified: true,
    pre_verify_confidence: 0.92,
    confidence: 0.95,
    verdict: 'action_suggested',
    root_causes: [
      {
        summary: 'Commit 14d3432 in shree1071/online-boutique-chaos updated src/paymentservice/payment-config.json to signingProfile=v9-missing and disabled circuitBreakerEnabled alongside PodChaos injection.',
        confidence: 0.95,
        change_ref: '14d3432',
        change_url: 'https://github.com/shree1071/online-boutique-chaos/commit/14d3432',
        provenance: [
          { label: 'commit 14d3432', url: 'https://github.com/shree1071/online-boutique-chaos/commit/14d3432', kind: 'git' },
          { label: 'PR #6 Merged', url: 'https://github.com/shree1071/online-boutique-chaos/pull/6', kind: 'pr' },
        ],
        evidence: [
          'what_changed returned commit 14d3432 modifying src/paymentservice/payment-config.json to set signingProfile to v9-missing and circuitBreakerEnabled to false',
          'pod_status returned paymentservice-0 in CrashLoopBackOff (95% checkout -> payment edge errors)',
        ],
        grounding: { traced: 2, total: 2 },
        suggested_action: 'Revert commit 14d3432 & restore circuit-breaker guard via PR #6 (reversible)',
        reversible: true,
      },
    ],
    ruled_out: ['Currency service port 7000 reachable (0.0% errors)', 'Catalog & cart healthy on L2'],
    data_gaps: [],
    unresolved: [],
    grounding: { traced: 2, total: 2 },
    usage: { model_calls: 4, input_tokens: 11240, output_tokens: 1840, cached_input_tokens: 3420, cost_usd: 0.0029, priced: true },
    retries: 0,
    steps: [
      { step: 1, evidence_id: 'EV-001', tool: 'what_changed', args: '{"namespace":"boutique"}', output: 'commit 14d3432 (shree1071/online-boutique-chaos): src/paymentservice/payment-config.json (-v2-prod +v9-missing, -circuitBreakerEnabled:true +false)', duration_ms: 480, timestamp: nowIso() },
      { step: 2, evidence_id: 'EV-002', tool: 'pod_status', args: '{"namespace":"boutique","workload":"paymentservice"}', output: 'paymentservice-0 CrashLoopBackOff · 95% edge errors to checkout', duration_ms: 210, timestamp: nowIso() },
      { step: 3, evidence_id: 'EV-003', tool: 'search_runbooks', args: '{"service":"paymentservice"}', output: 'Matched rb-payment-signing SOP: revert invalid signingProfile via GitHub PR after human confirmation', duration_ms: 95, timestamp: nowIso() },
    ],
    actions: [
      {
        id: 'act-boutique-6',
        op: 'revert_pr',
        description: 'Open & approve PR #6 reverting 14d3432 on shree1071/online-boutique-chaos',
        target: 'Deployment/boutique/paymentservice',
        reversible: true,
        blast_radius: 1,
        status: 'pending',
        dry_run_preview: 'DRY-RUN: Restore signingProfile="v2-prod" & circuitBreakerEnabled=true in src/paymentservice/payment-config.json (+21 -13 across 2 files)',
      },
    ],
    slack_card: {
      channel: '#all-fulcrum-online-botique',
      message_ts: '1765619520.006',
      delivered_live: false,
      payload: { text: 'Paymentservice failure due to bad signingProfile configuration commit 14d3432', blocks: [] },
      thread_replies: [
        {
          id: 'rep-seed-1',
          author: 'Fulcrum Copilot',
          text: 'Diagnosis verified (95%, 2/2 evidence traced). Would you like me to write the fix & open PR #6?',
          role: 'fulcrum',
          timestamp: nowIso(),
        },
      ],
    },
    pull_request: {
      id: 'pr-6',
      number: 6,
      title: 'fix(paymentservice): revert 14d3432 config regression & add circuit-breaker guard',
      url: 'https://github.com/shree1071/online-boutique-chaos/pull/6',
      entry_path: 'src/paymentservice/payment-config.json',
      state: 'merged',
      live_forge: true,
      labels: ['automated-fix', 'bug', 'fulcrum', 'ready-to-merge'],
      threatcheck_passed: true,
      markdown_body: 'Root Cause: Commit 14d3432 in shree1071/online-boutique-chaos set signingProfile to v9-missing and disabled circuitBreakerEnabled.',
      comments: [],
      created_at: nowIso(),
      merged_at: nowIso(),
    },
    diagnosis_review: { status: 'confirmed', reviewer: 'oncall-sre', updated_at: nowIso() },
  },
  {
    id: 'inc-seed-missing-logs',
    scenario_id: 'missing-telemetry-logs-down',
    fault_category: 'resilience',
    title: 'ShippingServiceHigh5xx with VictoriaLogs 503 Telemetry Gap',
    alert_name: 'ShippingServiceHigh5xx',
    severity: 'warning',
    environment: 'prod',
    namespace: 'boutique',
    workload: 'shippingservice',
    trigger_key: 'boutique/shippingservice',
    coalesced_workloads: ['shippingservice-6f89c'],
    status: 'completed',
    mode: 'offline_replay',
    model: 'gemini-2.5-flash',
    started_at: nowIso(),
    completed_at: nowIso(),
    duration_ms: 1940,
    recalled: false,
    verified: true,
    pre_verify_confidence: 0.85,
    confidence: 0.82,
    verdict: 'action_required',
    root_causes: [
      {
        summary: 'PR #419 lowered shippingservice worker_concurrency from 32 to 2; confidence bounded at 82% because VictoriaLogs returned HTTP 503.',
        confidence: 0.82,
        change_ref: 'PR #419 (55d21a)',
        evidence: [
          'what_changed: PR #419 modified config/shipping-workers.yaml (-concurrency: 32 +concurrency: 2)',
          'query_metrics: HTTP 5xx queue saturation spike aligned with PR #419 timestamp',
        ],
        grounding: { traced: 2, total: 2 },
        suggested_action: 'Revert PR #419 after human confirmation (note VictoriaLogs missing logs gap)',
        reversible: true,
      },
    ],
    ruled_out: ['Node memory pressure (all worker nodes <55% RSS)'],
    data_gaps: ['VictoriaLogs query_logs returned HTTP 503 Service Unavailable — isolated from fault attribution'],
    unresolved: ['Application stack trace confirmation pending VictoriaLogs recovery'],
    grounding: { traced: 2, total: 2 },
    usage: { model_calls: 4, input_tokens: 7420, output_tokens: 960, cached_input_tokens: 1800, cost_usd: 0.0021, priced: true },
    retries: 2,
    steps: [
      { step: 1, evidence_id: 'EV-001', tool: 'what_changed', args: '{"namespace":"boutique"}', output: 'commit 55d21a (PR #419): worker_concurrency 32 -> 2', duration_ms: 190, timestamp: nowIso() },
      { step: 2, evidence_id: 'EV-002', tool: 'query_logs', args: '{"workload":"shippingservice"}', output: 'HTTP 503 Service Unavailable from VictoriaLogs endpoint', error: 'HTTP 503', duration_ms: 310, timestamp: nowIso() },
    ],
    actions: [
      {
        id: 'act-seed-2',
        op: 'revert_pr',
        description: 'Revert GitOps PR #419 to restore worker_concurrency=32',
        target: 'Deployment/boutique/shippingservice',
        reversible: true,
        blast_radius: 1,
        status: 'pending',
        dry_run_preview: 'DRY-RUN: Update config/shipping-workers.yaml concurrency 2 -> 32',
      },
    ],
    diagnosis_review: { status: 'pending' },
  },
];

let auditTrail: AuditEntry[] = [
  {
    seq: 1,
    timestamp: nowIso(),
    actor: 'oncall-sre',
    op: 'pr.merge',
    target: 'shree1071/online-boutique-chaos#6',
    decision: 'merged',
    reason: 'Approved PR #6 reverting signingProfile v9-missing',
    hash: '9e4a1f8c2b71',
  },
];

let catalogEntries: CatalogEntryView[] = [
  {
    path: 'incidents/paymentservice-signing.md',
    title: 'paymentservice signingProfile & circuitBreakerEnabled regression',
    type: 'incident',
    resource: 'Deployment/boutique/paymentservice',
    description: 'Commit 14d3432 set signingProfile=v9-missing and circuitBreakerEnabled=false',
    recalls: 2,
    resolved: 1,
    trust_factor: 0.95,
    body: '---\ntype: incident\nresource: Deployment/boutique/paymentservice\ntrust_factor: 0.95\n---\nRevert invalid signingProfile to v2-prod and restore circuitBreakerEnabled=true.',
  },
];

const seededRunbooks: RunbookEntry[] = [
  {
    id: 'rb-payment-signing',
    title: 'Payment signing failures',
    service: 'paymentservice',
    fault_pattern: 'signingProfile | CrashLoopBackOff | PodChaos',
    risk: 'Guarded',
    author: 'platform-sre@team',
    content: '## Steps\n1. Check `what_changed` for `src/paymentservice/payment-config.json`.\n2. Verify PodChaos CRDs in namespace `boutique`.\n3. Propose revert PR to `v2-prod` with circuit-breaker enabled and await human merge approval.',
    steps: [
      'Inspect what_changed on payment-config.json',
      'Check pod_status & active PodChaos CRDs',
      'Open human-gated revert PR',
    ],
    updated_at: nowIso(),
  },
  {
    id:'rb-checkout-delay',
    title:'Checkout latency after a network change',
    service:'checkoutservice', fault_pattern:'NetworkChaos | checkout timeout | p95', risk:'Guarded',author:'checkout-oncall',kind:'runbook',
    content:'## Checkout latency\n1. Compare checkout p95 and errors with frontend and payment. Record the first spike.\n2. Check which routes the latest NetworkChaos rule targets. Compare its start time with the spike.\n3. Ask the incident lead to approve removal of the matching delay rule. Verify that checkout p95 returns to baseline and orders succeed.',
    steps:[],updated_at:nowIso()
  },
  {
    id:'rb-redis-pressure',title:'Redis saturation and slow carts',
    service:'redis-cart',fault_pattern:'StressChaos | CPU | cart timeout',risk:'Guarded',author:'store-platform',kind:'runbook',
    content:'## Redis saturation\n1. Compare cart and checkout error rates with Redis latency.\n2. Look for CPU throttling and a matching StressChaos experiment on redis-cart.\n3. Request approval to stop the experiment if the timing matches. Check that cart reads and checkout recover.',steps:[],updated_at:nowIso()
  },
  {
    id:'rb-signal-check',title:'Locate the first failing service',service:'global',risk:'Safe',kind:'cookbook',
    fault_pattern:'5xx | latency | upstream failure',author:'oncall-sre',updated_at:nowIso(),steps:[],
    content:'## Trace the failure\n1. Open the service map and record the first failing dependency.\n2. Compare request rates, p95 and errors with its callers.\n3. Record the evidence and any missing signals before proposing a cause.'
  },
  {
    id: 'rb-currency-grpc',
    title: 'Currency gRPC connection failures',
    service: 'currencyservice',
    fault_pattern: 'could not retrieve currencies | dial tcp.*7000 | handlers.go:64',
    risk: 'Safe',
    author: 'oncall-sre@team',
    content: '## Steps\n1. Confirm `frontend` HTTP 500 matches `GetSupportedCurrencies` port 7000 refusal.\n2. Inspect active Chaos Mesh `PodChaos` / `NetworkChaos` CRDs targeting `currencyservice`.\n3. Clear active Chaos experiment only upon operator approval and confirm HTTP 200.',
    steps: [
      'Verify frontend HTTP 500 stacktrace handlers.go:64',
      'List PodChaos CRDs targeting currencyservice',
      'Approve Chaos recovery & re-probe storefront',
    ],
    updated_at: nowIso(),
  },
  {
    id: 'rb-missing-logs-503',
    title: 'Investigate missing logs (503)',
    service: 'global',
    fault_pattern: 'HTTP 503 | VictoriaLogs | data_gaps',
    risk: 'Safe',
    author: 'reliability-lead@team',
    content: '## Steps\n1. Isolate HTTP 503 logging failures inside `data_gaps` rather than citing as app faults.\n2. Pivot immediately to `what_changed` + `query_metrics` + `kube_events`.\n3. Cap confidence honestly and surface explicit verification notes for the human operator.',
    steps: [
      'Record upstream 503 in data_gaps',
      'Cross-verify with Git diffs & PromQL metrics',
      'Present bounded hypothesis for human review',
    ],
    updated_at: nowIso(),
  },
];

let activeChaosFault = 'healthy';
let faultIncidentId='';
let composioKey = '';

const DEFAULT_SERVICES: ServiceTelemetry[] = [
  { name: 'frontend', layer: 'ENTRY', role: 'GATEWAY', status: 'healthy', is_origin: false, rps: 8.1, error_pct: 0, peak_error_pct: 0, p95_ms: 410, baseline_p95_ms: 410, buckets: [] },
  { name: 'checkout', layer: 'L1', role: 'ORCHESTRATOR', status: 'healthy', is_origin: false, rps: 2.0, error_pct: 0, peak_error_pct: 0, p95_ms: 249, baseline_p95_ms: 249, buckets: [] },
  { name: 'recommendation', layer: 'L1', role: 'SERVICE', status: 'healthy', is_origin: false, rps: 8.1, error_pct: 0, peak_error_pct: 0, p95_ms: 241, baseline_p95_ms: 241, buckets: [] },
  { name: 'cart', layer: 'L2', role: 'SERVICE', status: 'healthy', is_origin: false, rps: 10.2, error_pct: 0, peak_error_pct: 0, p95_ms: 24, baseline_p95_ms: 24, buckets: [] },
  { name: 'payment', layer: 'L2', role: 'INTEGRATION', status: 'healthy', is_origin: false, rps: 2.0, error_pct: 0, peak_error_pct: 0, p95_ms: 24, baseline_p95_ms: 24, buckets: [] },
  { name: 'shipping', layer: 'L2', role: 'INTEGRATION', status: 'healthy', is_origin: false, rps: 0.1, error_pct: 0, peak_error_pct: 0, p95_ms: 90, baseline_p95_ms: 90, buckets: [] },
  { name: 'catalog', layer: 'L2', role: 'SERVICE', status: 'healthy', is_origin: false, rps: 18.0, error_pct: 0, peak_error_pct: 0, p95_ms: 212, baseline_p95_ms: 212, buckets: [] },
  { name: 'currency', layer: 'DOWNSTREAM', role: 'SHARED SERVICE', status: 'healthy', is_origin: false, rps: 18.3, error_pct: 0, peak_error_pct: 0, p95_ms: 24, baseline_p95_ms: 24, buckets: [] },
  { name: 'inventory', layer: 'DOWNSTREAM', role: 'DATA SERVICE', status: 'healthy', is_origin: false, rps: 18.4, error_pct: 0, peak_error_pct: 0, p95_ms: 24, baseline_p95_ms: 24, buckets: [] },
];

const DEFAULT_EDGES: ServiceEdge[] = [
  { from: 'frontend', to: 'checkout', rps: 2.0, error_pct: 0, healthy: true },
  { from: 'frontend', to: 'recommendation', rps: 8.1, error_pct: 0, healthy: true },
  { from: 'frontend', to: 'catalog', rps: 7.2, error_pct: 0, healthy: true },
  { from: 'checkout', to: 'cart', rps: 3.6, error_pct: 0, healthy: true },
  { from: 'checkout', to: 'payment', rps: 2.0, error_pct: 0, healthy: true },
  { from: 'checkout', to: 'shipping', rps: 3.9, error_pct: 0, healthy: true },
  { from: 'recommendation', to: 'catalog', rps: 7.0, error_pct: 0, healthy: true },
  { from: 'cart', to: 'inventory', rps: 10.2, error_pct: 0, healthy: true },
  { from: 'catalog', to: 'inventory', rps: 18.0, error_pct: 0, healthy: true },
  { from: 'catalog', to: 'currency', rps: 18.0, error_pct: 0, healthy: true },
];

const CHAOS_EXPERIMENTS: ChaosExperiment[] = [
  { id: 'pod-kill', kind: 'PodChaos', name: 'online-boutique-payment-pod-kill', target: 'paymentservice', origin_node: 'payment', manifest: '01-payment-pod-kill.yaml', summary: 'Terminates paymentservice pods & verifies origin isolation.', crd_snippet: 'kind: PodChaos\nspec:\n  action: pod-kill\n  selector:\n    labelSelectors:\n      app: paymentservice' },
  { id: 'currency-pod-failure', kind: 'PodChaos', name: 'online-boutique-currency-pod-failure', target: 'currencyservice', origin_node: 'currency', manifest: '07-currency-pod-failure.yaml', summary: 'Injects gRPC :7000 Unavailable cascade into frontend handlers.go:64.', crd_snippet: 'kind: PodChaos\nspec:\n  action: pod-failure\n  selector:\n    labelSelectors:\n      app: currencyservice' },
  { id: 'cpu-stress', kind: 'StressChaos', name: 'redis-cart-cpu-stress', target: 'redis-cart', origin_node: 'inventory', manifest: '04-redis-cart-cpu-stress.yaml', summary: 'CPU pressure stalls Redis cart lookups.', crd_snippet: 'kind: StressChaos' },
  { id: 'network-delay', kind: 'NetworkChaos', name: 'online-boutique-frontend-currency-partition', target: 'checkoutservice', origin_node: 'checkout', manifest: '02-checkout-network-delay.yaml', summary: 'Injects 1500ms latency partition on checkout -> downstream RPCs.', crd_snippet: 'kind: NetworkChaos\nspec:\n  action: delay\n  delay:\n    latency: "1500ms"' },
  { id: 'http-abort', kind: 'HTTPChaos', name: 'online-boutique-frontend-http-abort', target: 'frontend', origin_node: 'frontend', manifest: '03-frontend-http-abort.yaml', summary: 'Aborts HTTP GET / with 500 while container readiness stays green.', crd_snippet: 'kind: HTTPChaos\nspec:\n  action: abort\n  port: 8080' },
];

function buildServicesForFault(): { services: ServiceTelemetry[]; edges: ServiceEdge[] } {
  const svcs = DEFAULT_SERVICES.map((s) => ({ ...s, buckets: Array.from({ length: 10 }, (_, idx) => ({ ts: new Date(Date.now() - (9 - idx) * 10000).toISOString(), rps: s.rps, error_pct: 0, p95_ms: s.p95_ms, requests: Math.round(s.rps * 10), errors: 0 })) }));
  const edges = DEFAULT_EDGES.map((e) => ({ ...e }));
  if (activeChaosFault === 'healthy') return { services: svcs, edges };

  const origin = CHAOS_EXPERIMENTS.find(e => e.id === activeChaosFault)?.origin_node ?? 'payment';
  for (const s of svcs) {
    if (s.name === origin || (origin === 'inventory' && s.name === 'cart') || s.name === 'checkout' || s.name === 'frontend') {
      const err = s.name === 'frontend' ? (activeChaosFault==='website'?100:23) : 95;
      s.status = s.name === origin || err===100 ? 'down' : 'degraded';
      s.is_origin = s.name === origin;
      s.error_pct = err;
      s.peak_error_pct = err;
      s.p95_ms = s.baseline_p95_ms * 2;
      s.buckets = s.buckets.map((b, i) => (i >= 7 ? { ...b, error_pct: err, p95_ms: s.p95_ms, errors: Math.round(b.requests * (err / 100)) } : b));
    }
  }
  for (const e of edges) {
    if (e.from === 'frontend' && e.to === 'checkout') {
      e.error_pct = 95;
      e.healthy = false;
    }
    if (e.to === origin || e.from === origin) {
      e.error_pct = 95;
      e.healthy = false;
    }
  }
  return { services: svcs, edges };
}

function build14EvalReport(): EvalCompareReport {
  return {
    generated_at: nowIso(),
    mode: 'multi_model_replay',
    model: 'gemini-3-flash-preview',
    baseline_name: 'raw_logs_single_prompt',
    total_scenarios: SCENARIOS.length,
    fulcrum_accuracy: 1.0,
    baseline_accuracy: 2 / SCENARIOS.length,
    fulcrum_avg_grounding: 1.0,
    baseline_avg_grounding: 0.342,
    fulcrum_avg_ms: 4483,
    baseline_avg_ms: 1210,
    fulcrum_total_tokens: 234206,
    baseline_total_tokens: 75880,
    fulcrum_total_cost_usd: 0.042,
    baseline_total_cost_usd: 0.0266,
    results: SCENARIOS.map((s, idx) => {
      const baselinePasses = idx === 2 || idx === 6; // baseline only catches explicit OOMKilled/port crash string twice
      return {
        scenario_id: s.id,
        category: s.category,
        known_cause: s.known_root_cause,
        fulcrum_pass: true,
        fulcrum_confidence: s.has_missing_data ? 0.82 : 0.96,
        fulcrum_grounding_ratio: 1.0,
        fulcrum_duration_ms: 2100 + idx * 320,
        fulcrum_calls: s.simulates_429 ? 6 : 4,
        fulcrum_tokens: 14200 + idx * 340,
        fulcrum_cost_usd: 0.003,
        fulcrum_recalled: idx === 0,
        fulcrum_summary: s.known_root_cause,
        fulcrum_retries: s.simulates_429 ? 2 : 0,
        baseline_pass: baselinePasses,
        baseline_confidence: baselinePasses ? 0.68 : 0.44,
        baseline_grounding_ratio: baselinePasses ? 0.6 : 0.3,
        baseline_duration_ms: 1180,
        baseline_calls: 1,
        baseline_tokens: 5420,
        baseline_cost_usd: 0.0019,
        baseline_summary: baselinePasses ? 'Matched surface pod error string' : 'Symptom-only log summary (missed causal change)',
        baseline_miss_reason: baselinePasses ? undefined : `No what_changed / CRD correlation (${s.expected_change_ref || 'diff missing'})`,
      };
    }),
  };
}

let evalCache: EvalCompareReport | null = build14EvalReport();

function addAudit(actor: string, op: string, target: string, decision: string, reason = '') {
  auditTrail = [
    {
      seq: auditTrail.length + 1,
      timestamp: nowIso(),
      actor,
      op,
      target,
      decision,
      reason,
      hash: Math.random().toString(16).slice(2, 14),
    },
    ...auditTrail,
  ];
}

export const cloudFallback = {
  getState: (): SystemState => ({
    mode: 'offline_replay',
    gemini_configured: false,
    gemini_model: 'gemini-3-flash-preview',
    slack_live: false,
    forge_live: false,
    github_repo: 'shree1071/online-boutique-chaos',
    actions_mode: 'approve',
    catalog_entries: catalogEntries.length,
    rate_limit_retries_total: 2,
    scenarios: SCENARIOS,
    audit_log: auditTrail,
  }),
  listIncidents: () => ({ incidents: seededIncidents }),
  triggerIncident: (body: { scenario_id?: string; alert_name?: string; namespace?: string; workload?: string; prompt?: string; inject_missing_logs?: boolean; simulate_429?: boolean }) => {
    const sc = SCENARIOS.find((s) => s.id === body.scenario_id);
    const id = `inc-${Date.now()}`;
    const workload = sc?.workload || body.workload || 'paymentservice';
    const ns = sc?.namespace || body.namespace || 'boutique';
    const alert = sc?.alert_name || body.alert_name || 'CustomRCA';
    const missingLogs = Boolean(body.inject_missing_logs || sc?.has_missing_data);
    const hit429 = Boolean(body.simulate_429 || sc?.simulates_429);
    const recalled = catalogEntries.find((c) => c.resource.includes(workload));
    const rec: IncidentRecord = {
      id,
      scenario_id: sc?.id,
      fault_category: sc?.category || 'gitops-change',
      title: sc?.name || body.prompt || `${alert} · ${ns}/${workload}`,
      alert_name: alert,
      severity: 'critical',
      environment: 'sandbox',
      namespace: ns,
      workload,
      trigger_key: `${ns}/${workload}`,
      coalesced_workloads: [`${workload}-primary`, 'frontend'],
      status: 'completed',
      mode: hit429 ? 'simulated_429' : 'offline_replay',
      model: 'gemini-3-flash-preview',
      started_at: nowIso(),
      completed_at: nowIso(),
      duration_ms: recalled ? 420 : 2840,
      recalled: Boolean(recalled),
      recalled_entry: recalled?.path,
      verified: true,
      pre_verify_confidence: 0.9,
      confidence: missingLogs ? 0.82 : 0.95,
      verdict: 'action_suggested',
      root_causes: [
        {
          summary: sc?.known_root_cause || `Correlated recent GitOps change affecting ${ns}/${workload}`,
          confidence: missingLogs ? 0.82 : 0.95,
          change_ref: sc?.expected_change_ref || 'commit 14d3432',
          evidence: [
            `what_changed: traced change on ${ns}/${workload}`,
            missingLogs ? 'VictoriaLogs HTTP 503 recorded in data_gaps' : `pod_status & metrics confirm anomaly on ${workload}`,
          ],
          grounding: { traced: 2, total: 2 },
          suggested_action: 'Revert offending GitOps change or clear Chaos CRD after human review',
          reversible: true,
        },
      ],
      ruled_out: ['Node CPU & disk saturation (healthy headroom)'],
      data_gaps: missingLogs ? ['VictoriaLogs returned HTTP 503 during window — excluded from causal claims'] : [],
      unresolved: [],
      grounding: { traced: 2, total: 2 },
      usage: { model_calls: recalled ? 2 : 4, input_tokens: 9400, output_tokens: 1340, cached_input_tokens: 2100, cost_usd: 0.0024, priced: true },
      retries: hit429 ? 2 : 0,
      steps: [{ step: 1, evidence_id: 'EV-001', tool: 'what_changed', args: `{"namespace":"${ns}"}`, output: `Diff inspected on ${ns}/${workload}`, duration_ms: 28, timestamp: nowIso() }],
      actions: [{ id: `act-${Date.now()}`, op: 'revert_pr', description: `Revert change on ${ns}/${workload}`, target: `Deployment/${ns}/${workload}`, reversible: true, blast_radius: 1, status: 'pending', dry_run_preview: `DRY-RUN ready for ${ns}/${workload}` }],
      slack_card: {
        channel: '#all-fulcrum-online-botique',
        message_ts: `${Date.now()}`,
        delivered_live: false,
        alert_text: '[critical] ' + alert + ' · ' + ns + '/' + workload + ' · ' + id + ' · Investigating',
        payload: { text: alert, blocks: [] },
        thread_replies: [
          {
            id: `rep-${Date.now()}`,
            author: 'Fulcrum Copilot',
            text: `Investigation completed for ${ns}/${workload}. Would you like me to draft a GitHub Fix PR?`,
            role: 'fulcrum',
            timestamp: nowIso(),
          },
        ],
      },
      diagnosis_review: { status: 'pending' },
    };
    seededIncidents = [rec, ...seededIncidents];
    return rec;
  },
  reviewDiagnosis: (id: string, body: { status: DiagnosisReviewStatus; corrected_cause?: string; notes?: string }) => {
    seededIncidents = seededIncidents.map((inc) =>
      inc.id === id ? { ...inc, diagnosis_review: { ...body, reviewer: 'oncall-sre', updated_at: nowIso() } } : inc,
    );
    addAudit('oncall-sre', 'diagnosis.review', id, body.status, body.corrected_cause || body.notes || '');
    return seededIncidents.find((i) => i.id === id) || seededIncidents[0];
  },
  approveAction: (actionId: string) => {
    seededIncidents = seededIncidents.map((inc) => ({
      ...inc,
      actions: inc.actions.map((a) => (a.id === actionId ? { ...a, status: 'executed', reviewed_by: 'oncall-sre', result_url: '#executed-ok' } : a)),
    }));
    addAudit('oncall-sre', 'action.approve', actionId, 'executed', 'Approved by operator');
    return seededIncidents.find((i) => i.actions.some((a) => a.id === actionId)) || seededIncidents[0];
  },
  rejectAction: (actionId: string, reason: string) => {
    seededIncidents = seededIncidents.map((inc) => ({
      ...inc,
      actions: inc.actions.map((a) => (a.id === actionId ? { ...a, status: 'blocked', decision_reason: reason } : a)),
    }));
    addAudit('oncall-sre', 'action.block', actionId, 'blocked', reason);
    return seededIncidents.find((i) => i.actions.some((a) => a.id === actionId)) || seededIncidents[0];
  },
  dryRunAction: (actionId: string): ActionView => ({
    id: actionId,
    op: 'revert_pr',
    description: 'Dry-run verified',
    target: 'Deployment/boutique/paymentservice',
    reversible: true,
    blast_radius: 1,
    status: 'pending',
    dry_run_preview: 'DRY-RUN refreshed: 0 unexpected diff conflicts.',
  }),
  sendIncidentPR: (incidentId: string, actor = 'oncall-sre'): IncidentRecord => {
    const existing=seededIncidents.find(i=>i.id===incidentId)
    if(!existing)throw Error('Unknown incident')
    if(existing.pull_request)return existing
    const num = 6 + seededIncidents.filter((i) => Boolean(i.pull_request)).length;
    seededIncidents = seededIncidents.map((inc) =>
      inc.id === incidentId
        ? {
            ...inc,
            slack_card:inc.slack_card&&{...inc.slack_card,thread_replies:[...inc.slack_card.thread_replies,{id:'pr-'+num,author:'Lory',role:'fulcrum' as const,text:'Sample PR #'+num+' is ready for review in Lory. No GitHub changes made.',timestamp:nowIso()}]},
            pull_request: {
              id: `pr-${num}`,
              number: num,
              title: `fix(${inc.workload}): remediate ${inc.alert_name} regression`,
              url: '',
              entry_path: `src/${inc.workload}/payment-config.json`,
              state: 'open',
              live_forge: false,
              labels: ['automated-fix', 'bug', 'fulcrum', 'ready-to-merge'],
              threatcheck_passed: true,
              markdown_body: `Root Cause: ${inc.root_causes[0]?.summary || inc.title}`,
              comments: [],
              created_at: nowIso(),
            },
          }
        : inc,
    );
    addAudit(actor, 'pr.open', incidentId, 'open', `Drafted PR #${num}`);
    return seededIncidents.find((i) => i.id === incidentId) || seededIncidents[0];
  },
  followUpIncident: (id: string, message: string, reviewer = 'oncall-sre'): IncidentRecord => {
    const wantsPR = /\b(yes|pr|fix|open|approve|write)\b/i.test(message);
    if (wantsPR) {
      cloudFallback.sendIncidentPR(id, reviewer);
    }
    seededIncidents = seededIncidents.map((inc) => {
      if (inc.id !== id) return inc;
      const existing = inc.slack_card ?? { channel: '#all-fulcrum-online-botique', message_ts: `${Date.now()}`, delivered_live: false, payload: { text: inc.title, blocks: [] }, thread_replies: [] };
      return {
        ...inc,
        slack_card: {
          ...existing,
          thread_replies: [
            ...existing.thread_replies,
            { id: `u-${Date.now()}`, author: reviewer, text: message, role: 'engineer', timestamp: nowIso() },
            {
              id: `b-${Date.now() + 1}`,
              author: 'Fulcrum Copilot',
              text: wantsPR
                ? `Drafted Pull Request #${inc.pull_request?.number ?? 6} on shree1071/online-boutique-chaos (${inc.pull_request?.url ?? 'https://github.com/shree1071/online-boutique-chaos/pull/6'}). Review the diff and click Approve & Merge PR to apply.`
                : `Verified against EV-001/EV-002 for ${inc.workload}: confidence stays calibrated at ${Math.round(inc.confidence * 100)}%. Say "yes" whenever you want me to draft the GitHub PR.`,
              role: 'fulcrum',
              timestamp: nowIso(),
            },
          ],
        },
      };
    });
    return seededIncidents.find((i) => i.id === id) || seededIncidents[0];
  },
  slackInteract: (body: { incident_id: string; action: string; action_id?: string; text?: string; window?: string }) => {
    if (body.action === 'approve' && body.action_id) return cloudFallback.approveAction(body.action_id);
    if (body.action === 'reject' && body.action_id) return cloudFallback.rejectAction(body.action_id, 'Rejected in Slack');
    seededIncidents = seededIncidents.map((inc) => {
      if (inc.id !== body.incident_id || !inc.slack_card) return inc;
      const card = { ...inc.slack_card };
      if (body.action === 'feedback_up') card.feedback_vote = 'up';
      if (body.action === 'feedback_down') card.feedback_vote = 'down';
      if (body.action === 'silence') { card.silenced_until = nowIso(); card.silenced_by = 'oncall-sre'; }
      if (body.action === 'thread_reply' && body.text) {
        card.thread_replies = [...card.thread_replies, { id: `rep-${Date.now()}`, author: 'oncall-sre', text: body.text, role: 'engineer', timestamp: nowIso() }];
      }
      return { ...inc, slack_card: card };
    });
    return seededIncidents.find((i) => i.id === body.incident_id) || seededIncidents[0];
  },
  mergePR: (prNumber: number) => {
    seededIncidents = seededIncidents.map((inc) => {
      if (!inc.pull_request || inc.pull_request.number !== prNumber) return inc;
      catalogEntries = [{ path: inc.pull_request.entry_path, title: inc.pull_request.title, type: 'incident', resource: `Deployment/${inc.namespace}/${inc.workload}`, description: inc.title, recalls: 0, resolved: 1, trust_factor: 0.95, body: inc.pull_request.markdown_body }, ...catalogEntries];
      addAudit('oncall-sre', 'pr.merge', inc.pull_request.entry_path, 'merged', 'OKF entry indexed & Chaos cleared');
      return { ...inc, slack_card:inc.slack_card&&{...inc.slack_card,thread_replies:[...inc.slack_card.thread_replies,{id:'merged-'+prNumber,author:'Lory',role:'fulcrum' as const,text:'Sample PR #'+prNumber+' merged.'+(inc.id===faultIncidentId?' Simulated fault cleared. Check the service graph for recovery.':''),timestamp:nowIso()}]},pull_request: { ...inc.pull_request, state: 'merged', merged_at: nowIso() } };
    });
    if(seededIncidents.some(i=>i.id===faultIncidentId&&i.pull_request?.number===prNumber)){
      activeChaosFault='healthy'
      faultIncidentId=''
    }
    return seededIncidents.find((i) => i.pull_request?.number === prNumber) || seededIncidents[0];
  },
  closePR: (prNumber: number) => {
    seededIncidents = seededIncidents.map((inc) => (inc.pull_request?.number === prNumber ? { ...inc, pull_request: { ...inc.pull_request, state: 'closed' } } : inc));
    return seededIncidents[0];
  },
  listCatalog: () => ({ entries: catalogEntries }),
  getConnectors: () => ({ connectors: DEFAULT_CONNECTORS, mcp_servers: DEFAULT_SERVERS }),
  connectConnector: (body: { id: string; connected: boolean; endpoint?: string; account_label?: string }) => {
    const idx = DEFAULT_CONNECTORS.findIndex((c) => c.id === body.id);
    if (idx >= 0) {
      DEFAULT_CONNECTORS[idx] = {
        ...DEFAULT_CONNECTORS[idx],
        status: body.connected ? 'connected' : 'ready',
        account_label: body.connected ? body.account_label || 'production' : undefined,
        endpoint: body.endpoint ?? DEFAULT_CONNECTORS[idx].endpoint,
        connected_at: body.connected ? nowIso() : undefined,
      };
      addAudit('operator', body.connected ? 'connector.connected' : 'connector.disconnected', body.id, body.connected ? 'connected' : 'disconnected');
      return DEFAULT_CONNECTORS[idx];
    }
    return DEFAULT_CONNECTORS[0];
  },
  getComposioStatus: (): ComposioStatus => ({
    configured: composioKey !== '',
    mode: composioKey !== '' ? 'live_composio' : 'sandbox_oauth',
    base_url: 'https://backend.composio.dev/api/v3.1',
    toolkits: ['slack', 'github', 'gitlab', 'bitbucket', 'pagerduty', 'jira', 'confluence', 'notion', 'sentry', 'datadog', 'microsoft_teams', 'google_chat', 'google_cloud_logging'],
  }),
  configureComposio: (key: string) => {
    composioKey = key.trim();
    return cloudFallback.getComposioStatus();
  },
  connectComposio: (body: { connector_id: string; toolkit: string }): ComposioConnectResult => {
    const conn = cloudFallback.connectConnector({ id: body.connector_id, connected: true, account_label: `composio:${body.toolkit}` });
    return {
      mode: composioKey ? 'live_composio' : 'sandbox_oauth',
      toolkit: body.toolkit,
      redirect_url: `https://dashboard.composio.dev/~/org/connect/apps/${body.toolkit}?source=mcp`,
      connection: conn,
      message: 'Connected via Composio OAuth workflow.',
    };
  },
  callMCPTool: (server_id: string, tool: string, args: unknown): MCPCallResult => ({
    server_id,
    tool,
    duration_ms: 18,
    output: JSON.stringify({ ok: true, server_id, tool, args, result: 'Fulcrum MCP sample trace OK' }, null, 2),
    timestamp: nowIso(),
  }),
  getTelemetry: (): TelemetrySnapshot => {
    const { services, edges } = buildServicesForFault();
    const degraded = activeChaosFault !== 'healthy';
    return {
      checked_at: nowIso(),
      running: true,
      healthy: !degraded,
      http_status: degraded ? 500 : 200,
      fault_mode: activeChaosFault,
      containers: [
        { name: 'frontend', status: 'Running', state: degraded ? 'Degraded (500)' : 'Ready', ports: '3000->8080' },
        { name: 'checkoutservice', status: 'Running', state: degraded ? 'Elevated 5xx' : 'Ready', ports: '5050/tcp' },
        { name: 'paymentservice', status: (activeChaosFault.includes('pod-kill')||activeChaosFault==='website') ? 'CrashLoopBackOff' : 'Running', state: (activeChaosFault.includes('pod-kill')||activeChaosFault==='website') ? 'Failed' : 'Ready', ports: '50051/tcp' },
        { name: 'currencyservice', status: activeChaosFault.includes('currency') ? 'Terminating' : 'Running', state: activeChaosFault.includes('currency') ? 'PodFailure' : 'Ready', ports: '7000/tcp' },
      ],
      events: [
        { id: 'ev-1', timestamp: nowIso(), service: 'paymentservice', level: degraded ? 'ERROR' : 'INFO', message: degraded ? 'signingProfile v9-missing validation failure on startup' : 'paymentservice charging healthy (p95 24ms)', source: 'logs' },
        { id: 'ev-2', timestamp: nowIso(), service: 'frontend', level: degraded ? 'FATAL' : 'INFO', message: degraded ? 'HTTP 500 · frontend requests failing' : 'HTTP 200 OK GET / (10,499 bytes)', source: 'health' },
        { id: 'ev-3', timestamp: nowIso(), service: 'chaos-mesh-controller', level: degraded ? 'WARN' : 'INFO', message: degraded ? `Active Chaos experiment: ${activeChaosFault}` : '0 active Chaos Mesh CRDs in boutique namespace', source: 'container' },
      ],
      services,
      edges,
    };
  },
  getDockerStatus: (): DockerEcommerceStatus => ({
    running: true,
    healthy: activeChaosFault === 'healthy',
    storefront_url: 'http://127.0.0.1:3000',
    http_status: activeChaosFault === 'healthy' ? 200 : 500,
    fault_mode: activeChaosFault,
    containers: [],
    checked_at: nowIso(),
  }),
  getChaosStatus: (): BoutiqueChaosStatus => ({
    namespace: 'boutique',
    repo: 'shree1071/online-boutique-chaos',
    cluster_reachable: true,
    active_fault: activeChaosFault,
    active_crd: activeChaosFault === 'healthy' ? undefined : CHAOS_EXPERIMENTS.find((e) => e.id === activeChaosFault)?.name,
    active_kind: activeChaosFault === 'healthy' ? undefined : CHAOS_EXPERIMENTS.find((e) => e.id === activeChaosFault)?.kind,
    target_service: activeChaosFault === 'healthy' ? undefined : CHAOS_EXPERIMENTS.find((e) => e.id === activeChaosFault)?.target,
    healthy: activeChaosFault === 'healthy',
    total_rps: 85.2,
    failing_count: buildServicesForFault().services.filter(s => s.status !== 'healthy').length,
    origin_service: activeChaosFault === 'healthy' ? undefined : CHAOS_EXPERIMENTS.find((e) => e.id === activeChaosFault)?.origin_node,
    worst_service: activeChaosFault === 'healthy' ? undefined : CHAOS_EXPERIMENTS.find((e) => e.id === activeChaosFault)?.origin_node,
    worst_error_pct: activeChaosFault === 'healthy' ? 0 : 95,
    experiments: CHAOS_EXPERIMENTS,
    checked_at: nowIso(),
  }),
  injectChaosFault: (fault: string, autoTrigger = true) => {
    activeChaosFault = fault === 'recover' ? 'healthy' : fault;
    const scenario: Record<string, string> = {
      website:'payment-signing-config-regression',
      'network-delay': 'online-boutique-checkout-network-delay',
      'cpu-stress': 'redis-cart-cpu-stress',
      'currency-pod-failure': 'currency-service-grpc-abort',
      'pod-kill': 'online-boutique-payment-pod-kill',
    };
    const experiment = CHAOS_EXPERIMENTS.find(e => e.id === fault);
    const inc = !['healthy', 'recover'].includes(fault) && autoTrigger
      ? cloudFallback.triggerIncident({ scenario_id: scenario[fault], workload: experiment?.target, alert_name: experiment?.kind, prompt: experiment?.summary })
      : undefined;
    faultIncidentId=inc?.id??''
    if(inc&&fault==='website'){
      inc.title='Website unavailable · frontend returning HTTP 500'
      inc.alert_name='WebsiteDown'
      const cause=inc.root_causes[0]
      cause.change_ref='commit 14d3432'
      cause.change_url='https://github.com/shree1071/online-boutique-chaos/commit/14d3432'
      cause.evidence=['[EV-001] Git change · payment signing profile changed to v9-missing','[EV-002] Frontend HTTP 500 · 100% errors, checkout and payment 95% errors','[EV-003] Payment logs · signingProfile v9-missing validation failure']
      cause.suggested_action='Restore the previous payment signing profile and verify checkout and frontend recovery.'
      inc.grounding=cause.grounding={traced:3,total:3}
      inc.steps=cause.evidence.map((output,i)=>({...inc.steps[0],step:i+1,evidence_id:'EV-00'+(i+1),tool:['github_commit','prometheus_query','query_logs'][i],output}))
      if(inc.slack_card){
        inc.slack_card.alert_text='[Critical] Website unavailable · frontend HTTP 500 · '+inc.id
        inc.slack_card.payload.text=inc.slack_card.alert_text
        inc.slack_card.thread_replies[0].text='Frontend → checkout → payment. '+cause.summary+' Review the evidence in Lory before creating a sample fix PR.'
      }
    }
    return {
      status: cloudFallback.getDockerStatus(),
      chaos: cloudFallback.getChaosStatus(),
      fault,
      k8s_applied: false,
      k8s_detail: 'Simulated cleanly in Vercel Cloud Preview',
      incident: inc,
    };
  },
  injectDockerFault: (fault: string, autoTrigger = true) => cloudFallback.injectChaosFault(fault, autoTrigger),
  listRunbooks: () => {
    const {entries,hidden}=readLibrary();
    return {runbooks:[...entries,...seededRunbooks.filter(r=>!hidden.includes(r.id)).map(r=>({...r,steps:procedureSteps(r.content)}))]};
  },
  addRunbook: (body: { title: string; service: string; fault_pattern: string; risk: 'Safe' | 'Guarded'; kind?: 'runbook' | 'cookbook'; author: string; content: string; checks?: RunbookCheck[] }): RunbookEntry => {
    const rb: RunbookEntry = {
      id: `rb-${crypto.randomUUID()}`,
      ...body,
      uses: 0,
      steps: procedureSteps(body.content),
      updated_at: nowIso(),
    };
    writeLibrary({entries:[rb,...readLibrary().entries]});
    return rb;
  },
  deleteRunbook: (id: string) => {
    const {entries,hidden}=readLibrary();
    writeLibrary({entries:entries.filter(r=>r.id!==id),hidden:seededRunbooks.some(r=>r.id===id)?[...hidden,id]:hidden});
    return { ok: true };
  },
  getSlackActivity: (): SlackActivitySnapshot => ({
    channel: '#all-fulcrum-online-botique',
    slack_live: false,
    github_repo: 'shree1071/online-boutique-chaos',
    messages: [
      {
        ts: '1765619520.006',
        timestamp: nowIso(),
        author: 'fulcrum (APP)',
        is_bot: true,
        channel: '#all-fulcrum-online-botique',
        text: 'Paymentservice failure due to bad signingProfile configuration commit 14d3432 · Action suggested · High confidence · 95% · 2/2 evidence traced.',
        source: 'block-kit-card',
      },
      {
        ts: '1765619580.009',
        timestamp: nowIso(),
        author: 'oncall-sre',
        is_bot: false,
        channel: '#all-fulcrum-online-botique',
        text: '@fulcrum yes please draft and open the fix PR for review',
        source: 'slack-thread',
      },
    ],
    pull_requests: [
      {
        number: 6,
        title: 'fix(paymentservice): revert 14d3432 config regression & add circuit-breaker guard',
        state: 'merged',
        url: 'https://github.com/shree1071/online-boutique-chaos/pull/6',
        author: 'fulcrum-sre[bot]',
        branch: 'fulcrum/fix-paymentservice-1797193449',
        created_at: nowIso(),
        merged_at: nowIso(),
        labels: ['automated-fix', 'bug', 'fulcrum', 'ready-to-merge'],
      },
    ],
  }),
  runEvalCompare: (): EvalCompareReport => {
    evalCache = build14EvalReport();
    return evalCache;
  },
  getEvalReport: () => ({ report: evalCache }),
};
