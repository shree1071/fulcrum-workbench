import type { Graph } from './discover';
import type { Investigation } from './investigation';
import type { ConnectorView, MCPServerView, ObservabilityStatus, IncidentRecord, ToolEvent } from './types';

export type Source = {
  name: string;
  status: string;
  detail: string;
  node?: string;
  url?: string;
  at?: string;
  connector?: string;
};
export type Workspace = {
  demo: boolean;
  repository?: string;
  connectors: ConnectorView[];
  servers: MCPServerView[];
  obs?: ObservabilityStatus | null;
};
type Input = {
  workbench?: boolean;
  graph?: Graph;
  label?: string;
  incident?: IncidentRecord;
  steps?: ToolEvent[];
};

function github(value = '') {
  return /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\/[\w./%-]*)?$/.test(value) ? value : undefined;
}
const tools: [RegExp, string][] = [
  [/github/i, 'GitHub'],
  [/gitops|what_changed|deployment_history/i, 'Git changes'],
  [/slack/i, 'Slack'],
  [/prometheus/i, 'Prometheus'],
  [/grafana/i, 'Grafana'],
  [/loki/i, 'Loki'],
  [/datadog/i, 'Datadog'],
  [/log/i, 'Logs'],
  [/metric/i, 'Metrics'],
  [/trace/i, 'Traces'],
  [/kube|k8s/i, 'Kubernetes'],
  [/pod_status/i, 'Runtime'],
  [/runbook|kb_search/i, 'Knowledge base'],
  [/incident/i, 'Incidents'],
];

export function withSources(
  trace: Investigation | undefined,
  workspace: Workspace,
  input: Input = {},
): Investigation | undefined {
  if (!trace) return;
  const { graph, label, incident, steps = [] } = input;
  const { demo, servers } = workspace;
  const sources: Source[] = [...(trace.sources ?? [])];

  const repo = github(label);
  if (!trace.sources)
    for (const node of trace.nodes) {
      const id = node.name;
      const files = graph?.manifests?.[id];
      if (Array.isArray(files))
        sources.push({
          node: id,
          name: repo ? 'GitHub' : 'Folder',
          status: 'Imported',
          detail: [repo?.slice(19) ?? label, graph?.revision?.slice(0, 10), ...files.slice(0, 5)]
            .filter(Boolean)
            .join(' · '),
          url:
            repo && graph?.revision
              ? repo.split('/tree/')[0].replace(/\.git$/, '') + '/tree/' + graph.revision
              : repo,
          at: graph?.importedAt,
        });
      const declared = graph?.instruments?.[id];
      if (Array.isArray(declared))
        for (const name of declared)
          sources.push({
            node: id,
            name,
            status: 'Declared',
            detail: 'Found in manifest configuration or dependencies. Access has not been tested.',
          });
      if (!/configuration$/i.test(trace.source)) {
        const simulated = trace.source === 'Simulation';
        sources.push({
          node: id,
          name: simulated ? 'Outage' : trace.source.replace(/^./, (c) => c.toUpperCase()),
          status: simulated
            ? 'Simulated'
            : node.status === 'unknown'
              ? 'No data'
              : demo || /sample/i.test(trace.source)
                ? 'Sample'
                : 'Observed',
          detail: node.evidence.join(' · ') || node.status,
          at: trace.checked,
        });
      }
    }
  const repository = github('https://github.com/' + workspace.repository);
  if (
    !trace.sources &&
    repository &&
    (incident || input.workbench || graph?.project === 'workbench') &&
    !repo
  )
    sources.push({
      name: 'GitHub',
      status: demo ? 'Sample' : 'Configured',
      detail: 'Workspace repository · ' + workspace.repository,
      url: repository,
    });
  const cause = incident?.root_causes?.[0];
  if (cause?.change_ref)
    sources.push({
      name: github(cause.change_url) ? 'GitHub' : 'Git changes',
      status: demo ? 'Sample' : 'Suspected',
      detail: cause.change_ref,
      url: github(cause.change_url),
    });
  const pr = incident?.pull_request;
  if (pr)
    sources.push({
      name: github(pr.url) ? 'GitHub' : 'Pull request',
      status: demo ? 'Sample' : pr.live_forge ? 'Published' : 'Local',
      detail: 'PR #' + pr.number + ' · ' + pr.state,
      url: github(pr.url),
      at: pr.created_at,
    });
  const slack = incident?.slack_card;
  if (slack)
    sources.push({
      name: 'Slack',
      status: demo
        ? 'Sample'
        : slack.alert_status === 'failed'
          ? 'Failed'
          : slack.delivered_live
            ? 'Delivered'
            : slack.alert_status === 'sending'
              ? 'Sending'
              : 'Local',
      detail: [
        slack.thread_linked ? 'Thread linked' : 'No linked thread',
        slack.result_status && 'Result ' + slack.result_status,
      ]
        .filter(Boolean)
        .join(' · '),
    });
  for (const step of [...(incident?.steps ?? []), ...steps].slice(-40)) {
    if (!step.tool || step.evidence_id === 'EV-000' || step.tool === 'traverse_service_graph') continue;
    const server = servers.find((s) => s.tools?.some((t) => t.full_name === step.tool));
    const name = server?.name ?? tools.find(([pattern]) => pattern.test(step.tool))?.[1] ?? 'Tool';
    sources.push({
      name,
      status: step.error ? 'Failed' : demo ? 'Sample' : 'Recorded',
      detail: [step.evidence_id, step.tool].filter(Boolean).join(' · '),
      at: step.timestamp,
    });
  }
  return { ...trace, sources, connections: trace.connections ?? workspaceConnections(workspace) };
}
export function workspaceConnections({ demo, connectors, servers, obs }: Workspace) {
  const connections: Source[] = [];
  for (const c of connectors) {
    if (c.status === 'ready' || (obs && ['prometheus', 'grafana'].includes(c.id))) continue;
    connections.push({
      name: c.name,
      connector: c.id,
      status: demo ? 'Sample' : c.status === 'simulated' ? 'Simulated' : 'Connected',
      detail: 'Workspace connector',
      at: c.connected_at,
    });
  }
  if (obs)
    for (const id of ['prometheus', 'grafana'] as const) {
      if (id === 'grafana' ? obs.grafana_configured : obs.prometheus_configured)
        connections.push({
          name: id === 'grafana' ? 'Grafana' : 'Prometheus',
          connector: 'grafana',
          status: demo
            ? 'Sample'
            : (id === 'grafana' ? obs.grafana_reachable : obs.prometheus_reachable)
              ? 'Reachable'
              : 'Unreachable',
          detail: 'Connectivity check',
          at: obs.checked_at,
        });
    }
  for (const s of servers)
    connections.push({
      name: s.name,
      status: demo ? 'Sample' : s.status === 'error' ? 'Failed' : 'Connected',
      detail: 'MCP · ' + (s.tools ?? []).filter((t) => t.enabled).length + ' enabled tools',
      at: s.connected_at,
    });
  return connections;
}
