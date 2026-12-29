import { StorefrontMap } from './components/StorefrontMap'
import { storefrontMap } from './incidentMap'
import { isCartDemo, canSendDemoPR, demoCheck, isDemoCommand } from './storefrontDemo'
import {IncidentInbox} from './components/IncidentInbox'
import {IncidentGraph} from './components/IncidentGraph'
import {bindProject,serviceId} from './boutique'
import {followupGraph} from './graphState'
import {workspaceConnections,withSources} from './sources'
import {accounts,readRecord,saveRecord,sandbox} from './workspace'
import {AccountButton, hasClerkAccount} from './AccountGate'
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Bot,
  CheckCircle2,
  ExternalLink,
  GitPullRequest,
  Home,
  LayoutGrid,
  Network,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import {useWorkspaceRoute} from './useWorkspaceRoute'
import {SourceMap} from './components/SourceMap'
import {expired} from './graphState'
import { traceGraph,traceTelemetry,withIncident,withGuides,investigationContext,pathEvent,type Investigation } from './investigation';
import type { TelemetrySnapshot } from './types';
import { ServiceGraph,savedGraph } from './components/ServiceGraph'
import type { Graph } from './discover'
import { atlasEvidence } from './atlasEvidence';
import { api, API_BASE, normalizeIncident } from './api';
import { CatalogAndAudit } from './components/CatalogAndAudit';
import { ChecksPage } from './components/ChecksPage';
import { ConnectorsAndMCP } from './components/ConnectorsAndMCP';
import { ChatPage, type ChatTurn } from './components/ChatPage';
import { EvalDashboard } from './components/EvalDashboard';
import { FaultSuitePage } from './components/FaultSuitePage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InvestigationTimeline } from './components/InvestigationTimeline';
import { LandingPage, type WorkbenchTargetPage } from './components/LandingPage';
import { DocsPage } from './components/DocsPage';
import { LiveReportsPage } from './components/LiveReportsPage';
import { ReportsLibrary, ExerciseArchive } from './components/ReportsLibrary';
import { IncidentDelivery } from './components/IncidentDelivery';
import { LiveTelemetryAtlas } from './components/LiveTelemetryAtlas';
import { BoutiqueNotice, useBoutiqueNotice } from './components/BoutiqueNotice';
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
  ObservabilityStatus,
  RunbookEntry,
  SystemState,
  ToolEvent,
} from './types';

type Page =
  | 'landing'
  | WorkbenchTargetPage;

const TURNS_KEY = 'fulcrum.chat.turns.v1';

export function App({ initialPage = 'landing', connector = null }: { initialPage?: Page; connector?: string | null }) {
  const {page,setPage,selectedId,setSelectedId,focusConnectorId,setFocusConnectorId,slackSubTab,setSlackSubTab,incSubTab,setIncSubTab,graphView,setGraphView,service,setService}=useWorkspaceRoute(initialPage,connector)
  const [state, setState] = useState<SystemState | null>(null);
  const boutiqueNotice = useBoutiqueNotice(!sandbox() && (page === 'graph' || page === 'investigations'));
  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const recentCart = incidents.find(inc => isCartDemo(inc) && Date.now() - Date.parse(inc.started_at) < 300000)
  const [invSearch, setInvSearch] = useState('');

  const [catalog, setCatalog] = useState<CatalogEntryView[]>([]);
  const [runbookIncident,setRunbookIncident]=useState<IncidentRecord>();
  const [runbooks, setRunbooks] = useState<RunbookEntry[]>([]);
  const [obsStatus, setObsStatus] = useState<ObservabilityStatus | null>(null);
  const [connectors, setConnectors] = useState<ConnectorView[]>([]);
  const [composio, setComposio] = useState<ComposioStatus | null>(null);
  const [mcpServers, setMcpServers] = useState<MCPServerView[]>([]);
  const [evalReport, setEvalReport] = useState<EvalCompareReport | null>(null);
  const [showWizard, setShowWizard] = useState(false);
  const [sidebarMenu, setSidebarMenu] = useState<'profile' | 'settings' | null>(null);
  const sidebarMenuRef = useRef<HTMLDivElement>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.innerWidth <= 900);
  useEffect(() => {
    if (!sidebarMenu) return;
    const onDown = (e: MouseEvent) => {
      if (sidebarMenuRef.current && !sidebarMenuRef.current.contains(e.target as Node)) {
        setSidebarMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarMenu(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [sidebarMenu]);
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 900px)');
    const resize = () => setSidebarCollapsed(narrow.matches);
    narrow.addEventListener('change', resize);
    return () => narrow.removeEventListener('change', resize);
  }, []);

  const [busy, setBusy] = useState(false);
  const [evalRunning, setEvalRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Chat history lives here (not inside ChatPage) so switching to
  // Incidents/Connectors and back no longer unmounts and wipes the
  // conversation, and a reload restores it.
  const [researchId,setResearchId]=useState('')
  const [thread,setThread]=useState(()=>((readRecord('chat') as ChatTurn[]|undefined)?.at(-1)?.threadId??'main'))
  const [pendingResearch,setPendingResearch]=useState<{id:string;step?:ToolEvent;path?:Investigation}|null>(null)
  const [incidentFrame,setIncidentFrame]=useState<TelemetrySnapshot|null>(null)
  const capturedPaths=useRef(new Map<string,Investigation>())
  const latestMap=useRef<TelemetrySnapshot|null>(null)
  const captureMap=useCallback((value:TelemetrySnapshot|null)=>{latestMap.current=value},[])
  const [useRepo,setUseRepo]=useState('')
  useEffect(()=>{
    if(!((page==='investigations'&&incSubTab==='list'&&selectedId&&!capturedPaths.current.has(selectedId))||(page==='slack_prs'&&slackSubTab==='slack')))return
    let active=true
    let timer:number
    async function check(){
      try{const next=await api.getTelemetry();if(active)latestMap.current=expired(next,Date.now())?null:next}
      catch{if(active)latestMap.current=null}
      finally{if(active){setIncidentFrame(latestMap.current);timer=window.setTimeout(check,5000)}}
    }
    void check()
    return ()=>{active=false;clearTimeout(timer);latestMap.current=null;setIncidentFrame(null)}
  },[page,incSubTab,slackSubTab,selectedId])
  const repo=['investigations','slack_prs','graph'].includes(page)?savedGraph():undefined
  const bound=bindProject(repo,state?.github_repo)
  const imported=repo?.graph
  const workspaceSources={demo:sandbox(),repository:state?.github_repo,connectors,servers:mcpServers,obs:obsStatus}
  function openConnection(id:string){setFocusConnectorId(id);setPage('mcp')}
  function incidentPath(incident:IncidentRecord,snap:TelemetrySnapshot,project=bound){
    const id=incident.workload
    const current=traceTelemetry(snap,serviceId(id),sandbox(),project?.graph)
    if(!project && imported?.nodes.includes(id) && (useRepo===incident.id || !current)){
      return withSources(withIncident(withGuides(traceGraph(imported,{
        source:(imported.project||repo?.label||'Imported project')+' · configuration',checked:'',impact:{},health:{},evidence:{},
        warning:'Matched by service name. Verify the environment. This view has no runtime measurements.'
      },id),runbooks,id),incident),workspaceSources,{...repo,incident})
    }
    return withSources(withIncident(withGuides(current,runbooks,id),incident),workspaceSources,{...project,incident})
  }
  const researchIncident=incidents.find(inc=>inc.id===researchId)??null
  const [turns, setTurns] = useState<ChatTurn[]>(() => {
    if(accounts)return (readRecord('chat') as ChatTurn[])??[]
    try {
      const raw = localStorage.getItem(TURNS_KEY) ?? sessionStorage.getItem(TURNS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? (parsed as ChatTurn[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(()=>{
    const reload=()=>setTurns((readRecord('chat') as ChatTurn[])??[])
    window.addEventListener('workspace:chat',reload)
    return ()=>window.removeEventListener('workspace:chat',reload)
  },[])
  useEffect(() => {
    if(accounts){
      if(turns.some(t=>t.status==='pending') || (!turns.length && !readRecord('chat')))return
      saveRecord('chat',turns)
      return
    }
    try {
      const serialized = JSON.stringify(turns.slice(-25));
      localStorage.setItem(TURNS_KEY, serialized);
      sessionStorage.setItem(TURNS_KEY, serialized);
    } catch {
      /* storage disabled — conversation stays in memory only */
    }
  }, [turns]);

  const threadOf=(t:ChatTurn)=>t.incidentId??t.threadId??'main'
  const current=researchId||thread
  const conversation=turns.filter(t=>threadOf(t)===current)
  const history=new Map<string,ChatTurn>()
  for(const turn of turns){
    const key=threadOf(turn)
    const first=history.get(key)??turn
    history.delete(key)
    history.set(key,first)
  }
  function newChat(){
    setThread(crypto.randomUUID())
    setResearchId('')
    setPage('dashboard')
  }
  function openHistory(turn:ChatTurn){
    setResearchId(turn.incidentId??'')
    if(!turn.incidentId)setThread(threadOf(turn))
    setPage('dashboard')
  }
  const lastTurn=conversation[conversation.length-1]
  // Sequence guard: SSE events and explicit refreshes race each other, and an
  // older in-flight response landing last used to resurrect a stale
  // "investigating" snapshot over the completed one (chat stuck spinning).
  const refreshSeq = useRef(0);
  const [detected,setDetected]=useState<{id:string;fault:string;snap:TelemetrySnapshot}>()
  function openSlack(id:string){setSelectedId(id);setSlackSubTab('slack');setPage('slack_prs')}
  function viewIncident(id:string){setSelectedId(id);setIncSubTab('list');setPage('investigations')}

  const refreshAll = useCallback(async () => {
    const seq = ++refreshSeq.current;
    const results = await Promise.allSettled([
      api.getState(),
      api.listIncidents().then(({ incidents }) => {
        // Render the list as soon as it arrives. A null selection keeps All incidents open.
        if (seq === refreshSeq.current) setIncidents(incidents ?? []);
      }),
      api.listCatalog(),
      api.getConnectors(),
      api.getComposioStatus(),
      api.getEvalReport(),
      api.listRunbooks().catch(() => ({ runbooks: [] as RunbookEntry[] })),
      api.getObservabilityStatus().catch(() => null),
    ] as const);
    if (seq !== refreshSeq.current) return;

    const [st, , cat, conn, comp, ev, rbs, obs] = results;
    if (st.status === 'fulfilled') setState(st.value);
    if (cat.status === 'fulfilled') setCatalog(cat.value.entries ?? []);
    if (rbs.status === 'fulfilled') setRunbooks(rbs.value.runbooks ?? []);
    if (obs.status === 'fulfilled' && obs.value) setObsStatus(obs.value);
    if (conn.status === 'fulfilled') {
      setConnectors(conn.value.connectors ?? []);
      setMcpServers(conn.value.mcp_servers ?? []);
    }
    if (comp.status === 'fulfilled') setComposio(comp.value);
    if (ev.status === 'fulfilled' && ev.value.report) setEvalReport(ev.value.report);

    const failed = results.find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected') {
      setErrorMsg(failed.reason instanceof Error ? failed.reason.message : 'Some dashboard data could not be refreshed');
    }
  }, []);

  const rememberIncident = (incident: IncidentRecord) => {
    const latest = normalizeIncident(incident);
    setIncidents((current) => [latest, ...current.filter((item) => item.id !== latest.id)]);
    setSelectedId(latest.id);
  };

  useEffect(() => {
    refreshAll();
    if(sandbox())return
    const es = new EventSource(API_BASE + '/api/events');
    const onEvent = () => {
      refreshAll();
    };
    es.addEventListener('open', onEvent);
    es.addEventListener('incident_started', onEvent);
    es.addEventListener('incident_updated', onEvent);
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

  const activeIncident = incidents.find((i) => i.id === selectedId) ?? (page==='investigations' ? null : incidents[0] ?? null);
  const recordedMap = activeIncident && storefrontMap(activeIncident)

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
  }, snapshot?:ToolEvent): Promise<string | null> => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const created = await api.triggerIncident(body);
      rememberIncident(created);
      if(snapshot){
        setResearchId(created.id)
        setPendingResearch({id:created.id,step:snapshot,path:latestMap.current?incidentPath(created,latestMap.current):undefined})
        setPage('dashboard')
      }else setPage('investigations');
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
  const chatRequest = useRef<AbortController | null>(null);
  const handleChatAgent = async (req: {
    document?:string;
    incident_id?:string;
    graph?: Graph;
    message: string;
    namespace?: string;
    workload?: string;
    provider?: string;
    mode?: string;
  },snapshot?:ToolEvent,path?:Investigation): Promise<string | null> => {
    if (chatRequest.current) return null;
    const controller = new AbortController();
    chatRequest.current = controller;
    const turnId = `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const threadId=page!=='dashboard' ? turnId : thread
    if(!req.incident_id)setThread(threadId)
    const source=incidents.find(i=>i.id===req.incident_id)
    const investigation=source?{workload:source.workload,alert:source.alert_name,summary:source.root_causes.map(rc=>rc.summary).join(' · ')||source.title}:undefined
    setTurns((prev) => [...prev, { id: turnId, threadId, investigation, path, q: req.message, incidentId:req.incident_id||(page==='dashboard'?researchId||undefined:undefined),graph:req.graph,workload:req.workload,status: 'pending' }]);
    setBusy(true);
    setErrorMsg(null);
    try {
      const previous = turns.filter(t => threadOf(t) === (req.incident_id || threadId)
        && t.status === 'completed' && t.result && t.result.mode !== 'offline_replay')
        .slice(-6).map(t => ({question:t.q.slice(0,1500), answer:(t.draft || t.result?.report_md || t.result!.answer).slice(0,2800)}));
      const captured=path || (page==='dashboard' ? [...conversation].reverse().find(t=>t.path)?.path : undefined);
      const historyNote=captured&&!path?'Historical investigation evidence. Do not assume that these observations or dependencies are current.':'';
      const body=captured ? {...req,hasCapturedPath:true,document:[historyNote,investigationContext(captured),req.document].filter(Boolean).join('\n\n')} : req;
      const result = await api.chatAgent(body,isDemoCommand(source,req.message) ? [] : previous,controller.signal);
      if(captured && !snapshot && !result.steps.some(s=>s.evidence_id==='EV-000')){
        result.steps=[pathEvent(captured),...result.steps];
      }
      if(snapshot){
        result.steps=[snapshot,...result.steps.filter(s=>s.evidence_id!=='EV-000')]
        const data=JSON.parse(snapshot.output)
        const summary=Object.entries(data.evidence).map(([service,metrics])=>'- '+service+' '+String(metrics)).join('\n')
        result.report_md=(result.report_md||result.answer)+'\n\n## [EV-000] '+data.source+' at '+snapshot.timestamp+'\n\n'+summary
        result.answer+='\n\nService map and metric history captured when research started [EV-000].'
      }
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                path:withSources(t.path,workspaceSources,{steps:result.steps}),
                status: result.status === 'failed' ? 'failed' : 'completed',
                result,
                error: result.error,
              }
            : t,
        ),
      );
      return result.id;
    } catch (err) {
      if (controller.signal.aborted) {
        setTurns(prev=>prev.map(t=>t.id===turnId ? {...t,status:'stopped'} : t));
        return null;
      }
      const message = err instanceof Error ? err.message : 'Chat agent failed';
      setErrorMsg(message);
      setTurns((prev) => prev.map((t) => (t.id === turnId ? { ...t, status: 'failed', error: message } : t)));
      return null;
    } finally {
      chatRequest.current=null;
      setBusy(false);
    }
  };
  function research(inc:IncidentRecord,step?:ToolEvent){
    const existing=history.get(inc.id)
    if(existing&&turns.some(t=>t.incidentId===inc.id&&t.status==='completed')){openHistory(existing);return}
    setSelectedId(inc.id)
    setResearchId(inc.id)
    setPage('dashboard')
    if (isCartDemo(inc)) {
      setPendingResearch({id:inc.id})
      return
    }
    const saved=detected?.id===inc.id?detected:undefined
    const frame=saved?.snap??latestMap.current
    setPendingResearch({id:inc.id,step:step??(saved?atlasEvidence(saved.snap,inc.workload,sandbox()):undefined),path:capturedPaths.current.get(inc.id)??(frame?incidentPath(inc,frame):undefined)})
  }
  useEffect(()=>{
    if(!pendingResearch)return
    const inc=incidents.find(i=>i.id===pendingResearch.id)
    if(!inc||inc.status==='investigating'||busy)return
    setPendingResearch(null)
    void handleChatAgent({incident_id:inc.id,workload:inc.workload,mode:'agent',message:'Research '+inc.alert_name+' on '+inc.workload+'. Explain what is wrong, cite live evidence and capture Prometheus/Grafana metric graphs.'},pendingResearch.step,withIncident(pendingResearch.path,inc))
  },[incidents,pendingResearch,busy])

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

  const navItems: { id: Page; label: string; icon: typeof LayoutGrid; badge?: number; match?: Page[] }[] = [
    { id: 'dashboard', label: 'Lory', icon: LayoutGrid },
    { id: 'investigations', label: 'Incidents', icon: Bot, badge: incidents.length || undefined, match: ['investigations', 'faults', 'reports'] },
    { id: 'graph', label: 'Service Graph', icon: Network, match: ['graph', 'telemetry'] },
    { id: 'runbooks', label: 'Runbooks', icon: BookOpen },
    { id: 'slack_prs', label: 'Learning Loop', icon: Sparkles, match: ['slack_prs', 'eval'] },
    { id: 'mcp', label: 'Connectors', icon: Server, match: ['mcp', 'policies', 'models'] },
  ];

  const filteredIncidents = incidents.filter((inc) => {
    const q = invSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      inc.id.toLowerCase().includes(q) ||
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
        {accounts&&<div className="fixed bottom-4 left-4 z-50 rounded-xl bg-zinc-900"><AccountButton /></div>}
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
            if (target === 'slack_prs') setSlackSubTab('slack');
            if (connId) setFocusConnectorId(connId);
            setPage(target);
          }}
        />
      </>
    );
  }

  return (
    <div className={`flex bg-[#010102] text-[#f7f8f8] ${page === 'dashboard' ? 'h-dvh overflow-hidden' : 'min-h-screen'}`}>
      {wizardOverlay}
      {/* Left Sidebar (clean, calm, docked Profile & Settings footer) */}
      <aside
        className={`sticky top-0 flex h-dvh shrink-0 flex-col border-r border-[#23252a] bg-[#0f1011] py-3.5 transition-[width] ${
          sidebarCollapsed ? 'w-14 px-2' : 'w-60 px-3'
        }`}
      >
        <div className={`mb-4 flex shrink-0 items-center ${sidebarCollapsed ? 'flex-col gap-2' : 'justify-between gap-2'}`}>
          <button
            onClick={() => setPage('landing')}
            title="Fulcrum Home"
            className={`flex items-center rounded-lg py-1 text-left transition hover:bg-[#141516] ${
              sidebarCollapsed ? 'px-1.5' : 'px-2'
            }`}
          >
            {sidebarCollapsed ? (
              <span className="text-sm font-semibold tracking-[-0.02em] text-[#f7f8f8]">F</span>
            ) : (
              <span className="text-sm font-semibold tracking-[-0.02em] text-[#f7f8f8]">Fulcrum</span>
            )}
          </button>
          <button
            onClick={() => {
              setSidebarMenu(null);
              setSidebarCollapsed((v) => !v);
            }}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="shrink-0 rounded-[6px] p-1.5 text-[#8a8f98] transition hover:bg-[#18191a] hover:text-[#f7f8f8]"
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-3.5 w-3.5" /> : <PanelLeftClose className="h-3.5 w-3.5" />}
          </button>
        </div>

        <nav className="shrink-0 space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.match ? item.match.includes(page) : page === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  if (item.id === 'investigations') {setSelectedId(null);setIncSubTab('list')}
                  if(item.id==='runbooks')setRunbookIncident(undefined);
                  setPage(item.id);
                }}
                aria-label={item.id === 'dashboard' ? 'Lory' : undefined}
                title={item.id === 'dashboard' ? 'Open Lory chat' : sidebarCollapsed ? item.label : undefined}
                className={`flex w-full items-center rounded-[8px] text-left text-xs font-medium transition ${
                  sidebarCollapsed ? 'justify-center px-1 py-2' : 'justify-between px-2.5 py-2'
                } ${
                  active
                    ? 'border border-[#34343a] bg-[#18191a] text-[#f7f8f8]'
                    : 'border border-transparent text-[#8a8f98] hover:bg-[#141516] hover:text-[#d0d6e0]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {item.id === 'dashboard' ? (
                    <FulcrumMascotIcon size={18} mood={busy ? 'investigating' : sidebarMood === 'alert' ? 'alert' : 'ready'} trackMouse />
                  ) : (
                    <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#5e6ad2]' : 'text-[#62666d]'}`} />
                  )}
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

        {/* Chat History — sole scrollable region with quiet dark scrollbar */}
        {!sidebarCollapsed ? (
          <div className="mt-4 flex min-h-0 flex-1 flex-col overflow-hidden border-t border-[#23252a] pt-3">
            <div className="px-2 text-[10px] font-medium uppercase tracking-[0.06em] text-[#62666d]">
              Recent
            </div>
            <div className="sidebar-scroll mt-1.5 flex-1 space-y-0.5 overflow-y-auto pr-1">
              {[...history.entries()].reverse().map(([key, t]) => (
                <button
                  key={key}
                  title={t.q}
                  onClick={() => openHistory(t)}
                  className={`block w-full truncate rounded-lg px-2 py-1.5 text-left text-xs transition hover:bg-white/5 ${
                    current === key ? 'bg-white/10 text-[#f7f8f8]' : 'text-[#8a8f98]'
                  }`}
                >
                  {t.q}
                </button>
              ))}
              {incidents.length === 0 && !history.size ? (
                <div className="px-2 py-1.5 text-[11px] text-[#62666d]">No recent threads</div>
              ) : (
                incidents
                  .filter((i) => !history.has(i.id))
                  .slice(0, 8)
                  .map((inc) => {
                    const isSel = page === 'investigations' && activeIncident?.id === inc.id;
                    return (
                      <button
                        key={inc.id}
                        onClick={()=>viewIncident(inc.id)}
                        className={`w-full truncate rounded-[6px] px-2 py-1.5 text-left text-[11px] transition ${
                          isSel
                            ? 'bg-[#18191a] text-[#f7f8f8]'
                            : 'text-[#8a8f98] hover:bg-[#141516] hover:text-[#d0d6e0]'
                        }`}
                      >
                        {inc.workload} · {inc.alert_name}
                      </button>
                    );
                  })
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1" />
        )}

        {/* Docked bottom footer: Profile + Settings only */}
        <div
          ref={sidebarMenuRef}
          className={`relative mt-2 shrink-0 border-t border-[#23252a] pt-2.5 ${
            sidebarCollapsed ? 'flex flex-col items-center gap-1.5' : 'flex items-center justify-between gap-1.5'
          }`}
        >
          {sidebarMenu === 'settings' && (
            <div
              className={`absolute z-50 w-56 rounded-[10px] border border-[#2c2f36] bg-[#141516] p-1.5 text-xs shadow-2xl ${
                sidebarCollapsed ? 'bottom-0 left-12' : 'bottom-12 left-0'
              }`}
            >
              <div className="px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-[0.06em] text-[#62666d]">
                Settings
              </div>
              <button
                onClick={() => {

                  setPage('mcp');
                  setSidebarMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[#d0d6e0] transition hover:bg-[#1f2127]"
              >
                <Server className="h-3.5 w-3.5 text-[#8a8f98]" /> Connectors &amp; MCP
              </button>
              <button
                onClick={() => {

                  setPage('policies');
                  setSidebarMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[#d0d6e0] transition hover:bg-[#1f2127]"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#8a8f98]" /> Guardrails &amp; Policy
              </button>
              <button
                onClick={() => {
                  setShowWizard(true);
                  setSidebarMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[#d0d6e0] transition hover:bg-[#1f2127]"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#27a644]" /> Setup Wizard
              </button>
              <div className="my-1 border-t border-[#23252a]" />
              <div className="space-y-1 px-2.5 py-1 text-[10px] text-[#8a8f98]">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[#d0d6e0]">
                    {state?.gemini_configured ? state.gemini_model : 'offline_replay'}
                  </span>
                  <span className={`h-1.5 w-1.5 rounded-full ${state?.gemini_configured ? 'bg-[#27a644]' : 'bg-[#5e6ad2]'}`} />
                </div>
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <span className={`h-1.5 w-1.5 rounded-full ${obsStatus?.prometheus_reachable ? 'bg-[#27a644]' : 'bg-[#62666d]'}`} />
                    Prom
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className={`h-1.5 w-1.5 rounded-full ${obsStatus?.grafana_reachable ? 'bg-[#27a644]' : 'bg-[#62666d]'}`} />
                    Grafana
                  </span>
                  <span className="ml-auto text-[#62666d]">KB: {state?.catalog_entries ?? 0}</span>
                </div>
              </div>
            </div>
          )}

          {sidebarMenu === 'profile' && (
            <div
              className={`absolute z-50 w-52 rounded-[10px] border border-[#2c2f36] bg-[#141516] p-1.5 text-xs shadow-2xl ${
                sidebarCollapsed ? 'bottom-0 left-12' : 'bottom-12 left-0'
              }`}
            >
              <div className="px-2.5 py-1.5">
                <div className="font-medium text-[#f7f8f8]">On-Call SRE</div>
                <div className="text-[10px] text-[#62666d]">Local workspace</div>
              </div>
              <div className="my-1 border-t border-[#23252a]" />
              <button
                onClick={() => {
                  setPage('docs');
                  setSidebarMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[#d0d6e0] transition hover:bg-[#1f2127]"
              >
                <BookOpen className="h-3.5 w-3.5 text-[#8a8f98]" /> Documentation
              </button>
              <button
                onClick={() => {
                  setPage('landing');
                  setSidebarMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[#d0d6e0] transition hover:bg-[#1f2127]"
              >
                <Home className="h-3.5 w-3.5 text-[#8a8f98]" /> Landing Overview
              </button>
            </div>
          )}

          {accounts ? (
            <AccountButton small={sidebarCollapsed} />
          ) : (
            <button
              type="button"
              onClick={() => setSidebarMenu((m) => (m === 'profile' ? null : 'profile'))}
              title="Profile"
              aria-label="Profile"
              className={`flex items-center gap-2.5 rounded-[8px] transition hover:bg-[#18191a] ${
                sidebarCollapsed ? 'h-8 w-8 justify-center' : 'min-w-0 flex-1 px-2 py-1.5 text-left'
              } ${sidebarMenu === 'profile' ? 'bg-[#18191a]' : ''}`}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#34343a] bg-[#18191a] text-[#d0d6e0]">
                <User className="h-3.5 w-3.5" />
              </span>
              {!sidebarCollapsed && (
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-[#d0d6e0]">
                  On-Call SRE
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setSidebarMenu((m) => (m === 'settings' ? null : 'settings'))}
            title="Settings"
            aria-label="Settings"
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#8a8f98] transition hover:bg-[#18191a] hover:text-[#f7f8f8] ${
              sidebarMenu === 'settings' ? 'bg-[#18191a] text-[#f7f8f8]' : ''
            }`}
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {/* Main Content Area (Linear canvas #010102) */}
      <main className={page==='dashboard'?'min-w-0 flex-1':'min-w-0 flex-1 px-3 py-5 sm:px-8 sm:py-7'}>
        <div className={page==='dashboard'?'lory-workbench':'mx-auto max-w-[1280px] space-y-6'}>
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
            <ChatPage onStop={() => chatRequest.current?.abort()}
              key={current}
              history={[...history.values()].reverse()}
              onNew={newChat}
              onOpen={openHistory}
              researching={pendingResearch?.id===researchId}
              turns={conversation}
              incident={researchIncident}
              repo={state?.github_repo}
              onCreatePR={()=>void wrapAction(()=>api.sendIncidentPR(researchId))}
              onMergePR={num=>void wrapAction(()=>api.mergePR(num))}
              openThread={() => { setSelectedId(researchId);setSlackSubTab('slack'); setPage('slack_prs'); }}
              onSynced={refreshAll}
              onEdit={(id,body)=>setTurns(current=>current.map(t=>t.result?.id===id?{...t,draft:body}:t))}
              busy={busy}
              model={state?.gemini_model ?? 'gemini-2.5-flash'}
              geminiConfigured={state?.gemini_configured ?? false}
              onSend={(message, document) =>
                handleChatAgent({
                  message, document:document||(!researchIncident&&researchId?lastTurn?.draft||lastTurn?.result?.report_md||lastTurn?.result?.answer:undefined),
                  incident_id:researchIncident?.id,
                  graph:followupGraph(lastTurn?.graph,savedGraph()?.graph,lastTurn?.workload),
                  namespace:researchIncident?.namespace,
                  workload:researchIncident?.workload??lastTurn?.workload,
                  mode: 'agent',
                })
              }
              onClear={() => {if(confirm('Delete this chat and its saved reports?')){setTurns(prev=>prev.filter(t=>threadOf(t)!==current));newChat()}}}
            />
          )}

          {(page === 'investigations' || page === 'faults' || page === 'reports') && (
            <div className="space-y-5">
              <div className="flex items-center gap-6 border-b border-[#23252a] text-xs font-medium">
                {([
                  ['list', 'Incidents', 'investigations'],
                  ['checks', 'Monitors', 'investigations'],
                  ['faults', 'Fault Suite', 'faults'],
                  ['reports', 'Reports', 'reports'],
                ] as const).map(([key, label, target]) => {
                  const isActive = (page === 'investigations' && incSubTab === key) || (page === target && target !== 'investigations');
                  return (
                    <button
                      key={key}
                      onClick={() => { if(key==='list')setSelectedId(null); setIncSubTab(key); setPage(target); }}
                      className={`border-b-2 pb-2.5 transition ${isActive ? 'border-[#5e6ad2] text-[#f7f8f8]' : 'border-transparent text-[#8a8f98] hover:text-[#d0d6e0]'}`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              {page === 'investigations' && incSubTab === 'checks' ? (
                <ChecksPage
                  obsStatus={obsStatus}
                  onAskLory={(prompt, workload) => {
                    setResearchId('');
                    setPage('dashboard');
                    void handleChatAgent({
                      message: prompt,
                      namespace: 'boutique',
                      workload: workload || 'frontend',
                      mode: 'agent',
                    });
                  }}
                />
              ) : page === 'faults' || (page === 'investigations' && incSubTab === 'faults') ? (
                <FaultSuitePage
                  scenarios={state?.scenarios ?? []}
                  onTriggerScenario={(req) => handleTrigger(req).then(() => undefined)}
                  onDockerIncident={(inc) => {
                    rememberIncident(inc);
                    setIncSubTab('list');
                    setPage('investigations');
                    void refreshAll();
                  }}
                  onRefresh={refreshAll}
                  busy={busy}
                />
              ) : page === 'reports' || (page === 'investigations' && incSubTab === 'reports') ? (
                <>
                  <ExerciseArchive />
                  {hasClerkAccount() && <ReportsLibrary incidents={incidents} />}
                  <LiveReportsPage state={state} incidents={incidents} evalReport={evalReport} onRefresh={refreshAll} />
                </>
              ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
                    Operations
                  </div>
                  <h1 className="mt-1 text-[28px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#f7f8f8]">
                    Incidents
                  </h1>
                  <p className="mt-1 text-sm text-[#8a8f98]">
                    {selectedId?'Review the captured evidence and next steps.':'Select an incident to trace its impact and investigate with Lory.'}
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

              <BoutiqueNotice notice={boutiqueNotice} open={viewIncident} />
              {!selectedId && recentCart && (
                <div role="status" className="flex flex-wrap justify-between gap-3 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                  <span>Cart lookup · Port 8084 reported HTTP 500 at {new Date(recentCart.started_at).toLocaleTimeString()}</span>
                  <button className="font-semibold underline" onClick={()=>viewIncident(recentCart.id)}>View incident</button>
                </div>
              )}
              {!selectedId ? <IncidentInbox rows={filteredIncidents} query={invSearch} search={setInvSearch} open={viewIncident}/> : <>
              <button type="button" className="text-sm text-indigo-300 hover:underline" onClick={()=>setSelectedId(null)}>← All incidents</button>
              {!activeIncident && <p className="text-sm text-zinc-400">{state?'Incident unavailable in this workspace.':'Loading incident…'}</p>}
              {activeIncident && <>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#23252a] bg-[#0c0d0f] px-5 py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#828fff]">
                        {sandbox() ? 'Demo incident' : 'Incident'} · {activeIncident.severity}
                      </span>
                      <span className="font-mono text-xs text-[#8a8f98]">
                        {isCartDemo(activeIncident) ? activeIncident.workload : activeIncident.namespace + '/' + activeIncident.workload}
                      </span>
                      <span className="rounded-full border border-[#23252a] bg-[#141519] px-2 py-0.5 font-mono text-[11px] text-[#d0d6e0]">
                        {demoCheck(activeIncident) ?? (activeIncident.status === 'completed' ? Math.round(activeIncident.confidence * 100) + '% confidence' : activeIncident.id)}
                      </span>
                    </div>
                    <div className="mt-1 break-words text-sm font-medium text-[#f7f8f8]">{activeIncident.title}</div>
                    {activeIncident.root_causes[0]?.summary&&<p className="mt-2 max-w-3xl text-xs text-zinc-300">Suspected cause · {activeIncident.root_causes[0].summary}</p>}
                    <IncidentDelivery incident={activeIncident} open={() => {
                      setSelectedId(activeIncident.id);
                      setSlackSubTab('slack');
                      setPage('slack_prs');
                    }} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button className="linear-btn-primary px-4 py-2 text-xs" disabled={busy} onClick={()=>research(activeIncident)}>Research issue</button>
                    {!sandbox() && canSendDemoPR(activeIncident) && (
                      <button className="linear-btn-secondary px-3 py-2 text-xs" disabled={busy}
                        onClick={()=>void wrapAction(()=>api.sendIncidentPR(activeIncident.id))}>Send PR</button>
                    )}
                    <button className="linear-btn-secondary px-3 py-2 text-xs" onClick={()=>{setRunbookIncident(activeIncident);setPage('runbooks')}}>Open runbook</button>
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
                    {activeIncident.pull_request?.live_forge && activeIncident.pull_request?.url && (
                      <a
                        href={activeIncident.pull_request.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#27a644]/40 bg-[#27a644]/15 px-3 py-1.5 text-xs font-medium text-[#7ce39c] hover:bg-[#27a644]/25"
                      >
                        <GitPullRequest className="h-3.5 w-3.5" />
                        PR #{activeIncident.pull_request.number} · {activeIncident.pull_request.state}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>

              {recordedMap && <StorefrontMap map={recordedMap} />}
              <PostmortemPanel key={`pm-${activeIncident.id}`} incident={activeIncident} defaultOpen={!recordedMap} />

              {!isCartDemo(activeIncident) && <>
              {activeIncident && (()=>{
                const saved=history.get(activeIncident.id)?.path??capturedPaths.current.get(activeIncident.id)
                const trace=saved??(incidentFrame?incidentPath(activeIncident,incidentFrame):undefined)
                return <IncidentGraph key={activeIncident.id} inc={activeIncident} trace={trace} captured={!!saved}/>
              })()}
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#272932] bg-[#101115] px-4 py-3 text-sm text-zinc-400">
                <Network size={17} className="text-indigo-300"/>
                <span>{activeIncident?.workload||'Online Boutique'} · View dependencies and current health</span>
                {activeIncident&&!bound&&imported?.nodes.includes(activeIncident.workload)&&<label className="flex gap-2"><input type="checkbox" checked={useRepo===activeIncident.id} onChange={e=>setUseRepo(e.target.checked?activeIncident.id:'')}/>Use {repo?.label} for research</label>}
                <button className="linear-btn-secondary ml-auto px-3 py-2" onClick={()=>{
                  const project=!!activeIncident&&useRepo===activeIncident.id&&imported?.nodes.includes(activeIncident.workload)
                  setGraphView(project?'project':'')
                  setService(activeIncident?.workload??'')
                  setPage('graph')
                }}>Open service map →</button>
              </div>
              </>}

              <details className="rounded-xl border border-white/10 p-4">
                <summary className="cursor-pointer text-sm font-medium text-zinc-300">Investigation timeline and evidence review ({activeIncident.steps.length} steps)</summary>
                <div className="mt-4">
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
                      githubRepo={state?.github_repo}
                    />
                  </ErrorBoundary>
                </div>
              </details>
              </>}
              </>}
            </div>
              )}
            </div>
          )}

          {(page === 'graph' || page === 'telemetry') && (
            <div className="space-y-5">
              <div className="flex items-center gap-6 border-b border-[#23252a] text-xs font-medium">
                <button
                  onClick={() => { setPage('graph'); }}
                  className={`border-b-2 pb-2.5 transition ${(page === 'graph') ? 'border-[#5e6ad2] text-[#f7f8f8]' : 'border-transparent text-[#8a8f98] hover:text-[#d0d6e0]'}`}
                >
                  Topology Map
                </button>
                <button
                  onClick={() => { setPage('telemetry'); }}
                  className={`border-b-2 pb-2.5 transition ${(page === 'telemetry') ? 'border-[#5e6ad2] text-[#f7f8f8]' : 'border-transparent text-[#8a8f98] hover:text-[#d0d6e0]'}`}
                >
                  Logs &amp; Metrics
                </button>
              </div>
              {page === 'telemetry' ? (
                <TelemetryPage
                  onInvestigate={(prompt) => {
                    setResearchId('')
                    setPage('dashboard');
                    void handleChatAgent({
                      message: prompt,
                      namespace: 'boutique',
                      workload: 'frontend',
                      mode: 'agent',
                    });
                  }}
                />
              ) : (
                <ErrorBoundary label="Service Graph">
                  <ServiceGraph onLogs={()=>setPage('telemetry')} view={graphView} changeView={v=>{setGraphView(v);setService('')}} requested={service}
                    onService={setService} atlas={(inputs,project)=>(
                <LiveTelemetryAtlas
                  notice={boutiqueNotice} openIncident={viewIncident}
                  inputs={inputs?(snap)=><div className="sg sg-inputs">
                    <section><strong>Structure</strong>{snap.services?.length} services · {snap.edges?.length} service calls<p>{state?.github_repo}</p></section>
                    <section><strong>{sandbox()?'Sample telemetry':'Workbench telemetry'}</strong>Request rate · p95 latency · errors<p>Last check {new Date(snap.checked_at).toLocaleTimeString()} · expires after 30s</p></section>
                    <section><strong>Workspace connections</strong>{workspaceConnections(workspaceSources).map((c,i)=><div key={i}>{c.name} · {c.status}</div>)}
                    <button onClick={()=>openConnection('')}>Open connectors</button></section>
                  </div>:undefined}
                  project={project?.graph}
                  notification={(snap)=>{
                    const match=detected?.fault===snap.fault_mode?incidents.find(i=>i.id===detected?.id):undefined
                    if(!match)return null
                    return <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/5 px-4 py-3 text-sm">
                      <div><strong>{match.title}</strong><IncidentDelivery incident={match} open={()=>openSlack(match.id)}/></div>
                      <button className="linear-btn-primary px-3 py-2" onClick={()=>viewIncident(match.id)}>View incident →</button>
                    </div>
                  }}
                  onSnapshot={captureMap}
                  service={service} onService={setService}
                  inspector={(snap,name)=>{
                    const trace=traceTelemetry(snap,name,sandbox(),project?.graph)
                    if(!trace)return null
                    const declaredOnly=trace.callers.filter(id=>!snap.services?.some(s=>s.name===id))
                    const related=activeIncident&&serviceId(activeIncident.workload)===name&&snap.fault_mode===detected?.fault&&detected?.id===activeIncident.id?activeIncident:undefined
                    const path=withGuides(withSources(trace,workspaceSources,{...project,incident:related,workbench:true}),runbooks,name)!
                    return <div className="ip">
                      <div className="ip-top">
                        <strong>{name}</strong><span>{path.nodes.map(n=>n.name).join(' → ')}</span>
                        {!!declaredOnly.length&&<span className="text-amber-300">Additional callers from GitHub · {declaredOnly.join(', ')} (no metrics)</span>}
                        <button className="linear-btn-primary ml-auto px-3 py-1" onClick={()=>{
                          if(related){research(related);return}
                          setResearchId('');setPage('dashboard')
                          void handleChatAgent({workload:name,message:'Investigate '+name+' using the selected service map and captured metrics.',mode:'agent'},atlasEvidence(snap,name,sandbox()),path)
                        }}>Investigate with Lory</button>
                      </div>
                      <SourceMap trace={path} node={name} onConnect={openConnection}/>
                    </div>
                  }}
                  onResearchDetected={(fault) => {
                    const match = detected;
                    if (!match || match.fault !== fault) return false;
                    const incident = incidents.find(i => i.id === match.id);
                    if (!incident)return false; research(incident);return true;
                  }}
                  onDetected={(incident, fault,snap) => {
                    const id=incident.id
                    const path=incidentPath(incident,snap,project)
                    if(path){
                      const cache=capturedPaths.current
                      cache.set(id,path)
                      if(cache.size>30)cache.delete(cache.keys().next().value!)
                    }
                    setDetected({id,fault,snap})
                    setService(serviceId(incident.workload))
                    setInvSearch('');
                    setSelectedId(id);
                    void refreshAll();
                  }}
                  onInvestigate={(prompt,target,snapshot) => {
                    void handleTrigger({
                      alert_name: 'LiveTelemetryAnomaly',
                      namespace: 'boutique',
                      workload: target,
                      severity: 'critical',
                      prompt,
                    },atlasEvidence(snapshot,target,sandbox()));
                  }}
                />
                    )} workspace={workspaceSources} onConnect={openConnection} onInvestigate={(graph, workload, path) => {
                    setResearchId('')
                    setPage('dashboard')
                    void handleChatAgent({
                      graph, workload, mode:'agent',
                      message: (graph.simulation ? 'Simulation with ' + graph.simulation + ' down. ' : '') + 'Investigate ' + workload + ' using the imported service graph. Trace dependencies, likely faults and affected callers.',
                    },undefined,withGuides(path,runbooks,workload))
                  }} />
                </ErrorBoundary>
              )}
            </div>
          )}

          {(page === 'mcp' || page === 'policies' || page === 'models') && (
            <div className="space-y-5">
              <div className="flex items-center gap-6 border-b border-[#23252a] text-xs font-medium">
                <button
                  onClick={() => { setPage('mcp'); }}
                  className={`border-b-2 pb-2.5 transition ${(page === 'mcp') ? 'border-[#5e6ad2] text-[#f7f8f8]' : 'border-transparent text-[#8a8f98] hover:text-[#d0d6e0]'}`}
                >
                  Connectors &amp; MCP
                </button>
                <button
                  onClick={() => { setPage('policies'); }}
                  className={`border-b-2 pb-2.5 transition ${(page === 'policies' || page === 'models') ? 'border-[#5e6ad2] text-[#f7f8f8]' : 'border-transparent text-[#8a8f98] hover:text-[#d0d6e0]'}`}
                >
                  Guardrails &amp; Policy
                </button>
              </div>
              {page === 'policies' || page === 'models' ? (
                <PoliciesPage state={state} onRefresh={refreshAll} />
              ) : (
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
              onConnectMCP={async body=>{
                setBusy(true)
                try{await api.connectMCP(body);await refreshAll()}
                catch(e){setErrorMsg(e instanceof Error?e.message:'MCP handshake failed');throw e}
                finally{setBusy(false)}
              }}
              onDisconnectMCP={(id) => wrapAction(() => api.disconnectMCP(id))}
              onToggleMCPTool={(serverId, tool, enabled) =>
                wrapAction(() => api.toggleMCPTool(serverId, tool, enabled))
              }
              onCallMCPTool={(serverId, tool, args) => api.callMCPTool(serverId, tool, args)}
            />
              )}
            </div>
          )}

          {(page === 'slack_prs' || page === 'eval') && (
            <div className="space-y-6">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
                  Self-Improving Loop
                </div>
                <h1 className="mt-1 text-[28px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#f7f8f8]">
                  Learning Loop &amp; KB
                </h1>
                <p className="mt-1 text-sm text-[#8a8f98]">
                  Every verified incident, Grafana check, and merged OKF PR feeds future Instant Recall.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-6 border-b border-[#23252a] text-xs font-medium">
                <button
                  onClick={() => { setSlackSubTab('catalog'); setPage('slack_prs'); }}
                  className={`border-b-2 pb-2.5 transition ${
                    page !== 'eval' && slackSubTab === 'catalog'
                      ? 'border-[#5e6ad2] text-[#f7f8f8]'
                      : 'border-transparent text-[#8a8f98] hover:text-[#d0d6e0]'
                  }`}
                >
                  Loop &amp; KB ({catalog.length})
                </button>
                <button
                  onClick={() => { setSlackSubTab('pr'); setPage('slack_prs'); }}
                  className={`flex items-center gap-1.5 border-b-2 pb-2.5 transition ${
                    page !== 'eval' && slackSubTab === 'pr'
                      ? 'border-[#5e6ad2] text-[#f7f8f8]'
                      : 'border-transparent text-[#8a8f98] hover:text-[#d0d6e0]'
                  }`}
                >
                  <GitPullRequest className="h-3.5 w-3.5" />
                  KB Pull Requests
                </button>
                <button
                  onClick={() => { setSlackSubTab('slack'); setPage('slack_prs'); }}
                  className={`flex items-center gap-1.5 border-b-2 pb-2.5 transition ${
                    page !== 'eval' && slackSubTab === 'slack'
                      ? 'border-[#5e6ad2] text-[#f7f8f8]'
                      : 'border-transparent text-[#8a8f98] hover:text-[#d0d6e0]'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  Slack Thread
                </button>
                <button
                  onClick={() => { setSlackSubTab('eval'); setPage('eval'); }}
                  className={`flex items-center gap-1.5 border-b-2 pb-2.5 transition ${
                    page === 'eval' || slackSubTab === 'eval'
                      ? 'border-[#5e6ad2] text-[#f7f8f8]'
                      : 'border-transparent text-[#8a8f98] hover:text-[#d0d6e0]'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Eval Benchmarks
                </button>
              </div>

              {page === 'eval' || slackSubTab === 'eval' ? (
                <EvalDashboard report={evalReport} onRunCompare={handleRunEval} running={evalRunning} />
              ) : slackSubTab === 'catalog' ? (
                <CatalogAndAudit
                  entries={catalog}
                  auditLog={state?.audit_log ?? []}
                  incidents={incidents}
                  runbooks={runbooks}
                  obsStatus={obsStatus}
                  onAskLory={(prompt, workload) => {
                    setResearchId('');
                    setPage('dashboard');
                    void handleChatAgent({
                      message: prompt,
                      namespace: 'boutique',
                      workload: workload || 'frontend',
                      mode: 'agent',
                    });
                  }}
                  onNavigate={(tab) => setPage(tab)}
                />
              ) : slackSubTab === 'slack' ? (
                <div className="space-y-4">
                  {activeIncident && (
                    <select className="rounded-lg bg-[#171921] px-3 py-2 text-sm text-white" aria-label="Incident thread"
                      value={activeIncident.id} onChange={e => setSelectedId(e.target.value)}>
                      {incidents.map(inc => <option key={inc.id} value={inc.id}>{inc.title} / {inc.id}</option>)}
                    </select>
                  )}
                  {activeIncident&&<div className="flex flex-wrap gap-2 text-xs">
                    <button className="linear-btn-primary px-3 py-2" onClick={()=>research(activeIncident)} disabled={busy}>Research in Lory</button>
                    <button className="linear-btn-secondary px-3 py-2" onClick={()=>viewIncident(activeIncident.id)}>View incident graph</button>
                    {sandbox()&&!activeIncident.pull_request&&<button disabled={busy} className="linear-btn-secondary px-3 py-2" onClick={()=>void wrapAction(()=>api.sendIncidentPR(activeIncident.id))}>Preview fix PR</button>}
                  </div>}
                  {activeIncident && (
                    <SlackCardMirror
                      key={activeIncident.id}
                      onSynced={refreshAll}
                      incident={activeIncident}
                      busy={busy}
                      onSlackAction={(req) => wrapAction(() => api.slackInteract(req))}
                    />
                  )}
                  {!sandbox()&&<SlackActivityPanel mode="slack" busy={busy} />}
                </div>
              ) : (
                <div className="space-y-4">
                  <SlackActivityPanel
                    mode="pr"
                    busy={busy}
                    hasActiveIncident={Boolean(activeIncident)}
                  />
                  {activeIncident && (
                    <PullRequestPanel
                      incident={activeIncident}
                      busy={busy}
                      githubRepo={state?.github_repo}
                      onMergePR={(num) => wrapAction(() => api.mergePR(num))}
                      onClosePR={(num) => wrapAction(() => api.closePR(num))}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {page === 'runbooks' && (
            <RunbooksPage
              incidents={incidents}
              initialIncident={runbookIncident}
              agentBusy={busy}
              onChanged={setRunbooks}
              onTestWithAgent={(prompt, service, reference) => {
                setResearchId('');
                setPage('dashboard');
                void handleChatAgent({
                  message: prompt, document:reference,
                  namespace: runbookIncident?.namespace ?? 'boutique',
                  workload: service && service !== 'global' ? service : undefined,
                  mode: 'ask',
                });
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
