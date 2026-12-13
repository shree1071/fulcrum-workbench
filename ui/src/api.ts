import { cloudFallback } from './cloudFallback';
import type {
  ActionView,
  BoutiqueChaosStatus,
  CatalogEntryView,
  ChatAgentResult,
  ComposioConnectResult,
  ComposioStatus,
  ConnectorView,
  DiagnosisReviewStatus,
  DockerEcommerceStatus,
  EvalCompareReport,
  IncidentRecord,
  MCPCallResult,
  MCPServerView,
  RunbookEntry,
  SlackActivitySnapshot,
  SystemState,
  TelemetrySnapshot,
} from './types';

function asArray<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) ? value : [];
}

/**
 * The Go backend marshals nil slices as JSON `null`, but the TypeScript models
 * declare these fields as arrays. Rendering code (InvestigationTimeline, the
 * incident table, Slack mirror) calls `.map`/`.length` on them directly, so a
 * freshly-triggered incident used to throw and blank the whole app. Normalise
 * once here so no consumer has to re-guard every list it reads.
 */
export function normalizeIncident(raw: IncidentRecord | null | undefined): IncidentRecord {
  const inc = (raw ?? {}) as IncidentRecord;
  return {
    ...inc,
    coalesced_workloads: asArray(inc.coalesced_workloads),
    root_causes: asArray(inc.root_causes).map((rc) => ({
      ...rc,
      evidence: asArray(rc?.evidence),
      provenance: asArray(rc?.provenance),
    })),
    ruled_out: asArray(inc.ruled_out),
    data_gaps: asArray(inc.data_gaps),
    unresolved: asArray(inc.unresolved),
    steps: asArray(inc.steps),
    actions: asArray(inc.actions),
    usage: {
      model_calls: inc.usage?.model_calls ?? 0,
      input_tokens: inc.usage?.input_tokens ?? 0,
      output_tokens: inc.usage?.output_tokens ?? 0,
      cached_input_tokens: inc.usage?.cached_input_tokens ?? 0,
      cost_usd: inc.usage?.cost_usd ?? 0,
      priced: inc.usage?.priced ?? false,
    },
    diagnosis_review: { ...(inc.diagnosis_review ?? {}), status: inc.diagnosis_review?.status ?? 'pending' },
  };
}

const API_BASE = ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE || '').replace(/\/$/, '');

async function request<T>(url: string, init?: RequestInit, fallback?: () => T): Promise<T> {
  try {
    const res = await fetch(`${API_BASE}${url}`, {
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
      ...init,
    });
    const contentType = res.headers.get('content-type') || '';
    const isJSON = contentType.includes('application/json');
    if (res.ok && isJSON) {
      return (await res.json()) as T;
    }
    if (fallback && (res.status === 404 || !isJSON)) {
      return fallback();
    }
    const data = isJSON ? await res.json().catch(() => ({})) : {};
    throw new Error((data as { error?: string }).error ?? `Request failed: ${res.status}`);
  } catch (err) {
    if (fallback && err instanceof TypeError) {
      return fallback();
    }
    throw err;
  }
}

export const api = {
  getState: () => request<SystemState>('/api/state', undefined, cloudFallback.getState),
  listIncidents: () =>
    request<{ incidents: IncidentRecord[] }>('/api/incidents', undefined, cloudFallback.listIncidents).then((res) => ({
      ...res,
      incidents: asArray(res?.incidents).map(normalizeIncident),
    })),
  getIncident: (id: string) => request<IncidentRecord>(`/api/incidents/${id}`).then(normalizeIncident),
  triggerIncident: (body: {
    scenario_id?: string;
    alert_name?: string;
    namespace?: string;
    workload?: string;
    severity?: string;
    prompt?: string;
    inject_missing_logs?: boolean;
    simulate_429?: boolean;
    force_offline?: boolean;
  }) =>
    request<IncidentRecord>(
      '/api/incidents/trigger',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      () => cloudFallback.triggerIncident(body),
    ).then(normalizeIncident),
  reviewDiagnosis: (
    id: string,
    body: { status: DiagnosisReviewStatus; reviewer?: string; corrected_cause?: string; notes?: string },
  ) =>
    request<IncidentRecord>(
      `/api/incidents/${id}/diagnosis`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      () => cloudFallback.reviewDiagnosis(id, body),
    ).then(normalizeIncident),
  dryRunAction: (actionId: string, actor = 'oncall-sre') =>
    request<ActionView>(
      `/api/actions/${actionId}/dry-run`,
      {
        method: 'POST',
        body: JSON.stringify({ actor }),
      },
      () => cloudFallback.dryRunAction(actionId),
    ),
  approveAction: (actionId: string, actor = 'oncall-sre') =>
    request<IncidentRecord>(
      `/api/actions/${actionId}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({ actor }),
      },
      () => cloudFallback.approveAction(actionId),
    ).then(normalizeIncident),
  rejectAction: (actionId: string, reason: string, actor = 'oncall-sre') =>
    request<IncidentRecord>(
      `/api/actions/${actionId}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({ actor, reason }),
      },
      () => cloudFallback.rejectAction(actionId, reason),
    ).then(normalizeIncident),
  slackInteract: (body: {
    incident_id: string;
    action: 'approve' | 'reject' | 'feedback_up' | 'feedback_down' | 'silence' | 'thread_reply';
    action_id?: string;
    user?: string;
    window?: string;
    text?: string;
  }) =>
    request<IncidentRecord>(
      '/api/slack/interact',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      () => cloudFallback.slackInteract(body),
    ).then(normalizeIncident),
  sendIncidentPR: (incidentId: string, actor = 'oncall-sre') =>
    request<IncidentRecord>(
      `/api/incidents/${encodeURIComponent(incidentId)}/send-pr`,
      {
        method: 'POST',
        body: JSON.stringify({ actor }),
      },
      () => cloudFallback.sendIncidentPR(incidentId, actor),
    ).then(normalizeIncident),

  mergePR: (prNumber: number, reviewer = 'oncall-sre') =>
    request<IncidentRecord>(
      `/api/prs/${prNumber}/merge`,
      {
        method: 'POST',
        body: JSON.stringify({ reviewer }),
      },
      () => cloudFallback.mergePR(prNumber),
    ).then(normalizeIncident),
  closePR: (prNumber: number, reviewer = 'oncall-sre') =>
    request<IncidentRecord>(
      `/api/prs/${prNumber}/close`,
      {
        method: 'POST',
        body: JSON.stringify({ reviewer }),
      },
      () => cloudFallback.closePR(prNumber),
    ).then(normalizeIncident),
  listCatalog: () => request<{ entries: CatalogEntryView[] }>('/api/catalog', undefined, cloudFallback.listCatalog),
  getConnectors: () =>
    request<{ connectors: ConnectorView[]; mcp_servers: MCPServerView[] }>(
      '/api/connectors',
      undefined,
      cloudFallback.getConnectors,
    ),
  connectConnector: (body: { id: string; connected: boolean; endpoint?: string; account_label?: string }) =>
    request<ConnectorView>(
      '/api/connectors/connect',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      () => cloudFallback.connectConnector(body),
    ),
  getComposioStatus: () => request<ComposioStatus>('/api/composio/status', undefined, cloudFallback.getComposioStatus),
  configureComposio: (api_key: string) =>
    request<ComposioStatus>(
      '/api/composio/configure',
      {
        method: 'POST',
        body: JSON.stringify({ api_key }),
      },
      () => cloudFallback.configureComposio(api_key),
    ),
  connectComposio: (body: { connector_id: string; toolkit: string; endpoint?: string }) =>
    request<ComposioConnectResult>(
      '/api/composio/connect',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      () => cloudFallback.connectComposio(body),
    ),
  connectMCP: (body: { name: string; url: string; bearer_token?: string; token_env?: string }) =>
    request<MCPServerView>('/api/mcp/connect', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  disconnectMCP: (server_id: string) =>
    request<{ ok: boolean }>('/api/mcp/disconnect', {
      method: 'POST',
      body: JSON.stringify({ server_id }),
    }),
  toggleMCPTool: (server_id: string, tool: string, enabled: boolean) =>
    request<MCPServerView>('/api/mcp/toggle', {
      method: 'POST',
      body: JSON.stringify({ server_id, tool, enabled }),
    }),
  chatAgent: (body: { message: string; namespace?: string; workload?: string; provider?: string; mode?: string }) =>
    request<ChatAgentResult>(
      '/api/chat',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      () => cloudFallback.chatAgent(body),
    ),
  callMCPTool: (server_id: string, tool: string, args: unknown) =>
    request<MCPCallResult>(
      '/api/mcp/call',
      {
        method: 'POST',
        body: JSON.stringify({ server_id, tool, args }),
      },
      () => cloudFallback.callMCPTool(server_id, tool, args),
    ),
  runEvalCompare: () =>
    request<EvalCompareReport>('/api/eval/compare', { method: 'POST', body: '{}' }, cloudFallback.runEvalCompare),
  getEvalReport: () =>
    request<{ report: EvalCompareReport | null }>('/api/eval/report', undefined, cloudFallback.getEvalReport),
  getTelemetry: () => request<TelemetrySnapshot>('/api/telemetry', undefined, cloudFallback.getTelemetry),
  followUpIncident: (id: string, message: string, reviewer = 'oncall-sre') =>
    request<IncidentRecord>(
      `/api/incidents/${id}/followup`,
      {
        method: 'POST',
        body: JSON.stringify({ message, reviewer }),
      },
      () => cloudFallback.followUpIncident(id, message, reviewer),
    ).then(normalizeIncident),
  getDockerStatus: () => request<DockerEcommerceStatus>('/api/docker/status', undefined, cloudFallback.getDockerStatus),
  getChaosStatus: () => request<BoutiqueChaosStatus>('/api/chaos/status', undefined, cloudFallback.getChaosStatus),
  getSlackActivity: () => request<SlackActivitySnapshot>('/api/slack/activity', undefined, cloudFallback.getSlackActivity),
  injectDockerFault: (fault: string, auto_trigger = true) =>
    request<{ status: DockerEcommerceStatus; chaos?: BoutiqueChaosStatus; fault: string; k8s_applied?: boolean; incident?: IncidentRecord }>(
      '/api/docker/fault',
      {
        method: 'POST',
        body: JSON.stringify({ fault, auto_trigger }),
      },
      () => cloudFallback.injectDockerFault(fault, auto_trigger),
    ),
  injectChaosFault: (fault: string, auto_trigger = true) =>
    request<{ status: DockerEcommerceStatus; chaos: BoutiqueChaosStatus; fault: string; k8s_applied?: boolean; k8s_detail?: string; incident?: IncidentRecord }>(
      '/api/chaos/inject',
      {
        method: 'POST',
        body: JSON.stringify({ fault, auto_trigger }),
      },
      () => cloudFallback.injectChaosFault(fault, auto_trigger),
    ),
  listRunbooks: () => request<{ runbooks: RunbookEntry[] }>('/api/runbooks', undefined, cloudFallback.listRunbooks),
  addRunbook: (body: {
    title: string;
    service: string;
    fault_pattern: string;
    risk: 'Safe' | 'Guarded';
    author: string;
    content: string;
  }) =>
    request<RunbookEntry>(
      '/api/runbooks',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      () => cloudFallback.addRunbook(body),
    ),
  deleteRunbook: (id: string) =>
    request<{ ok: boolean }>(
      `/api/runbooks/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      },
      () => cloudFallback.deleteRunbook(id),
    ),
};
