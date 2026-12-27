export type DiagnosisReviewStatus = 'pending' | 'confirmed' | 'corrected' | 'rejected';

export interface ToolEvent {
  step: number;
  evidence_id: string;
  tool: string;
  args: string;
  output: string;
  duration_ms: number;
  truncated?: boolean;
  error?: string;
  timestamp: string;
}

export interface EvidenceGrounding {
  traced: number;
  total: number;
  ungrounded_indices?: number[];
}

export interface ProvenanceLink {
  label: string;
  url: string;
  kind?: string;
}

export interface HypothesisView {
  summary: string;
  confidence: number;
  change_ref?: string;
  change_url?: string;
  provenance?: ProvenanceLink[];
  evidence: string[];
  grounding?: EvidenceGrounding;
  suggested_action?: string;
  reversible: boolean;
}

export interface ActionView {
  id: string;
  op: string;
  description: string;
  target: string;
  reversible: boolean;
  blast_radius: number;
  status: 'pending' | 'approved' | 'rejected' | 'executed' | 'blocked';
  dry_run_preview?: string;
  result_url?: string;
  reviewed_by?: string;
  reviewed_at?: string;
  decision_reason?: string;
}

export interface UsageTotals {
  model_calls: number;
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  cost_usd: number;
  priced: boolean;
}

export interface SlackThreadReply {
  id: string;
  author: string;
  text: string;
  role: 'engineer' | 'fulcrum';
  timestamp: string;
  captured_to_pr?: boolean;
}

export interface SlackCardState {
  alert_status?: 'sending' | 'sent' | 'failed' | 'local';
  alert_text?: string;
  result_status?: 'sent' | 'failed';
  channel: string;
  message_ts: string;
  delivered_live: boolean;
  thread_linked?: boolean;
  payload: {
    text: string;
    blocks: Record<string, unknown>[];
  };
  feedback_vote?: 'up' | 'down';
  feedback_by?: string;
  silenced_until?: string;
  silenced_by?: string;
  thread_replies: SlackThreadReply[];
}

export interface PullRequestView {
  id: string;
  number: number;
  title: string;
  url: string;
  entry_path: string;
  state: 'open' | 'merged' | 'closed';
  live_forge: boolean;
  labels: string[];
  threatcheck_passed: boolean;
  threatcheck_findings?: string[];
  validation_warnings?: string[];
  markdown_body: string;
  comments: { author: string; body: string; timestamp: string }[];
  created_at: string;
  merged_at?: string;
}

export interface DiagnosisReview {
  status: DiagnosisReviewStatus;
  reviewer?: string;
  corrected_cause?: string;
  notes?: string;
  updated_at?: string;
}

export interface IncidentRecord {
  id: string;
  scenario_id?: string;
  fault_category?: string;
  title: string;
  alert_name: string;
  severity: string;
  environment: string;
  namespace: string;
  workload: string;
  trigger_key: string;
  coalesced_workloads?: string[];
  status: 'investigating' | 'completed' | 'failed';
  mode: 'live_gemini' | 'offline_replay' | 'simulated_429';
  model: string;
  started_at: string;
  completed_at?: string;
  duration_ms: number;
  recalled: boolean;
  recalled_entry?: string;
  recall_decision?: {
    fired: boolean;
    entry?: string;
    short_circuited: boolean;
    verify_unavailable?: boolean;
  };
  verified: boolean;
  pre_verify_confidence: number;
  confidence: number;
  verdict: string;
  root_causes: HypothesisView[];
  ruled_out: string[];
  data_gaps: string[];
  unresolved: string[];
  grounding?: EvidenceGrounding;
  usage: UsageTotals;
  retries: number;
  api_error?: string;
  steps: ToolEvent[];
  actions: ActionView[];
  slack_card?: SlackCardState;
  pull_request?: PullRequestView;
  diagnosis_review: DiagnosisReview;
}

export interface ScenarioSpec {
  id: string;
  name: string;
  category: 'gitops-change' | 'network-policy' | 'resource-saturation' | 'dependency-outage' | 'resilience';
  severity: string;
  environment: string;
  namespace: string;
  workload: string;
  alert_name: string;
  prompt: string;
  fault_injection_cmd: string;
  known_root_cause: string;
  expected_change_ref?: string;
  has_missing_data?: boolean;
  simulates_429?: boolean;
  coalesced_alerts?: string[];
}

export interface AuditEntry {
  seq: number;
  timestamp: string;
  actor: string;
  op: string;
  target: string;
  decision: string;
  reason?: string;
  hash: string;
}

export interface EvalScenarioResult {
  scenario_id: string;
  category: string;
  known_cause: string;
  fulcrum_pass: boolean;
  fulcrum_confidence: number;
  fulcrum_grounding_ratio: number;
  fulcrum_duration_ms: number;
  fulcrum_calls: number;
  fulcrum_tokens: number;
  fulcrum_cost_usd: number;
  fulcrum_recalled: boolean;
  fulcrum_summary: string;
  fulcrum_retries: number;
  baseline_pass: boolean;
  baseline_confidence: number;
  baseline_grounding_ratio: number;
  baseline_duration_ms: number;
  baseline_calls: number;
  baseline_tokens: number;
  baseline_cost_usd: number;
  baseline_summary: string;
  baseline_miss_reason?: string;
}

export interface EvalCompareReport {
  generated_at: string;
  mode: string;
  model: string;
  baseline_name: string;
  total_scenarios: number;
  fulcrum_accuracy: number;
  baseline_accuracy: number;
  fulcrum_avg_grounding: number;
  baseline_avg_grounding: number;
  fulcrum_avg_ms: number;
  baseline_avg_ms: number;
  fulcrum_total_tokens: number;
  baseline_total_tokens: number;
  fulcrum_total_cost_usd: number;
  baseline_total_cost_usd: number;
  results: EvalScenarioResult[];
}

export interface CatalogEntryView {
  path: string;
  title: string;
  type: string;
  resource: string;
  description: string;
  recalls: number;
  resolved: number;
  trust_factor: number;
  body: string;
}

export interface MCPToolView {
  name: string;
  full_name: string;
  description: string;
  input_schema: Record<string, unknown>;
  enabled: boolean;
  sample_args: string;
}

export interface ChatAgentResult {
  skills?:string[];
  report_md?: string;
  id: string;
  question: string;
  answer: string;
  steps: ToolEvent[];
  model: string;
  mode: string;
  status: 'completed' | 'failed';
  error?: string;
  started_at: string;
  duration_ms: number;
}

export interface MCPServerView {
  id: string;
  name: string;
  transport: 'builtin' | 'streamable-http';
  url: string;
  status: 'connected' | 'error';
  last_error?: string;
  connected_at: string;
  tools: MCPToolView[];
}

export interface ConnectorView {
  id: string;
  name: string;
  category: string;
  status: 'connected' | 'simulated' | 'ready';
  detail: string;
  config_hint: string;
  endpoint?: string;
  icon_path?: string;
  account_label?: string;
  connected_at?: string;
  composio_slug?: string;
}

export interface ComposioStatus {
  configured: boolean;
  mode: 'live_composio' | 'sandbox_oauth';
  base_url: string;
  toolkits: string[];
}

export interface ComposioConnectResult {
  mode: string;
  toolkit: string;
  redirect_url?: string;
  connection: ConnectorView;
  message: string;
}

export interface MCPCallResult {
  server_id: string;
  tool: string;
  duration_ms: number;
  output: string;
  error?: string;
  timestamp: string;
}

export interface SystemState {
  mode: 'live_gemini' | 'offline_replay';
  gemini_configured: boolean;
  gemini_model: string;
  slack_live: boolean;
  forge_live: boolean;
  github_repo?: string;
  actions_mode: string;
  catalog_entries: number;
  rate_limit_retries_total: number;
  scenarios: ScenarioSpec[];
  audit_log: AuditEntry[];
}

export interface TelemetryEvent {
  id: string;
  timestamp: string;
  service: string;
  level: 'INFO' | 'WARN' | 'ERROR' | 'FATAL' | string;
  message: string;
  source: 'logs' | 'health' | 'container' | string;
}

export interface TelemetryContainer {
  name: string;
  status: string;
  state: string;
  ports: string;
}

export interface ServiceBucket {
  ts: string;
  rps: number;
  error_pct: number;
  p95_ms: number;
  requests: number;
  errors: number;
}

export interface ServiceTelemetry {
  name: string;
  layer: 'ENTRY' | 'L1' | 'L2' | 'DOWNSTREAM' | string;
  role: string;
  status: 'healthy' | 'degraded' | 'down' | 'offline' | string;
  is_origin: boolean;
  rps: number;
  error_pct: number;
  peak_error_pct: number;
  p95_ms: number;
  baseline_p95_ms: number;
  buckets: ServiceBucket[];
}

export interface ChaosExperiment {
  id: string;
  kind: 'PodChaos' | 'NetworkChaos' | 'StressChaos' | 'HTTPChaos' | 'DNSChaos' | string;
  name: string;
  target: string;
  origin_node: string;
  manifest: string;
  summary: string;
  crd_snippet: string;
}

export interface BoutiqueChaosStatus {
  namespace: string;
  repo: string;
  cluster_reachable: boolean;
  active_fault: string;
  active_crd?: string;
  active_kind?: string;
  target_service?: string;
  healthy: boolean;
  total_rps: number;
  failing_count: number;
  origin_service?: string;
  worst_service?: string;
  worst_error_pct: number;
  experiments: ChaosExperiment[];
  checked_at: string;
}

export interface ServiceEdge {
  from: string;
  to: string;
  rps: number;
  error_pct: number;
  healthy: boolean;
}

export interface TelemetrySnapshot {
  checked_at: string;
  running: boolean;
  healthy: boolean;
  http_status: number;
  fault_mode?: string;
  error?: string;
  containers: TelemetryContainer[];
  events: TelemetryEvent[];
  services?: ServiceTelemetry[];
  edges?: ServiceEdge[];
}

export interface DockerEcommerceStatus {
  running: boolean;
  healthy: boolean;
  storefront_url: string;
  http_status: number;
  fault_mode?: string;
  error_detail?: string;
  containers: TelemetryContainer[];
  checked_at: string;
}

export interface SlackChannelMessage {
  ts: string;
  timestamp: string;
  author: string;
  is_bot: boolean;
  channel: string;
  text: string;
  source: string;
}

export interface RunbookCheck {
  label: string;
  query: string;
  unit?: string;
  dashboard_uid?: string;
  panel_id?: number;
  window_minutes?: number;
}

export interface RunbookEntry {
  id: string;
  title: string;
  service: string;
  fault_pattern: string;
  risk: 'Safe' | 'Guarded' | string;
  kind?: 'runbook' | 'cookbook' | string;
  author: string;
  content: string;
  steps: string[];
  checks?: RunbookCheck[];
  uses?: number;
  last_used_at?: string;
  updated_at: string;
}

export interface RepoPullSummary {
  number: number;
  title: string;
  state: string;
  url: string;
  author: string;
  branch: string;
  created_at: string;
  merged_at?: string;
  labels?: string[];
}

export interface SlackActivitySnapshot {
  channel: string;
  slack_live: boolean;
  messages: SlackChannelMessage[];
  github_repo?: string;
  pull_requests: RepoPullSummary[];
}

export interface MetricSnapshotPoint {
  ts: number;
  value: number;
}

export interface MetricSnapshotSeries {
  name: string;
  labels?: Record<string, string>;
  points: MetricSnapshotPoint[];
  baseline: number;
  peak: number;
  peak_ts: number;
  latest: number;
  min: number;
}

export interface MetricSnapshot {
  kind: 'metric_snapshot';
  source: string;
  title: string;
  description?: string;
  query: string;
  unit?: string;
  start: number;
  end: number;
  step_seconds: number;
  summary: string;
  series: MetricSnapshotSeries[];
  grafana_url?: string;
  truncated?: boolean;
}

export interface ObservabilityStatus {
  prometheus_configured: boolean;
  prometheus_url?: string;
  prometheus_reachable: boolean;
  prometheus_flavor?: string;
  prometheus_error?: string;
  prometheus_alerts: number;
  prometheus_firing: number;
  grafana_configured: boolean;
  grafana_url?: string;
  grafana_reachable: boolean;
  grafana_datasource_uid?: string;
  grafana_version?: string;
  grafana_error?: string;
  default_dashboard_url?: string;
  sample_explore_url?: string;
  checked_at: string;
}

export interface CheckAssertion {
  op: 'lt' | 'lte' | 'gt' | 'gte' | 'eq' | 'ne' | string;
  value: number;
}

export interface CheckSample {
  timestamp: string;
  value: number;
  status: 'pass' | 'fail' | 'error' | string;
}

export interface HealthCheck {
  id: string;
  name: string;
  title: string;
  priority: 'critical' | 'high' | 'medium' | 'low' | string;
  state?: 'proven' | 'silent' | string;
  query: string;
  unit?: string;
  dashboard_uid?: string;
  panel_id?: number;
  assertion: CheckAssertion;
  interval_seconds: number;
  paused: boolean;
  run_count: number;
  fail_count: number;
  error_count: number;
  last_status?: 'pass' | 'fail' | 'error' | string;
  last_value?: number;
  last_label?: string;
  last_observed?: string;
  last_run_at?: string;
  last_error?: string;
  history?: CheckSample[];
  created_at: string;
}

export interface GrafanaWebhookEvent {
  timestamp: string;
  fingerprint: string;
  alert_name: string;
  workload: string;
  namespace: string;
  status: string;
  action: 'opened' | 'correlated' | 'auto_resolved' | 'ignored' | string;
  incident_id?: string;
  score?: number;
  breakdown?: string;
  llm_skipped: boolean;
}

export interface GrafanaWebhookStats {
  webhook_url: string;
  received: number;
  opened: number;
  correlated: number;
  resolved: number;
  llm_skipped: number;
  events: GrafanaWebhookEvent[];
}

export interface LearningSyncResult {
  repo: string;
  synced: number;
  skipped: number;
  total_catalog_entries: number;
  synced_at: string;
}
