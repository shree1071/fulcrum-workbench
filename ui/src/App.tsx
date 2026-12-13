import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Bot,
  Calendar,
  Cpu,
  CheckCircle2,
  ExternalLink,
  FileBarChart2,
  GitPullRequest,
  LayoutGrid,
  MessageSquare,
  ScrollText,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { api } from './api';
import { CatalogAndAudit } from './components/CatalogAndAudit';
import { ConnectorsAndMCP } from './components/ConnectorsAndMCP';
import { ChatPage, type ChatTurn } from './components/ChatPage';
import { EvalDashboard } from './components/EvalDashboard';
import { FaultSuitePage } from './components/FaultSuitePage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InvestigationTimeline } from './components/InvestigationTimeline';
import { LandingPage, type WorkbenchTargetPage } from './components/LandingPage';
import { DocsPage } from './components/DocsPage';
import { LiveReportsPage } from './components/LiveReportsPage';
import { LiveTelemetryAtlas } from './components/LiveTelemetryAtlas';
import { ModelsPage } from './components/ModelsPage';
import { OnboardingWizard } from './components/OnboardingWizard';
import { PoliciesPage } from './components/PoliciesPage';
import { RunbooksPage } from './components/RunbooksPage';
import { PullRequestPanel } from './components/PullRequestPanel';
import { PostmortemPanel } from './components/PostmortemPanel';
import { type MascotMood, FulcrumMascotIcon } from './components/FulcrumMascot';
import { TelemetryPage } from './components/TelemetryPage';
import { SlackActivityPanel } from './components/SlackActivityPanel';
import { SlackCardMirror } from './components/SlackCardMirror';
import type {
  CatalogEntryView,
  ComposioStatus,
  ConnectorView,
  DiagnosisReviewStatus,
  EvalCompareReport,
  IncidentRecord,
  MCPServerView,
  SystemState,
} from './types';

type Page =
  | 'landing'
  | WorkbenchTargetPage;

const TURNS_KEY = 'fulcrum.chat.turns.v1';

export function App() {
  const [page, setPage] = useState<Page>('landing');
  const [state, setState] = useState<SystemState | null>(null);
  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [invSearch, setInvSearch] = useState('');
  const [focusConnectorId, setFocusConnectorId] = useState<string | null>(null);
  const [slackSubTab, setSlackSubTab] = useState<'slack' | 'pr' | 'catalog'>('slack');

  const [catalog, setCatalog] = useState<CatalogEntryView[]>([]);
  const [connectors, setConnectors] = useState<ConnectorView[]>([]);
  const [composio, setComposio] = useState<ComposioStatus | null>(null);
  const [mcpServers, setMcpServers] = useState<MCPServerView[]>([]);
  const [evalReport, setEvalReport] = useState<EvalCompareReport | null>(null);
  const [showWizard, setShowWizard] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [busy, setBusy] = useState(false);
  const [evalRunning, setEvalRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Chat history lives here (not inside ChatPage) so switching to
  // Incidents/Connectors and back no longer unmounts and wipes the
  // conversation, and a reload restores it.
  const [turns, setTurns] = useState<ChatTurn[]>(() => {
    try {
      const raw = sessionStorage.getItem(TURNS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? (parsed as ChatTurn[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(TURNS_KEY, JSON.stringify(turns.slice(-25)));
    } catch {
      /* storage disabled — conversation stays in memory only */
    }
  }, [turns]);

  // Sequence guard: SSE events and explicit refreshes race each other, and an
  // older in-flight response landing last used to resurrect a stale
  // "investigating" snapshot over the completed one (chat stuck spinning).
  const refreshSeq = useRef(0);

  const refreshAll = useCallback(async () => {
    const seq = ++refreshSeq.current;
    try {
      const [st, incs, cat, conn, comp, ev] = await Promise.all([
        api.getState(),
        api.listIncidents(),
        api.listCatalog(),
        api.getConnectors(),
        api.getComposioStatus(),
        api.getEvalReport(),
      ]);
      if (seq !== refreshSeq.current) return;
      setState(st);
      setIncidents(incs.incidents ?? []);
      setCatalog(cat.entries ?? []);
      setConnectors(conn.connectors ?? []);
      setComposio(comp);
      setMcpServers(conn.mcp_servers ?? []);
      if (ev.report) setEvalReport(ev.report);
      setSelectedId((prev) => prev ?? incs.incidents?.[0]?.id ?? null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to connect to Fulcrum backend');
    }
  }, []);

  useEffect(() => {
    refreshAll();
    const es = new EventSource('/api/events');
    const onEvent = () => {
      refreshAll();
    };
    es.addEventListener('incident_started', onEvent);
    es.addEventListener('tool_step', onEvent);
    es.addEventListener('incident_completed', onEvent);
    es.addEventListener('incident_failed', onEvent);
    es.addEventListener('diagnosis_reviewed', onEvent);
    es.addEventListener('action_updated', onEvent);
    es.addEventListener('slack_updated', onEvent);
    es.addEventListener('pr_merged', onEvent);
    es.addEventListener('pr_closed', onEvent);
    es.addEventListener('mcp_updated', onEvent);
    return () => es.close();
  }, [refreshAll]);

  const activeIncident = incidents.find((i) => i.id === selectedId) ?? incidents[0] ?? null;

  // Poll fallback: don't rely solely on SSE — while anything is investigating
  // (incl. chat turns), re-sync every 1.5s so replies/tool calls always land.
  const anyInvestigating = incidents.some((i) => i.status === 'investigating');
  useEffect(() => {
    if (!anyInvestigating) return;
    const t = setInterval(() => {
      void refreshAll();
    }, 1500);
    return () => clearInterval(t);
  }, [anyInvestigating, refreshAll]);

  let sidebarMood: MascotMood = 'ready';
  if (activeIncident?.status === 'investigating') sidebarMood = 'investigating';
  else if (activeIncident?.status === 'failed') sidebarMood = 'alert';
  else if (activeIncident?.recalled) sidebarMood = 'recalled';

  const handleTrigger = async (body: {
    scenario_id?: string;
    alert_name?: string;
    namespace?: string;
    workload?: string;
    severity?: string;
    prompt?: string;
    inject_missing_logs?: boolean;
    simulate_429?: boolean;
  }): Promise<string | null> => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const created = await api.triggerIncident(body);
      setSelectedId(created.id);
      setPage('investigations');
      await refreshAll();
      return created.id;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to trigger incident');
      return null;
    } finally {
      setBusy(false);
    }
  };

  // Chat turns go to the tool-calling agent, not the scenario replay. The
  // agent calls real tools (logs, metrics, pods, KB, MCP) and returns the
  // answer plus its tool trace.
  const handleChatAgent = async (req: {
    message: string;
    namespace?: string;
    workload?: string;
    provider?: string;
    mode?: string;
  }): Promise<string | null> => {
    const turnId = `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setTurns((prev) => [...prev, { id: turnId, q: req.message, status: 'pending' }]);
    setBusy(true);
    setErrorMsg(null);
    try {
      const result = await api.chatAgent(req);
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                status: result.status === 'failed' ? 'failed' : 'completed',
                result,
                error: result.error,
              }
            : t,
        ),
      );
      return result.id;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Chat agent failed';
      setErrorMsg(message);
      setTurns((prev) => prev.map((t) => (t.id === turnId ? { ...t, status: 'failed', error: message } : t)));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const wrapAction = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await fn();
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRunEval = async () => {
    setEvalRunning(true);
    setErrorMsg(null);
    try {
      const rep = await api.runEvalCompare();
      setEvalReport(rep);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Evaluation failed');
    } finally {
      setEvalRunning(false);
    }
  };

  const navItems: { id: Page; label: string; icon: typeof LayoutGrid; badge?: number }[] = [
    { id: 'dashboard', label: 'New Chat', icon: LayoutGrid },
    { id: 'investigations', label: 'Incidents', icon: Bot, badge: incidents.length || undefined },
    { id: 'reports', label: 'Live Reports', icon: FileBarChart2 },
    { id: 'runbooks', label: 'Runbooks', icon: BookOpen },
    { id: 'policies', label: 'Actions & Policy', icon: ShieldCheck },
    { id: 'mcp', label: 'Connectors & MCP', icon: Server, badge: connectors.length || undefined },
    { id: 'faults', label: 'Fault Suite', icon: Calendar },
    { id: 'telemetry', label: 'Logs & Traces', icon: ScrollText },
    { id: 'slack_prs', label: 'Slack & KB PRs', icon: GitPullRequest },
    { id: 'models', label: 'Models', icon: Cpu },
    { id: 'eval', label: 'Monitor & Eval', icon: Sparkles },
    { id: 'docs', label: 'Docs', icon: BookOpen },
  ];

  const filteredIncidents = incidents.filter((inc) => {
    const q = invSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      inc.title.toLowerCase().includes(q) ||
      inc.alert_name.toLowerCase().includes(q) ||
      inc.workload.toLowerCase().includes(q) ||
      inc.namespace.toLowerCase().includes(q)
    );
  });

  const wizardOverlay = showWizard ? (
    <OnboardingWizard
      connectors={connectors}
      composio={composio}
      busy={busy}
      onConfigureComposio={(key) => wrapAction(() => api.configureComposio(key))}
      onConnectConnector={(body) => wrapAction(() => api.connectConnector(body))}
      onConnectComposio={async (body) => {
        const res = await api.connectComposio(body);
        await refreshAll();
        return res;
      }}
      onFinish={() => {
        setShowWizard(false);
        setPage('dashboard');
      }}
      onClose={() => setShowWizard(false)}
    />
  ) : null;

  if (page === 'landing') {
    return (
      <>
        {wizardOverlay}
        <LandingPage
          state={state}
          incidents={incidents}
          connectors={connectors}
          mcpServers={mcpServers}
          evalReport={evalReport}
          busy={busy}
          onQuickConnect={(body) => wrapAction(() => api.connectConnector(body))}
          onOpenWizard={() => setShowWizard(true)}
          onEnterWorkbench={(target = 'dashboard', connId?: string) => {
            if (connId) setFocusConnectorId(connId);
            setPage(target);
          }}
        />
      </>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#010102] text-[#f7f8f8]">
      {wizardOverlay}
      {/* Left Sidebar (Linear surface-1 + 1px hairline border) — collapsible */}
      <aside
        className={`sticky top-0 flex h-screen shrink-0 flex-col border-r border-[#23252a] bg-[#0f1011] py-5 transition-all ${
          sidebarCollapsed ? 'w-14 px-2' : 'w-60 px-3'
        }`}
      >
        <div className={`mb-6 flex items-center ${sidebarCollapsed ? 'flex-col gap-2' : 'justify-between gap-2'}`}>
          <button
            onClick={() => setPage('landing')}
            title="Back to Fulcrum Overview"
            className={`flex items-center gap-3 rounded-lg px-2 py-1.5 text-left transition hover:bg-[#141516] ${
              sidebarCollapsed ? 'px-0' : ''
            }`}
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#23252a] bg-[#010102]">
              <FulcrumMascotIcon mood={sidebarMood} size={20} />
            </div>
            {!sidebarCollapsed && (
              <div>
                <div className="text-sm font-semibold tracking-[-0.02em] text-[#f7f8f8]">Fulcrum</div>
                <div className="text-[10px] font-medium text-[#8a8f98]">SRE Control Plane</div>
              </div>
            )}
          </button>
          <button
            onClick={() => setSidebarCollapsed((v) => !v)}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Minimize sidebar'}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Minimize sidebar'}
            className={`shrink-0 rounded-[6px] border border-[#23252a] bg-[#010102] p-1.5 text-[#8a8f98] transition hover:border-[#34343a] hover:text-[#f7f8f8] ${
              sidebarCollapsed ? '' : 'mr-1'
            }`}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-3.5 w-3.5" /> : <PanelLeftClose className="h-3.5 w-3.5" />}
          </button>
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setPage(item.id)}
                title={sidebarCollapsed ? item.label : undefined}
                className={`flex w-full items-center rounded-[8px] text-left text-xs font-medium transition ${
                  sidebarCollapsed ? 'justify-center px-1 py-2' : 'justify-between px-3 py-2'
                } ${
                  active
                    ? 'border border-[#34343a] bg-[#18191a] text-[#f7f8f8]'
                    : 'border border-transparent text-[#8a8f98] hover:bg-[#141516] hover:text-[#d0d6e0]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#5e6ad2]' : 'text-[#62666d]'}`} />
                  {!sidebarCollapsed && item.label}
                </span>
                {!sidebarCollapsed && item.badge !== undefined && (
                  <span className="rounded-[4px] border border-[#23252a] bg-[#141516] px-1.5 py-0.5 font-mono text-[10px] text-[#d0d6e0]">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Aurora-inspired CHAT HISTORY sidebar section */}
        {!sidebarCollapsed && (
        <div className="mt-5 flex min-h-0 flex-1 flex-col overflow-hidden border-t border-[#23252a] pt-3">
          <div className="px-2 text-[10px] font-medium uppercase tracking-[0.06em] text-[#62666d]">
            Chat History
          </div>
          <div className="mt-1.5 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
            {incidents.length === 0 ? (
              <div className="px-2 py-2 text-[11px] text-[#62666d]">No recent RCA threads</div>
            ) : (
              incidents.slice(0, 8).map((inc) => {
                const isSel = page === 'investigations' && activeIncident?.id === inc.id;
                return (
                  <button
                    key={inc.id}
                    onClick={() => {
                      setSelectedId(inc.id);
                      setPage('investigations');
                    }}
                    className={`w-full truncate rounded-[6px] px-2.5 py-1.5 text-left text-[11px] transition ${
                      isSel
                        ? 'bg-[#18191a] text-[#f7f8f8]'
                        : 'text-[#8a8f98] hover:bg-[#141516] hover:text-[#d0d6e0]'
                    }`}
                  >
                    RCA: {inc.workload} · {inc.alert_name}
                  </button>
                );
              })
            )}
          </div>
        </div>
        )}

        {sidebarCollapsed && <div className="flex-1" />}

        <button
          onClick={() => setShowWizard(true)}
          title={sidebarCollapsed ? 'Guided Setup Wizard' : undefined}
          className={`mt-3 flex w-full items-center justify-between rounded-[8px] border border-[#27a644]/35 bg-[#27a644]/10 py-2 text-[11px] font-medium text-[#27a644] transition hover:bg-[#27a644]/20 ${
            sidebarCollapsed ? 'justify-center px-1' : 'px-3'
          }`}
        >
          <span>{sidebarCollapsed ? '✨' : '✨ Guided Setup Wizard'}</span>
          {!sidebarCollapsed && <span className="font-mono text-[10px]">6 steps</span>}
        </button>

        <button
          onClick={() => setPage('landing')}
          title={sidebarCollapsed ? 'Landing Overview' : undefined}
          className={`mt-2 flex w-full items-center justify-between rounded-[8px] border border-[#23252a] bg-[#010102] py-2 text-[11px] font-medium text-[#8a8f98] transition hover:border-[#34343a] hover:text-[#f7f8f8] ${
            sidebarCollapsed ? 'justify-center px-1' : 'px-3'
          }`}
        >
          <span>{sidebarCollapsed ? '←' : '← Landing Overview'}</span>
          {!sidebarCollapsed && <span className="font-mono text-[10px] text-[#5e6ad2]">home</span>}
        </button>

        <div
          className={`mt-2.5 rounded-[8px] border border-[#23252a] bg-[#141516] p-3 text-[11px] ${
            sidebarCollapsed ? 'hidden' : ''
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[#8a8f98]">Gemini Runtime</span>
            <span
              className={`h-2 w-2 rounded-full ${
                state?.gemini_configured ? 'bg-[#27a644]' : 'bg-[#5e6ad2]'
              }`}
            />
          </div>
          <div className="mt-1 font-mono text-[#f7f8f8]">
            {state?.gemini_configured ? state.gemini_model : 'offline_replay'}
          </div>
          <div className="mt-1 text-[10px] text-[#62666d]">
            KB entries: {state?.catalog_entries ?? 0} · Approve-gated
          </div>
        </div>
      </aside>

      {/* Main Content Area (Linear canvas #010102) */}
      <main className="min-w-0 flex-1 px-8 py-7">
        <div className="mx-auto max-w-[1280px] space-y-6">
          {errorMsg && (
            <div className="flex items-center justify-between gap-2 rounded-[12px] border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
              <button onClick={() => setErrorMsg(null)} className="text-rose-300 hover:underline">
                Dismiss
              </button>
            </div>
          )}

          {page === 'dashboard' && (
            <ChatPage
              turns={turns}
              busy={busy}
              model={state?.gemini_model ?? 'gemini-2.5-flash'}
              geminiConfigured={state?.gemini_configured ?? false}
              onSend={(message) =>
                handleChatAgent({
                  message,
                  namespace: 'boutique',
                  workload: 'checkoutservice',
                  mode: 'agent',
                })
              }
              onClear={() => setTurns([])}
            />
          )}

          {page === 'investigations' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
                    02 · Change-Aware ReAct
                  </div>
                  <h1 className="mt-1 text-[28px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#f7f8f8]">
                    Agents &amp; Incidents
                  </h1>
                  <p className="mt-1 text-sm text-[#8a8f98]">
                    Change-aware ReAct investigations, grounded telemetry evidence, and human-approved remediation.
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    onClick={() => refreshAll()}
                    className="linear-btn-secondary inline-flex items-center gap-2 px-3.5 py-2 text-xs"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-[#8a8f98]" />
                    Refresh
                  </button>
                  <button
                    onClick={() => setPage('faults')}
                    className="linear-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New Investigation
                  </button>
                </div>
              </div>

              {/* Active Incident Command Strip */}
              {activeIncident && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#23252a] bg-[#0c0d0f] px-5 py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#828fff]">
                        Active Investigation
                      </span>
                      <span className="font-mono text-xs text-[#8a8f98]">
                        {activeIncident.namespace}/{activeIncident.workload}
                      </span>
                      <span className="rounded-full border border-[#23252a] bg-[#141519] px-2 py-0.5 font-mono text-[11px] text-[#d0d6e0]">
                        {Math.round(activeIncident.confidence * 100)}% confidence
                      </span>
                    </div>
                    <div className="mt-1 truncate text-sm font-medium text-[#f7f8f8]">{activeIncident.title}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {activeIncident.actions.find((a) => a.status === 'pending') && (
                      <button
                        disabled={busy}
                        onClick={() => {
                          const pending = activeIncident.actions.find((a) => a.status === 'pending');
                          if (pending) void wrapAction(() => api.approveAction(pending.id));
                        }}
                        className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#27a644] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2ebf4f] disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve Fix
                      </button>
                    )}
                    {activeIncident.pull_request?.live_forge && activeIncident.pull_request?.url ? (
                      <a
                        href={activeIncident.pull_request.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#27a644]/40 bg-[#27a644]/15 px-3 py-1.5 text-xs font-medium text-[#7ce39c] hover:bg-[#27a644]/25"
                      >
                        <GitPullRequest className="h-3.5 w-3.5" />
                        Live GitHub PR #{activeIncident.pull_request.number}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <button
                        disabled={busy}
                        onClick={() => wrapAction(() => api.sendIncidentPR(activeIncident.id))}
                        className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#5e6ad2]/50 bg-[#5e6ad2]/15 px-3 py-1.5 text-xs font-medium text-[#c5cbff] hover:bg-[#5e6ad2]/25 disabled:opacity-50"
                      >
                        <GitPullRequest className="h-3.5 w-3.5" />
                        Send Live PR{state?.github_repo ? ` (${state.github_repo})` : ' to GitHub'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Live Docker Service Map, Error Ratio Heatmap, and Large Per-Service Charts */}
              <ErrorBoundary label="Live Telemetry Atlas">
                <LiveTelemetryAtlas
                  onInvestigate={(prompt) => {
                    void handleTrigger({
                      alert_name: 'LiveTelemetryAnomaly',
                      namespace: 'docker-ecommerce',
                      workload: 'checkout-api',
                      severity: 'critical',
                      prompt,
                    });
                  }}
                />
              </ErrorBoundary>

              {/* Search + Incidents Table */}
              <div className="space-y-3">
                <div className="relative w-72">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#62666d]" />
                  <input
                    value={invSearch}
                    onChange={(e) => setInvSearch(e.target.value)}
                    placeholder="Search investigations..."
                    className="w-full rounded-[8px] border border-[#23252a] bg-[#0f1011] py-2 pl-9 pr-3 text-xs text-[#f7f8f8] placeholder:text-[#62666d] focus:border-[#5e69d1] focus:outline-none"
                  />
                </div>

                <div className="linear-panel overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#23252a] text-[11px] font-medium text-[#8a8f98]">
                      <tr>
                        <th className="px-5 py-3">Incident</th>
                        <th className="px-5 py-3">Namespace / Workload</th>
                        <th className="px-5 py-3">Confidence</th>
                        <th className="px-5 py-3">Status</th>
                        <th className="px-5 py-3">Review</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#23252a]">
                      {filteredIncidents.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-5 py-10 text-center">
                            <div className="flex flex-col items-center gap-3">
                              <FulcrumMascotIcon mood="ready" size={32} />
                              <div className="text-xs text-[#8a8f98]">
                                No investigations yet. Click <strong className="text-[#f7f8f8]">New Investigation</strong>{' '}
                                to trigger a fault scenario.
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : (
                        filteredIncidents.map((inc) => {
                          const selected = activeIncident?.id === inc.id;
                          return (
                            <tr
                              key={inc.id}
                              onClick={() => setSelectedId(inc.id)}
                              className={`cursor-pointer transition ${
                                selected ? 'bg-[#18191a]' : 'hover:bg-[#141516]'
                              }`}
                            >
                              <td className="px-5 py-3.5">
                                <span className="font-medium text-[#828fff]">{inc.alert_name}</span>
                                <div className="mt-0.5 max-w-md truncate text-[11px] text-[#8a8f98]">{inc.title}</div>
                              </td>
                              <td className="px-5 py-3.5 font-mono text-[#d0d6e0]">
                                {inc.namespace}/{inc.workload}
                              </td>
                              <td className="px-5 py-3.5 font-mono text-[#f7f8f8]">
                                {Math.round(inc.confidence * 100)}%
                              </td>
                              <td className="px-5 py-3.5">
                                <span
                                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                                    inc.recalled
                                      ? 'bg-[#5e6ad2]/20 text-[#828fff]'
                                      : inc.status === 'completed'
                                        ? 'bg-[#27a644]/15 text-[#27a644]'
                                        : 'bg-[#18191a] text-[#d0d6e0]'
                                  }`}
                                >
                                  {inc.recalled ? 'Instant Recall' : inc.status === 'completed' ? 'Ready' : inc.status}
                                </span>
                              </td>
                              <td className="px-5 py-3.5 text-[#8a8f98]">{inc.diagnosis_review.status}</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {activeIncident && (
                <ErrorBoundary label="Investigation timeline">
                  <InvestigationTimeline
                    incident={activeIncident}
                    busy={busy}
                    onReviewDiagnosis={(status: DiagnosisReviewStatus, correctedCause?: string, notes?: string) =>
                      wrapAction(() =>
                        api.reviewDiagnosis(activeIncident.id, {
                          status,
                          corrected_cause: correctedCause,
                          notes,
                        }),
                      )
                    }
                    onDryRunAction={(actionId) => wrapAction(() => api.dryRunAction(actionId))}
                    onApproveAction={(actionId) => wrapAction(() => api.approveAction(actionId))}
                    onRejectAction={(actionId, reason) => wrapAction(() => api.rejectAction(actionId, reason))}
                    onSendGitHubPR={() => wrapAction(() => api.sendIncidentPR(activeIncident.id))}
                    onMergePR={(prNum) => wrapAction(() => api.mergePR(prNum))}
                    githubRepo={state?.github_repo}
                    onFollowUp={(message) =>
                      wrapAction(() => api.followUpIncident(activeIncident.id, message))
                    }
                  />
                </ErrorBoundary>
              )}

              {activeIncident && activeIncident.status === 'completed' && <PostmortemPanel incident={activeIncident} />}
            </div>
          )}

          {page === 'faults' && (
            <FaultSuitePage
              scenarios={state?.scenarios ?? []}
              onTriggerScenario={(req) => handleTrigger(req).then(() => undefined)}
              onDockerIncident={(inc) => {
                setSelectedId(inc.id);
                setPage('investigations');
                void refreshAll();
              }}
              onRefresh={refreshAll}
              busy={busy}
            />
          )}

          {page === 'telemetry' && (
            <TelemetryPage
              onInvestigate={(prompt) => {
                setPage('dashboard');
                void handleChatAgent({
                  message: prompt,
                  namespace: 'docker-ecommerce',
                  workload: 'checkout-api',
                  mode: 'agent',
                });
              }}
            />
          )}

          {page === 'models' && <ModelsPage state={state} />}

          {page === 'mcp' && (
            <ConnectorsAndMCP
              connectors={connectors}
              mcpServers={mcpServers}
              composio={composio}
              focusConnectorId={focusConnectorId}
              onClearFocus={() => setFocusConnectorId(null)}
              onOpenWizard={() => setShowWizard(true)}
              onConfigureComposio={(key) => wrapAction(() => api.configureComposio(key))}
              onConnectComposio={async (body) => {
                const res = await api.connectComposio(body);
                await refreshAll();
                return res;
              }}
              busy={busy}
              onRefresh={refreshAll}
              onConnectConnector={(body) => wrapAction(() => api.connectConnector(body))}
              onConnectMCP={(body) => wrapAction(() => api.connectMCP(body))}
              onDisconnectMCP={(id) => wrapAction(() => api.disconnectMCP(id))}
              onToggleMCPTool={(serverId, tool, enabled) =>
                wrapAction(() => api.toggleMCPTool(serverId, tool, enabled))
              }
              onCallMCPTool={(serverId, tool, args) => api.callMCPTool(serverId, tool, args)}
            />
          )}

          {page === 'policies' && <PoliciesPage state={state} onRefresh={refreshAll} />}

          {page === 'slack_prs' && (
            <div className="space-y-6">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
                  07 · Human Learning Loop
                </div>
                <h1 className="mt-1 text-[28px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#f7f8f8]">
                  Slack &amp; Knowledge Base PRs
                </h1>
                <p className="mt-1 text-sm text-[#8a8f98]">
                  Interactive Slack Block Kit cards, <code className="text-[#828fff]">@fulcrum</code> thread-to-PR notes,
                  and OKF PR merging for Instant Recall.
                </p>
              </div>

              <div className="flex items-center gap-6 border-b border-[#23252a] text-xs font-medium">
                <button
                  onClick={() => setSlackSubTab('slack')}
                  className={`flex items-center gap-1.5 border-b-2 pb-2.5 transition ${
                    slackSubTab === 'slack'
                      ? 'border-[#5e6ad2] text-[#f7f8f8]'
                      : 'border-transparent text-[#8a8f98] hover:text-[#d0d6e0]'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  Slack Card &amp; Thread
                </button>
                <button
                  onClick={() => setSlackSubTab('pr')}
                  className={`flex items-center gap-1.5 border-b-2 pb-2.5 transition ${
                    slackSubTab === 'pr'
                      ? 'border-[#5e6ad2] text-[#f7f8f8]'
                      : 'border-transparent text-[#8a8f98] hover:text-[#d0d6e0]'
                  }`}
                >
                  <GitPullRequest className="h-3.5 w-3.5" />
                  KB Pull Request
                </button>
                <button
                  onClick={() => setSlackSubTab('catalog')}
                  className={`border-b-2 pb-2.5 transition ${
                    slackSubTab === 'catalog'
                      ? 'border-[#5e6ad2] text-[#f7f8f8]'
                      : 'border-transparent text-[#8a8f98] hover:text-[#d0d6e0]'
                  }`}
                >
                  Indexed KB &amp; Audit ({catalog.length})
                </button>
              </div>

              {slackSubTab === 'catalog' ? (
                <CatalogAndAudit entries={catalog} auditLog={state?.audit_log ?? []} />
              ) : slackSubTab === 'slack' ? (
                <div className="space-y-4">
                  <SlackActivityPanel mode="slack" busy={busy} />
                  {activeIncident && (
                    <SlackCardMirror
                      incident={activeIncident}
                      busy={busy}
                      onSlackAction={(req) => wrapAction(() => api.slackInteract(req))}
                    />
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <SlackActivityPanel
                    mode="pr"
                    busy={busy}
                    hasActiveIncident={Boolean(activeIncident)}
                    onSendLatestPR={
                      activeIncident ? () => wrapAction(() => api.sendIncidentPR(activeIncident.id)) : undefined
                    }
                  />
                  {activeIncident && (
                    <PullRequestPanel
                      incident={activeIncident}
                      busy={busy}
                      onSendGitHubPR={() => wrapAction(() => api.sendIncidentPR(activeIncident.id))}
                      githubRepo={state?.github_repo}
                      onMergePR={(num) => wrapAction(() => api.mergePR(num))}
                      onClosePR={(num) => wrapAction(() => api.closePR(num))}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {page === 'eval' && (
            <EvalDashboard report={evalReport} onRunCompare={handleRunEval} running={evalRunning} />
          )}

          {page === 'reports' && (
            <LiveReportsPage state={state} incidents={incidents} evalReport={evalReport} onRefresh={refreshAll} />
          )}

          {page === 'runbooks' && (
            <RunbooksPage
              onTestWithAgent={(prompt) => {
                setPage('investigations');
                void wrapAction(() =>
                  api.triggerIncident({
                    alert_name: 'RunbookGuidedTriage',
                    namespace: 'boutique',
                    workload: 'paymentservice',
                    severity: 'critical',
                    prompt,
                  }),
                );
              }}
            />
          )}

          {page === 'docs' && <DocsPage onBackHome={() => setPage('landing')} />}
        </div>
      </main>
    </div>
  );
}

export default App;
