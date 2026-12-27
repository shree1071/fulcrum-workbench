import { account, accounts, sandbox } from '../workspace';
import { testWorkspace } from '../AccountGate';
import { api } from '../api';
import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ComposioConnectResult,
  ComposioStatus,
  ConnectorView,
  MCPCallResult,
  MCPServerView,
  MCPToolView,
  MetricSnapshot,
  ObservabilityStatus,
} from '../types';
import { MetricSnapshotCard } from './MetricSnapshotCard';

interface Props {
  connectors: ConnectorView[];
  mcpServers: MCPServerView[];
  composio: ComposioStatus | null;
  focusConnectorId?: string | null;
  onClearFocus?: () => void;
  onOpenWizard: () => void;
  onConfigureComposio: (apiKey: string) => Promise<void>;
  onConnectComposio: (body: { connector_id: string; toolkit: string }) => Promise<ComposioConnectResult>;
  onConnectMCP: (body: {
    name: string;
    url: string;
    bearer_token?: string;
    token_env?: string;
  }) => Promise<void>;
  onDisconnectMCP: (serverId: string) => Promise<void>;
  onToggleMCPTool: (serverId: string, tool: string, enabled: boolean) => Promise<void>;
  onCallMCPTool: (serverId: string, tool: string, args: unknown) => Promise<MCPCallResult>;
  onRefresh: () => Promise<void>;
  busy: boolean;
}

export function ConnectorsAndMCP({
  connectors,
  mcpServers,
  composio,
  focusConnectorId,
  onClearFocus,
  onOpenWizard,
  onConfigureComposio,
  onConnectComposio,
  onConnectMCP,
  onDisconnectMCP,
  onToggleMCPTool,
  onCallMCPTool,
  onRefresh,
  busy,
}: Props) {
  const [name, setName] = useState('custom-mcp');
  const [url, setUrl] = useState('');
  const [tokenEnv, setTokenEnv] = useState('');
  const [bearerToken, setBearerToken] = useState('');
  const [showConnectForm, setShowConnectForm] = useState(false);

  const [connSearch, setConnSearch] = useState('');
  const [connCat, setConnCat] = useState('All');
  const [configTarget, setConfigTarget] = useState<ConnectorView | null>(null);
  const [checks, setChecks] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [testing, setTesting] = useState('');
  const [promUrl, setPromUrl] = useState('http://127.0.0.1:9090');
  const [grafanaUrl, setGrafanaUrl] = useState('http://127.0.0.1:3000');
  const [grafanaToken, setGrafanaToken] = useState('');
  const [grafanaDSUID, setGrafanaDSUID] = useState('prometheus');
  const [obsStatus, setObsStatus] = useState<ObservabilityStatus | null>(null);
  const [obsBusy, setObsBusy] = useState(false);
  const [obsError, setObsError] = useState('');
  const [previewQuery, setPreviewQuery] = useState('up');
  const [previewSnap, setPreviewSnap] = useState<MetricSnapshot | null>(null);

  useEffect(() => {
    if (configTarget?.id !== 'grafana' || sandbox()) return;
    let active = true;
    setObsError('');
    api
      .getObservabilityStatus()
      .then((st) => {
        if (!active) return;
        setObsStatus(st);
        if (st.prometheus_url) setPromUrl(st.prometheus_url);
        if (st.grafana_url) setGrafanaUrl(st.grafana_url);
        if (st.grafana_datasource_uid) setGrafanaDSUID(st.grafana_datasource_uid);
      })
      .catch(() => {
        /* user can still enter URLs manually */
      });
    return () => {
      active = false;
    };
  }, [configTarget?.id]);

  async function saveObservability() {
    setObsBusy(true);
    setObsError('');
    setPreviewSnap(null);
    try {
      const st = await api.configureObservability({
        prometheus_url: promUrl.trim(),
        grafana_url: grafanaUrl.trim(),
        grafana_token: grafanaToken.trim() || undefined,
        grafana_datasource_uid: grafanaDSUID.trim() || undefined,
      });
      setObsStatus(st);
      setGrafanaToken('');
      const ok = st.prometheus_reachable || st.grafana_reachable;
      const parts = [
        st.prometheus_configured
          ? st.prometheus_reachable
            ? `Prometheus OK (${st.prometheus_flavor || 'promql'}, ${st.prometheus_firing}/${st.prometheus_alerts} firing)`
            : `Prometheus error: ${st.prometheus_error || 'unreachable'}`
          : 'Prometheus not set',
        st.grafana_configured
          ? st.grafana_reachable
            ? `Grafana OK${st.grafana_version ? ` v${st.grafana_version}` : ''}`
            : `Grafana error: ${st.grafana_error || 'unreachable'}`
          : 'Grafana not set',
      ];
      setChecks((c) => ({ ...c, grafana: { ok, message: parts.join(' · ') } }));
      await onRefresh();
    } catch (e) {
      setObsError(e instanceof Error ? e.message : 'Failed to save observability settings');
    } finally {
      setObsBusy(false);
    }
  }

  async function runPreviewSnapshot() {
    setObsBusy(true);
    setObsError('');
    try {
      const snap = await api.captureMetricSnapshot({
        query: previewQuery.trim() || 'up',
        title: `Preview: ${previewQuery.trim() || 'up'}`,
        window_minutes: 30,
      });
      setPreviewSnap(snap);
    } catch (e) {
      setObsError(e instanceof Error ? e.message : 'Snapshot query failed');
    } finally {
      setObsBusy(false);
    }
  }
  async function test(id: string) {
    setTesting(id);
    try {
      let message = '';
      if (id === 'supabase') message = await testWorkspace();
      else if (id === 'kubectl') {
        const { graph, label } = await api.clusterGraph(AbortSignal.timeout(18000));
        if (!graph.nodes.length) throw Error('No deployments found in this namespace.');
        message = label + ' · ' + graph.nodes.length + ' services · ' + graph.nodes.slice(0, 3).join(', ');
      } else if (id === 'grafana') {
        const result = await api.graph(
          { project: 'fulcrum', nodes: ['prometheus'], edges: [], source: 'prometheus' },
          AbortSignal.timeout(8000),
        );
        if (result.warning || result.source !== 'prometheus')
          throw Error(result.warning || 'No Prometheus response');
        message = 'Prometheus accepted the up[2m] query · ' + result.checked;
      } else throw Error('No live test available');
      setChecks((c) => ({
        ...c,
        [id]: { ok: true, message: message + ' · ' + new Date().toLocaleTimeString() },
      }));
    } catch (e) {
      setChecks((c) => ({
        ...c,
        [id]: { ok: false, message: e instanceof Error ? e.message : 'Connection failed' },
      }));
    } finally {
      setTesting('');
    }
  }
  const [composioKeyInput, setComposioKeyInput] = useState('');
  const [composioResult, setComposioResult] = useState<ComposioConnectResult | null>(null);

  const [selectedServerId, setSelectedServerId] = useState<string>('fulcrum-local');
  const [selectedTool, setSelectedTool] = useState<MCPToolView | null>(mcpServers[0]?.tools[0] ?? null);
  const [argsText, setArgsText] = useState<string>(
    mcpServers[0]?.tools[0]?.sample_args || '{\n  "namespace": "boutique"\n}',
  );
  const [callResult, setCallResult] = useState<MCPCallResult | null>(null);
  const [callError, setCallError] = useState<string | null>(null);
  const [runningTool, setRunningTool] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!focusConnectorId) return;
    const target = connectors.find((c) => c.id === focusConnectorId);
    if (target) {
      setConfigTarget(target);

      onClearFocus?.();
    }
  }, [focusConnectorId, connectors, onClearFocus]);

  const origin =
    typeof window !== 'undefined' && !accounts ? window.location.origin : 'http://127.0.0.1:8080';
  const claudeSnippet = JSON.stringify(
    {
      mcpServers: {
        fulcrum: { command: 'fulcrum', args: ['mcp', '.fulcrum-workbench/kb'] },
        'fulcrum-http': { url: `${origin}/mcp` },
      },
    },
    null,
    2,
  );

  const categories = useMemo(() => {
    const cats = Array.from(new Set(connectors.map((c) => c.category)));
    return ['All', ...cats];
  }, [connectors]);

  const filteredConnectors = useMemo(() => {
    const q = connSearch.trim().toLowerCase();
    return connectors.filter((c) => {
      const catMatch = connCat === 'All' || c.category === connCat;
      const textMatch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.detail.toLowerCase().includes(q);
      return catMatch && textMatch;
    });
  }, [connectors, connCat, connSearch]);

  const copyText = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleSelectTool = (serverId: string, tool: MCPToolView) => {
    setSelectedServerId(serverId);
    setSelectedTool(tool);
    setArgsText(tool.sample_args || '{}');
    setCallResult(null);
    setCallError(null);
  };

  const activeServer = mcpServers.find((s) => s.id === selectedServerId) ?? mcpServers[0];
  const activeTool = selectedTool ?? activeServer?.tools[0] ?? null;

  const handleRunTool = async () => {
    if (!activeTool) return;
    setRunningTool(true);
    setCallError(null);
    try {
      const parsed = argsText.trim() ? JSON.parse(argsText) : {};
      const res = await onCallMCPTool(activeServer.id, activeTool.name, parsed);
      setCallResult(res);
    } catch (err) {
      setCallError(err instanceof Error ? err.message : 'Invalid JSON arguments or tool error');
    } finally {
      setRunningTool(false);
    }
  };

  const catalog: ConnectorView[] = accounts
    ? [
        {
          id: 'supabase',
          name: 'Supabase',
          category: 'Workspace',
          status: 'ready',
          detail: 'Private chat history, reports and service maps.',
          config_hint: 'Sign in with your own account to verify access.',
        },
        ...filteredConnectors,
      ]
    : filteredConnectors;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
            05 · Integrations &amp; MCP
          </div>
          <h1 className="mt-1 text-[28px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#f7f8f8]">
            Connectors &amp; MCP
          </h1>
          <p className="mt-1 text-sm text-[#8a8f98]">
            {sandbox()
              ? 'Sample catalog. Live connections require an authorized operator account.'
              : 'Check telemetry or register a Streamable HTTP MCP server to discover its tools.'}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={onOpenWizard}
            className="linear-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs text-[#27a644]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Guided Setup Wizard
          </button>
          <button
            onClick={() => onRefresh()}
            className="linear-btn-secondary inline-flex items-center gap-2 px-3.5 py-2 text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#8a8f98]" />
            Refresh
          </button>
          <button
            disabled={sandbox()}
            onClick={() => setShowConnectForm((v) => !v)}
            className="linear-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Custom MCP Server
          </button>
        </div>
      </div>

      {!sandbox() && (
        <>
          <div className="linear-panel flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[#5e6ad2]/40 bg-[#5e6ad2]/15">
                <Sparkles className="h-4 w-4 text-[#828fff]" />
              </div>
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#f7f8f8]">
                  <span>Composio Managed OAuth</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      composio?.configured ? 'bg-[#27a644]/15 text-[#27a644]' : 'bg-[#18191a] text-[#8a8f98]'
                    }`}
                  >
                    {composio?.configured ? 'Live v3.1 API' : 'Sandbox Mode'}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-[#8a8f98]">
                  Managed OAuth for Slack, GitHub, PagerDuty, Jira, Confluence, Datadog &amp; Sentry with
                  server-side tokens.
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-64">
                <KeyRound className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#62666d]" />
                <input
                  type="password"
                  value={composioKeyInput}
                  onChange={(e) => setComposioKeyInput(e.target.value)}
                  placeholder={
                    composio?.configured ? 'Key saved (paste to rotate)' : 'COMPOSIO_API_KEY (optional)'
                  }
                  className="w-full rounded-[8px] border border-[#23252a] bg-[#010102] py-1.5 pl-8 pr-2.5 text-xs text-[#f7f8f8] placeholder:text-[#62666d] focus:border-[#5e6ad2] focus:outline-none"
                />
              </div>
              <button
                disabled={busy || !composioKeyInput.trim()}
                onClick={async () => {
                  await onConfigureComposio(composioKeyInput.trim());
                  setComposioKeyInput('');
                }}
                className="linear-btn-secondary px-3 py-1.5 text-xs disabled:opacity-40"
              >
                Save Key
              </button>
            </div>
          </div>

          {composioResult && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#27a644]/40 bg-[#27a644]/10 p-3 text-xs text-[#d0d6e0]">
              <span>
                <strong className="text-[#f7f8f8]">Composio ({composioResult.toolkit}):</strong>{' '}
                {composioResult.message}
              </span>
              {composioResult.redirect_url && (
                <a
                  href={composioResult.redirect_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[#27a644] hover:underline"
                >
                  Open Composio Link <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          )}
        </>
      )}
      {/* Add External MCP Server Drawer */}
      {showConnectForm && (
        <div className="linear-panel border-[#5e6ad2]/40 p-5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-[#f7f8f8]">
              Connect External Streamable-HTTP MCP Server
            </h3>
            <button
              type="button"
              onClick={() => {
                setName('fulcrum-loopback-test');
                setUrl(`${origin}/mcp`);
              }}
              className="text-xs font-medium text-[#5e6ad2] hover:text-[#828fff]"
            >
              Fill local /mcp test URL
            </button>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!url.trim()) return;
              try {
                await onConnectMCP({
                  name: name.trim() || 'external-mcp',
                  url: url.trim(),
                  token_env: tokenEnv.trim() || undefined,
                  bearer_token: bearerToken.trim() || undefined,
                });
              } catch (e) {
                setCallError(e instanceof Error ? e.message : 'MCP handshake failed');
                return;
              }
              setBearerToken('');
              setShowConnectForm(false);
            }}
            className="mt-3 grid gap-3 text-xs sm:grid-cols-4"
          >
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Server name"
              className="rounded-[8px] border border-[#23252a] bg-[#010102] px-3 py-2 text-[#f7f8f8] focus:border-[#5e69d1] focus:outline-none"
            />
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="http://127.0.0.1:9000/mcp"
              className="rounded-[8px] border border-[#23252a] bg-[#010102] px-3 py-2 text-[#f7f8f8] focus:border-[#5e69d1] focus:outline-none sm:col-span-2"
            />
            <input
              value={tokenEnv}
              onChange={(e) => setTokenEnv(e.target.value)}
              placeholder="Token env var (optional)"
              className="rounded-[8px] border border-[#23252a] bg-[#010102] px-3 py-2 text-[#f7f8f8] focus:border-[#5e69d1] focus:outline-none"
            />
            <input
              type="password"
              value={bearerToken}
              onChange={(e) => setBearerToken(e.target.value)}
              placeholder="Optional bearer token (held server-side)"
              className="rounded-[8px] border border-[#23252a] bg-[#010102] px-3 py-2 text-[#f7f8f8] focus:border-[#5e69d1] focus:outline-none sm:col-span-3"
            />
            <button
              type="submit"
              disabled={busy || !url.trim()}
              className="linear-btn-primary inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50"
            >
              <Link2 className="h-3.5 w-3.5" />
              Initialize &amp; Discover
            </button>
          </form>
        </div>
      )}

      {/* Search + Category Pills */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setConnCat(cat)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                connCat === cat
                  ? 'bg-[#5e6ad2] text-white'
                  : 'border border-[#23252a] bg-[#0f1011] text-[#8a8f98] hover:text-[#f7f8f8]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="relative w-64">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#62666d]" />
          <input
            value={connSearch}
            onChange={(e) => setConnSearch(e.target.value)}
            placeholder="Search connectors..."
            className="w-full rounded-[8px] border border-[#23252a] bg-[#0f1011] py-2 pl-9 pr-3 text-xs text-[#f7f8f8] placeholder:text-[#62666d] focus:border-[#5e69d1] focus:outline-none"
          />
        </div>
      </div>

      {/* Connectors Grid */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {catalog
          .filter(
            (c) =>
              c.id !== 'supabase' ||
              (connCat === 'All' && 'supabase'.includes(connSearch.trim().toLowerCase())),
          )
          .map((c) => {
            const isConnected = checks[c.id]?.ok === true;
            return (
              <div
                key={c.id}
                className={`linear-panel flex flex-col justify-between p-4 text-xs transition hover:border-[#34343a] ${
                  isConnected ? 'border-[#27a644]/35' : ''
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] border border-[#23252a] bg-white p-1.5">
                        {c.icon_path ? (
                          <img src={c.icon_path} alt={c.name} className="h-full w-full object-contain" />
                        ) : (
                          <Server className="h-5 w-5 text-[#5e6ad2]" />
                        )}
                      </div>
                      <div>
                        <div className="font-medium text-[#f7f8f8]">{c.name}</div>
                        <div className="text-[11px] text-[#62666d]">{c.category}</div>
                      </div>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        isConnected
                          ? 'bg-[#27a644]/15 text-[#27a644]'
                          : c.status === 'simulated'
                            ? 'bg-[#5e6ad2]/15 text-[#828fff]'
                            : 'bg-[#18191a] text-[#8a8f98]'
                      }`}
                    >
                      {isConnected && <Check className="h-2.5 w-2.5" />}
                      {isConnected
                        ? 'Verified'
                        : checks[c.id]
                          ? 'Failed'
                          : sandbox()
                            ? 'Sandbox'
                            : c.status === 'simulated'
                              ? 'Sandbox'
                              : c.id === 'kubectl' || c.id === 'grafana'
                                ? 'Not tested'
                                : c.status === 'connected'
                                  ? 'Configured'
                                  : 'Setup'}
                    </span>
                  </div>
                  <p className="mt-3 text-[11px] leading-relaxed text-[#8a8f98]">{c.detail}</p>
                </div>

                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#23252a] pt-3">
                  <div className="flex items-center gap-1.5">
                    <button
                      disabled={busy}
                      onClick={() => {
                        setConfigTarget(c);
                      }}
                      title="View connection instructions"
                      className={`inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-[11px] font-medium transition disabled:opacity-50 ${
                        isConnected
                          ? 'border border-[#27a644]/40 bg-[#27a644]/10 text-[#27a644] hover:bg-[#27a644]/20'
                          : 'border border-[#2a2d35] bg-[#141518] text-[#d0d6e0] hover:border-[#5e6ad2]/60 hover:text-[#f7f8f8]'
                      }`}
                    >
                      {isConnected ? <Check className="h-3 w-3" /> : <Settings className="h-3 w-3" />}
                      {isConnected ? 'Results' : 'Setup details'}
                    </button>

                    {!sandbox() && composio?.configured && !isConnected && c.composio_slug && (
                      <button
                        disabled={busy}
                        onClick={async () => {
                          const res = await onConnectComposio({
                            connector_id: c.id,
                            toolkit: c.composio_slug!,
                          });
                          setComposioResult(res);
                        }}
                        title="Connect via Composio OAuth"
                        className="inline-flex items-center gap-1 rounded-[6px] border border-[#5e6ad2]/40 bg-[#5e6ad2]/10 px-2 py-1.5 text-[10px] font-medium text-[#828fff] hover:bg-[#5e6ad2]/20"
                      >
                        <Sparkles className="h-2.5 w-2.5" />
                        Composio OAuth
                      </button>
                    )}
                  </div>

                  {((c.id === 'supabase' && !account?.owner.startsWith('demo:')) ||
                    (!sandbox() && ['kubectl', 'grafana'].includes(c.id))) && (
                    <button
                      className="linear-btn-secondary p-2 text-xs"
                      disabled={!!testing}
                      onClick={() => {
                        setConfigTarget(c);
                        void test(c.id);
                      }}
                    >
                      {testing === c.id ? 'Testing…' : 'Test connection'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
      </div>

      {/* Configure / Guided Setup Modal */}
      {configTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className={`linear-panel w-full p-6 ${configTarget.id === 'grafana' ? 'max-w-xl max-h-[90vh] overflow-y-auto' : 'max-w-md'}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                {configTarget.icon_path && (
                  <div className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-white p-1.5">
                    <img
                      src={configTarget.icon_path}
                      alt={configTarget.name}
                      className="h-full w-full object-contain"
                    />
                  </div>
                )}
                <div>
                  <h3 className="text-sm font-semibold text-[#f7f8f8]">{configTarget.name}</h3>
                  <div className="text-[11px] text-[#8a8f98]">{configTarget.category}</div>
                </div>
              </div>
              <button onClick={() => setConfigTarget(null)} className="text-[#8a8f98] hover:text-[#f7f8f8]">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="linear-inset p-3 text-[11px] text-[#8a8f98]">
                Adapter hint: <code className="text-[#828fff]">{configTarget.config_hint}</code>
              </div>
              {configTarget.id === 'kubectl' && (
                <p>
                  Set FULCRUM_GRAPH_KUBE_CONTEXT and FULCRUM_GRAPH_NAMESPACE on the workbench, restart it and
                  test deployment discovery.
                </p>
              )}
              {configTarget.id === 'grafana' && !sandbox() && (
                <div className="space-y-3 rounded-[10px] border border-[#252831] bg-[#0a0b0f] p-3.5">
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="text-[10px] font-medium uppercase tracking-[0.04em] text-[#8a8f98]">
                        Prometheus URL
                      </span>
                      <input
                        value={promUrl}
                        onChange={(e) => setPromUrl(e.target.value)}
                        placeholder="http://127.0.0.1:9090"
                        className="w-full rounded-[7px] border border-[#262932] bg-[#12141a] px-2.5 py-1.5 font-mono text-[11px] text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] font-medium uppercase tracking-[0.04em] text-[#8a8f98]">
                        Grafana URL (optional)
                      </span>
                      <input
                        value={grafanaUrl}
                        onChange={(e) => setGrafanaUrl(e.target.value)}
                        placeholder="http://127.0.0.1:3000"
                        className="w-full rounded-[7px] border border-[#262932] bg-[#12141a] px-2.5 py-1.5 font-mono text-[11px] text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] font-medium uppercase tracking-[0.04em] text-[#8a8f98]">
                        Grafana Datasource UID
                      </span>
                      <input
                        value={grafanaDSUID}
                        onChange={(e) => setGrafanaDSUID(e.target.value)}
                        placeholder="prometheus"
                        className="w-full rounded-[7px] border border-[#262932] bg-[#12141a] px-2.5 py-1.5 font-mono text-[11px] text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] font-medium uppercase tracking-[0.04em] text-[#8a8f98]">
                        Grafana API Token (optional)
                      </span>
                      <input
                        type="password"
                        value={grafanaToken}
                        onChange={(e) => setGrafanaToken(e.target.value)}
                        placeholder="Held server-side only"
                        className="w-full rounded-[7px] border border-[#262932] bg-[#12141a] px-2.5 py-1.5 font-mono text-[11px] text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={obsBusy}
                      onClick={() => void saveObservability()}
                      className="linear-btn-primary px-3 py-1.5 text-[11px] disabled:opacity-50"
                    >
                      {obsBusy ? 'Checking…' : 'Save & Test Connection'}
                    </button>
                    {obsStatus?.sample_explore_url && (
                      <a
                        href={obsStatus.sample_explore_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-[7px] border border-[#2a2d35] bg-[#14161c] px-2.5 py-1.5 text-[11px] text-[#ffd27d] hover:border-[#f5a623]/50"
                      >
                        Open Grafana Explore <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>

                  {obsStatus && (
                    <div className="flex flex-wrap gap-2 text-[10px]">
                      <span
                        className={`rounded-full px-2 py-0.5 ${
                          obsStatus.prometheus_reachable
                            ? 'bg-[#27a644]/15 text-[#7ce39c]'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        Prometheus:{' '}
                        {obsStatus.prometheus_reachable
                          ? `reachable (${obsStatus.prometheus_firing}/${obsStatus.prometheus_alerts} firing alerts)`
                          : obsStatus.prometheus_error || 'not reachable'}
                      </span>
                      {obsStatus.grafana_configured && (
                        <span
                          className={`rounded-full px-2 py-0.5 ${
                            obsStatus.grafana_reachable
                              ? 'bg-[#27a644]/15 text-[#7ce39c]'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          Grafana:{' '}
                          {obsStatus.grafana_reachable
                            ? `v${obsStatus.grafana_version || 'ok'} · ds=${obsStatus.grafana_datasource_uid}`
                            : obsStatus.grafana_error || 'not reachable'}
                        </span>
                      )}
                    </div>
                  )}

                  {obsStatus?.prometheus_reachable && (
                    <div className="space-y-2 border-t border-[#1e2129] pt-2.5">
                      <div className="flex items-center gap-2">
                        <input
                          value={previewQuery}
                          onChange={(e) => setPreviewQuery(e.target.value)}
                          placeholder="PromQL query, e.g. up"
                          className="flex-1 rounded-[7px] border border-[#262932] bg-[#12141a] px-2.5 py-1.5 font-mono text-[11px] text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={obsBusy}
                          onClick={() => void runPreviewSnapshot()}
                          className="linear-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px]"
                        >
                          <Play className="h-3 w-3" /> Preview Snapshot
                        </button>
                      </div>
                      {previewSnap && <MetricSnapshotCard snapshot={previewSnap} compact />}
                    </div>
                  )}

                  {obsError && <p className="text-[11px] text-rose-300">{obsError}</p>}
                  <p className="text-[10px] leading-relaxed text-[#7b818c]">
                    Persist across restarts with <code>PROMETHEUS_URL</code> (or{' '}
                    <code>FULCRUM_GRAPH_PROMETHEUS_URL</code>) and <code>GRAFANA_URL</code> /{' '}
                    <code>GRAFANA_API_KEY</code>. Lory automatically captures interactive metric snapshots via{' '}
                    <code>prometheus_query_range</code> — no screenshots needed.
                  </p>
                </div>
              )}
              {configTarget.id === 'grafana' && sandbox() && (
                <p>
                  Set PROMETHEUS_URL (or FULCRUM_GRAPH_PROMETHEUS_URL) and GRAFANA_URL on the workbench to
                  enable Lory metric snapshots and Explore links.
                </p>
              )}
              {configTarget.id !== 'supabase' && (
                <p>
                  For external providers, register their Streamable HTTP server using Add Custom MCP Server.
                  Fulcrum performs a handshake and lists available tools.
                </p>
              )}
              {sandbox() && <p>Live infrastructure is restricted to authorized operators.</p>}
              {testing === configTarget.id ? (
                <p role="status">Testing…</p>
              ) : (
                checks[configTarget.id] && (
                  <p
                    role="status"
                    className={checks[configTarget.id].ok ? 'text-emerald-300' : 'text-amber-300'}
                  >
                    {checks[configTarget.id].message}
                  </p>
                )
              )}
              <button onClick={() => setConfigTarget(null)} className="linear-btn-secondary p-2">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clickable MCP Tools + Runner */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="linear-panel space-y-3 p-5 lg:col-span-5">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-[#5e6ad2]" />
            <h3 className="text-sm font-medium text-[#f7f8f8]">
              Clickable MCP Tools ({mcpServers.reduce((acc, s) => acc + s.tools.length, 0)})
            </h3>
          </div>

          {mcpServers.map((srv) => (
            <div key={srv.id} className="linear-inset p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-medium text-[#f7f8f8]">{srv.name}</div>
                  <div className="text-[11px] text-[#62666d]">
                    <code>{srv.url}</code> · {srv.transport}
                  </div>
                </div>
                {srv.id !== 'fulcrum-local' && (
                  <button
                    onClick={() => onDisconnectMCP(srv.id)}
                    title="Disconnect"
                    className="rounded p-1 text-[#62666d] hover:bg-[#18191a] hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="mt-3 space-y-1.5">
                {srv.tools.map((t) => {
                  const isActive = activeServer?.id === srv.id && activeTool?.name === t.name;
                  return (
                    <div
                      key={t.full_name}
                      className={`flex items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-xs transition ${
                        isActive
                          ? 'border-[#5e6ad2]/60 bg-[#5e6ad2]/15'
                          : 'border-[#23252a] bg-[#0f1011] hover:border-[#34343a]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectTool(srv.id, t)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="font-mono font-medium text-[#828fff]">{t.name}</div>
                        <div className="truncate text-[11px] text-[#8a8f98]">{t.description}</div>
                      </button>
                      {srv.id !== 'fulcrum-local' && (
                        <label className="flex shrink-0 items-center gap-1 text-[10px] text-[#d0d6e0]">
                          <input
                            type="checkbox"
                            checked={t.enabled}
                            onChange={(e) => onToggleMCPTool(srv.id, t.name, e.target.checked)}
                            className="rounded border-[#34343a] bg-[#141516] accent-[#5e6ad2]"
                          />
                          Agent
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-5 lg:col-span-7">
          <div className="linear-panel p-5">
            {!activeTool ? (
              <p className="text-xs text-[#8a8f98]">Select any MCP tool on the left to test it.</p>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <code className="rounded-[6px] border border-[#23252a] bg-[#141516] px-2.5 py-1 text-sm font-medium text-[#828fff]">
                      {activeTool.full_name}
                    </code>
                    <p className="mt-1.5 text-xs text-[#8a8f98]">{activeTool.description}</p>
                  </div>
                  <button
                    disabled={runningTool}
                    onClick={handleRunTool}
                    className="linear-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {runningTool ? 'Running…' : 'Run MCP Tool'}
                  </button>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px] text-[#8a8f98]">
                    <span>Arguments (JSON)</span>
                    <button
                      type="button"
                      onClick={() => setArgsText(activeTool.sample_args || '{}')}
                      className="text-[#5e6ad2] hover:text-[#828fff]"
                    >
                      Reset sample args
                    </button>
                  </div>
                  <textarea
                    rows={4}
                    value={argsText}
                    onChange={(e) => setArgsText(e.target.value)}
                    className="w-full rounded-[8px] border border-[#23252a] bg-[#010102] p-3 font-mono text-xs text-[#f7f8f8] focus:border-[#5e69d1] focus:outline-none"
                  />
                </div>

                {callError && (
                  <div className="rounded-[8px] border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                    {callError}
                  </div>
                )}

                {callResult && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-[#8a8f98]">
                      <span>Output ({callResult.server_id})</span>
                      <span>{callResult.duration_ms} ms</span>
                    </div>
                    <pre className="max-h-64 overflow-auto rounded-[8px] border border-[#23252a] bg-[#010102] p-3 text-xs leading-relaxed text-[#27a644]">
                      {callResult.error || callResult.output}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="linear-panel p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-[#5e6ad2]" />
                <span className="text-xs font-medium text-[#f7f8f8]">
                  Connect Claude Code / Cursor / Gemini CLI
                </span>
              </div>
              <button
                onClick={() => copyText('mcp-json', claudeSnippet)}
                className="linear-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
              >
                {copiedId === 'mcp-json' ? (
                  <Check className="h-3 w-3 text-[#27a644]" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copiedId === 'mcp-json' ? 'Copied' : 'Copy JSON'}
              </button>
            </div>
            <pre className="mt-2.5 overflow-auto rounded-[8px] border border-[#23252a] bg-[#010102] p-3 text-[11px] text-[#d0d6e0]">
              {claudeSnippet}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
