import { canSendDemoPR } from '../storefrontDemo'
import {QuerySkills,SkillPicker} from './QuerySkills'
import {sandbox} from '../workspace'
import { useLayoutEffect, useEffect, useRef, useState } from 'react';
import { ArrowDown, Square, History, Plus, BarChart3, ChevronDown, ChevronRight, CircleAlert, ExternalLink, GitBranch, GitPullRequest, Loader2, ArrowUp, Trash2 } from 'lucide-react';
import { LoryStarters, LoryWelcome } from './LoryWelcome';
import { ChatThread } from './ThreadComposer';
import type { ChatAgentResult, ObservabilityStatus, ToolEvent, IncidentRecord } from '../types';
import { api } from '../api';
import { FulcrumMascotIcon } from './FulcrumMascot';
import { EvidenceAnswer, ResearchWorkspace } from './EvidenceAnswer';
import { MetricSnapshotCard, parseMetricSnapshot } from './MetricSnapshotCard';
import { TraceInspectorModal, toolEventsToTraceItems } from './TraceInspectorModal';

import { InvestigationPath } from './InvestigationPath';
import type { Investigation } from '../investigation';

export type ChatTurn = {
  path?: Investigation;
  investigation?:{workload:string;alert:string;summary:string}
  threadId?:string;
  draft?:string;
  id: string;
  q: string;
  incidentId?: string;
  graph?: import('../discover').Graph;
  workload?: string;
  status: 'stopped' | 'pending' | 'completed' | 'failed';
  result?: ChatAgentResult;
  error?: string;
};

interface Props {
  onStop: () => void;
  history:ChatTurn[];
  onOpen:(turn:ChatTurn)=>void;
  onNew:()=>void;
  onEdit: (id:string,body:string)=>void;
  incident: IncidentRecord | null;
  researching:boolean;
  onCreatePR:()=>void;
  onMergePR:(num:number)=>void;
  repo?:string;
  openThread: () => void;
  onSynced: () => Promise<void>;
  turns: ChatTurn[];
  busy: boolean;
  model: string;
  geminiConfigured: boolean;
  onSend: (message: string, document?: string) => Promise<unknown>;
  onClear: () => void;
}

export function ChatPage({ onStop, history,onOpen,onNew,onEdit,researching,onCreatePR,onMergePR,repo,incident, openThread, onSynced, turns, busy, model, geminiConfigured, onSend, onClear }: Props) {
  const historyDialog=useRef<HTMLDialogElement>(null)
  const [filter,setFilter]=useState('')
  const [documentText,setDocumentText]=useState('');
  const [input, setInput] = useState('');
  const [obs, setObs] = useState<ObservabilityStatus | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const atBottomRef = useRef(true);

  useEffect(() => {
    if (sandbox()) return;
    let active = true;
    api
      .getObservabilityStatus()
      .then((st) => {
        if (active) setObs(st);
      })
      .catch(() => {
        /* keep header quiet if backend unavailable */
      });
    return () => {
      active = false;
    };
  }, []);

  const [showLatest,setShowLatest] = useState(false);
  const last = turns.at(-1);
  const jump = () => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    atBottomRef.current = true;
    setShowLatest(false);
  };
  useLayoutEffect(jump, [last?.id, researching]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const follow = () => {
      if (atBottomRef.current) el.scrollTop = el.scrollHeight;
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [last?.id, last?.status, researching]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [input]);

  const submit = async () => {
    const clean = input.trim();
    if (!clean || busy) return;
    jump();
    setInput('');
    await onSend(clean, documentText||undefined);
  };

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    setShowLatest(!atBottomRef.current);
  };

  const composer = (
      <div className="shrink-0 pt-2">
        <div className="mx-auto max-w-3xl">
          <div className="lory-input flex items-end gap-2 rounded-[18px] border border-[#444446] bg-[#303032] p-2 pl-4 transition focus-within:border-[#79797f]">
            <textarea
              ref={inputRef}
              disabled={researching}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submit();
                }
              }}
              aria-label="Message Lory" placeholder={documentText?"Ask about the open report...":"Ask Lory about your infrastructure..."}
              className="max-h-[30dvh] min-w-0 flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-5 text-[#f7f8f8] placeholder:text-[#aaaab0] focus:outline-none"
            />
              <button
                type="button"
                onClick={() => last?.status === 'pending' ? onStop() : void submit()}
                disabled={last?.status !== 'pending' && (busy || !input.trim())}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#eeeeef] text-[#191919] disabled:opacity-40"
                title={last?.status==='pending' ? 'Stop reply' : 'Send (Enter)'} aria-label={last?.status==='pending' ? 'Stop reply' : 'Send'}
              >
                {last?.status==='pending' ? <Square size={14} fill="currentColor"/> : busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
              </button>
          </div>
        </div>
      </div>);
  return (
    <ResearchWorkspace onDocument={setDocumentText} onAsk={()=>inputRef.current?.focus()} onEdit={onEdit} empty={!turns.length}><div className="lory-conversation flex flex-col">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-[#23252a] pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-[#23252a] bg-[#0f1011]">
            <FulcrumMascotIcon size={23} mood={busy?'investigating':'ready'} trackMouse />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-[-0.01em] text-[#f7f8f8]">Lory</div>
            <div className="text-[11px] text-[#9b9ba3]">
              {sandbox()?'Gemini · sample data':geminiConfigured ? `Live · ${model}` : 'Live Prometheus snapshots ready · set GEMINI_API_KEY for full AI reasoning'}
            </div>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1.5 text-xs text-zinc-300">
        <SkillPicker pick={message=>{setInput(message);inputRef.current?.focus()}}/>
        {obs && !sandbox() && (
          <div className="mr-1 hidden items-center gap-1.5 sm:flex">
            {obs.prometheus_url && (
              <a
                href={obs.prometheus_url}
                target="_blank"
                rel="noreferrer"
                title="Open Prometheus"
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] transition hover:brightness-125 ${
                  obs.prometheus_reachable
                    ? 'border-[#27a644]/35 bg-[#27a644]/10 text-[#7ce39c]'
                    : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${obs.prometheus_reachable ? 'bg-[#27a644]' : 'bg-amber-400'}`} />
                Prom
              </a>
            )}
            {obs.grafana_url && (
              <a
                href={obs.default_dashboard_url || obs.grafana_url}
                target="_blank"
                rel="noreferrer"
                title="Open Grafana Dashboard"
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] transition hover:brightness-125 ${
                  obs.grafana_reachable
                    ? 'border-[#27a644]/35 bg-[#27a644]/10 text-[#7ce39c]'
                    : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${obs.grafana_reachable ? 'bg-[#27a644]' : 'bg-amber-400'}`} />
                Grafana
              </a>
            )}
          </div>
        )}
        <button aria-label="History" className="inline-flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-white/10" onClick={()=>historyDialog.current?.showModal()}><History size={16}/>History</button>
        <button aria-label="New chat" className="inline-flex items-center gap-2 rounded-lg bg-white/10 px-3 py-2 hover:bg-white/20" disabled={busy} onClick={onNew}><Plus size={16}/>New chat</button>
        <dialog ref={historyDialog} className="m-auto max-h-[75dvh] w-[min(460px,92vw)] rounded-2xl border border-zinc-700 bg-zinc-900 p-5 text-zinc-200 backdrop:bg-black/60">
          <div className="mb-4 flex justify-between text-sm"><strong>Chats and investigations</strong><button onClick={()=>historyDialog.current?.close()}>Close</button></div>
          <input type="search" aria-label="Search history" className="mb-3 w-full rounded-lg bg-zinc-800 p-3" placeholder="Search conversations" value={filter} onChange={e=>setFilter(e.target.value)}/>
          {!history.length&&<p>No conversations yet.</p>}
          {history.filter(t=>t.q.toLowerCase().includes(filter.toLowerCase())).map(t=><button key={t.id} onClick={()=>{historyDialog.current?.close();onOpen(t)}} className="block w-full rounded-lg p-3 text-left hover:bg-white/10"><span className="block truncate text-sm">{t.q}</span><span className="text-zinc-400">{t.incidentId?'Investigation':t.graph?'Service graph':'Chat'} {t.result?.started_at&&' · '+new Date(t.result.started_at).toLocaleDateString()}</span></button>)}
        </dialog>
        {turns.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#23252a] bg-[#0f1011] px-2.5 py-1.5 text-[11px] text-[#8a8f98] transition hover:border-[#34343a] hover:text-[#f7f8f8]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span className="sr-only">Clear chat</span>
          </button>
        )}
        </div>
      </div>

      {!incident&&turns[0]?.investigation&&<details className="mt-2 text-xs text-zinc-300">
        <summary className="cursor-pointer">Saved investigation · {turns[0].investigation.workload} · {turns[0].investigation.alert}</summary>
        <p className="max-h-24 overflow-auto py-2">{turns[0].investigation.summary}</p>
      </details>}
      {incident&&<div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-indigo-200">
        <span className="mr-auto truncate" title={incident.id}>{incident.workload} &middot; {incident.alert_name} &middot; {incident.status}</span>
        {!sandbox() && canSendDemoPR(incident) && (
          <button type="button" disabled={busy} className="linear-btn-secondary px-3 py-1" onClick={onCreatePR}>Send PR</button>
        )}
        {incident.pull_request?.live_forge && incident.pull_request?.url && (
          <a className="rounded-[6px] border border-[#27a644]/40 bg-[#27a644]/15 px-2.5 py-1 text-[#7ce39c] hover:bg-[#27a644]/25" href={incident.pull_request.url} target="_blank" rel="noreferrer">
            PR #{incident.pull_request.number} &middot; {incident.pull_request.state}
          </a>
        )}
      </div>}
      {sandbox()&&incident?.pull_request&&<details className="mt-2 text-xs text-zinc-300"><summary className="cursor-pointer text-indigo-300">Review sample PR #{incident.pull_request.number} · {incident.pull_request.title}</summary>
        <p>{incident.root_causes[0]?.suggested_action}</p>
        {incident.alert_name==='WebsiteDown'&&<pre className="mt-1 rounded bg-black p-2">src/paymentservice/payment-config.json{'\n'}<span className="text-red-300">− signingProfile: v9-missing</span>{'\n'}<span className="text-green-300">+ signingProfile: v2-prod</span></pre>}
      </details>}
      {incident?.slack_card && <ChatThread key={incident.id} incident={incident} onSynced={onSynced} openThread={openThread} />}

      {!researching && !incident && turns.length === 0 ? (
        <div className="lory-start-scroll">
          <div className="lory-start">
            <LoryWelcome typing={!!input.trim()} />
            {composer}
            <LoryStarters pick={q => {setInput(q); inputRef.current?.focus()}} />
          </div>
        </div>
      ) : <>
      {/* Messages */}
      <div ref={scrollRef} onScroll={onScroll} className="lory-messages min-h-0 flex-1 overflow-y-auto overscroll-contain py-6">
        {researching ? <div role="status" className="flex items-center gap-2 text-sm text-indigo-200"><Loader2 size={16} className="animate-spin"/>Collecting evidence for the report. {incident?.steps.length??0} tool results so far.</div> : (
          <div className="mx-auto max-w-3xl space-y-6">
            {turns.map((turn) => (
              <div key={turn.id}>
                <Turn turn={turn} />
                {(turn.status==='failed' || turn.status==='stopped') && last?.id===turn.id &&
                  <button className="ml-10 mt-2 rounded-lg border border-zinc-700 px-3 py-1 text-xs text-zinc-200" disabled={busy}
                    onClick={()=>{jump(); void onSend(turn.q,documentText||undefined)}}>Try again</button>}
              </div>
            ))}
          </div>
        )}
      </div>

      {showLatest && <div className="relative">
        <button type="button" onClick={jump} aria-label="Jump to latest" className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-zinc-600 bg-zinc-800 p-2 shadow-lg"><ArrowDown size={16}/></button>
      </div>}
      {composer}</>}
    </div></ResearchWorkspace>
  );
}

function Turn({ turn }: { turn: ChatTurn }) {
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-[18px] bg-[#303032] px-4 py-2.5 text-[15px] break-words leading-relaxed text-[#e8eaf2]">
          {turn.q}
        </div>
      </div>
      {turn.path && <InvestigationPath trace={turn.path} saved/>}
      <AssistantTurn turn={turn} />
    </div>
  );
}

function AssistantTurn({ turn }: { turn: ChatTurn }) {
  const [openStep, setOpenStep] = useState<number | null>(null);
  const [showTrace, setShowTrace] = useState(false);
  const pending = turn.status === 'pending';
  const failed = turn.status === 'failed';
  const result = turn.result;
  const steps = result?.steps ?? [];

  return (
    <div className="flex justify-start gap-3">
      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-[#23252a] bg-[#0f1011]">
        <FulcrumMascotIcon className={pending?"lory-thinking":""} size={20} mood={pending?'investigating':'ready'} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="font-medium text-[#f7f8f8]">Lory</span>
          {turn.status==='stopped' ? <span className="text-zinc-400">Reply stopped</span> : pending ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#5e6ad2]/15 px-2 py-0.5 text-[#828fff]">
              <span role="status">Thinking<span className="lory-dots">…</span></span>
            </span>
          ) : failed ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#e5484d]/15 px-2 py-0.5 text-[#e5484d]">
              <CircleAlert className="h-3 w-3" /> failed
            </span>
          ) : null}
          {!pending && steps.length > 0 && (
            <button
              type="button"
              onClick={() => setShowTrace(true)}
              className="ml-auto inline-flex items-center gap-1 rounded-[6px] border border-[#23252a] bg-[#0f1011] px-2 py-0.5 text-[10px] font-medium text-[#d0d6e0] hover:border-[#5e6ad2]"
            >
              <GitBranch className="h-3 w-3 text-[#828fff]" /> View trace
            </button>
          )}
          {result?.duration_ms != null && (
            <span className={`${!pending && steps.length > 0 ? '' : 'ml-auto'} text-[#62666d]`}>
              {(result.duration_ms / 1000).toFixed(1)}s
            </span>
          )}
        </div>

        <div className="mt-3">


          {result && <QuerySkills result={result}/>}
          {failed && (() => {
            const msg = turn.error || result?.error || 'The agent could not complete this turn.';
            const isTransient = /high demand|503|429|rate limit|temporar|overloaded|unavailable/i.test(msg);
            const isAuth = /api[_ ]?key|401|403|unauthorized|invalid.*key|permission/i.test(msg);
            return (
              <div className="space-y-1.5">
                <p className="text-[13px] leading-relaxed text-[#e5484d]">{msg}</p>
                <p className="text-[11px] text-[#8a8f98]">
                  {isTransient
                    ? 'Temporary Gemini capacity spike — wait a few seconds and retry.'
                    : isAuth
                      ? 'Check that the workbench has a valid GEMINI_API_KEY configured and restart it.'
                      : 'Retry the message or check workbench logs if this persists.'}
                </p>
              </div>
            );
          })()}

          {!pending && !failed && result && steps.length > 0 && (
            <details className="group/trace mb-3 rounded-[10px] border border-[#27a644]/25 bg-[#0b130e]/70 transition open:border-[#27a644]/40 open:bg-[#0b130e]">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[12px] text-[#b7e8c6] transition hover:text-[#e8fff0]">
                <span className="h-2 w-2 shrink-0 rounded-full bg-[#27a644] shadow-[0_0_8px_rgba(39,166,68,0.7)]" />
                <span className="font-medium text-[#d4f7de]">
                  Thought for {((result.duration_ms ?? 0) / 1000).toFixed(1)}s · {steps.length} tool{steps.length === 1 ? '' : 's'}
                </span>
                <span className="hidden truncate text-[11px] text-[#7fb592] sm:inline">
                  — {summarizeToolCalls(steps)}
                </span>
                <ChevronRight className="ml-auto h-3.5 w-3.5 shrink-0 text-[#66b87f] transition group-open/trace:rotate-90" />
              </summary>
              <ol className="space-y-1 border-t border-[#1c3224] px-3 py-2.5">
                {steps.map((st: ToolEvent) => (
                  <ToolStep
                    key={st.step}
                    step={st}
                    open={openStep === st.step}
                    onToggle={() => setOpenStep(openStep === st.step ? null : st.step)}
                  />
                ))}
              </ol>
            </details>
          )}

          {!pending && !failed && result && <EvidenceAnswer report={turn.draft??result.report_md} date={result.started_at} workload={turn.workload} id={result.id} question={turn.q} answer={result.answer} steps={steps} />}

          {!pending && !failed && result && (() => {
            const m = result.answer.match(/https:\/\/github\.com\/[^\s)\]]+\/pull\/\d+/);
            if (!m) return null;
            return (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-[8px] border border-[#27a644]/40 bg-[#0d1912] px-3 py-2">
                <GitPullRequest className="h-3.5 w-3.5 text-[#7ce39c]" />
                <span className="text-xs text-[#d0d6e0]">GitHub Fix PR Ready:</span>
                <a
                  href={m[0]}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs text-[#8be9a8] underline"
                >
                  {m[0]} <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            );
          })()}

        </div>
      </div>

      <TraceInspectorModal
        open={showTrace}
        title={turn.q}
        model={result?.model}
        statusLabel={turn.status}
        items={toolEventsToTraceItems(steps, result?.model || 'gemini-4-hydrogen', {
          totalMs: result?.duration_ms,
        })}
        onClose={() => setShowTrace(false)}
      />
    </div>
  );
}

function summarizeToolCalls(steps: ToolEvent[]): string {
  const counts = new Map<string, number>();
  for (const s of steps) {
    const label =
      s.tool === 'prometheus_alerts'
        ? 'checked alerts'
        : s.tool === 'prometheus_query_range'
          ? 'queried metrics'
          : s.tool === 'prometheus_query'
            ? 'ran PromQL'
            : s.tool === 'prometheus_metrics'
              ? 'discovered metrics'
              : s.tool === 'grafana_dashboard_queries' || s.tool === 'grafana_dashboards'
                ? 'used Grafana'
                : s.tool === 'kb_search' || s.tool === 'kb_get'
                  ? 'searched KB'
                  : s.tool === 'query_logs'
                    ? 'read logs'
                    : s.tool === 'k8s_cluster_status'
                      ? 'checked cluster'
                      : s.tool === 'slack_post_message'
                        ? 'updated Slack'
                        : s.tool === 'slack_read_channel'
                          ? 'read Slack'
                          : s.tool === 'github_list_prs'
                            ? 'listed PRs'
                            : s.tool === 'search_runbooks'
                              ? 'checked runbooks'
                              : s.tool === 'check_monitors'
                                ? 'checked monitors'
                                : s.tool === 'list_connectors'
                                ? 'checked connectors'
                                : s.tool === 'traverse_service_graph'
                                  ? 'traced service graph'
                                  : `ran ${s.tool.replaceAll('_', ' ')}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const parts = Array.from(counts.entries()).map(([k, n]) => (n > 1 ? `${k} (${n})` : k));
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function humanizeToolStep(step: ToolEvent): { label: string; isSnapshot: boolean } {
  let parsed: Record<string, unknown> = {};
  try {
    if (step.args) parsed = JSON.parse(step.args) as Record<string, unknown>;
  } catch {
    /* keep raw tool name */
  }
  const snap = parseMetricSnapshot(step.output);
  switch (step.tool) {
    case 'prometheus_query_range':
      return {
        label: `Captured snapshot: ${snap?.title || String(parsed.title || parsed.query || 'Prometheus metric')}`,
        isSnapshot: true,
      };
    case 'prometheus_query':
      return { label: `Queried Prometheus: ${String(parsed.query || 'metric')}`, isSnapshot: false };
    case 'prometheus_alerts':
      return {
        label: parsed.name
          ? `Checking alert rule ${String(parsed.name)}`
          : parsed.firing_only
            ? 'Checking firing Prometheus alerts'
            : 'Listing Prometheus alerting rules',
        isSnapshot: false,
      };
    case 'prometheus_metrics':
      return {
        label: parsed.prefix
          ? `Discovering Prometheus metrics (${String(parsed.prefix)}*)`
          : 'Discovering Prometheus metrics',
        isSnapshot: false,
      };
    case 'grafana_dashboard_queries':
      return {
        label: parsed.uid
          ? `Reading Grafana panel queries (${String(parsed.uid)})`
          : 'Reading Grafana dashboard PromQL queries',
        isSnapshot: false,
      };
    case 'grafana_dashboards':
      return {
        label: parsed.query
          ? `Searching Grafana dashboards for "${String(parsed.query)}"`
          : 'Listing Grafana dashboards',
        isSnapshot: false,
      };
    case 'kb_search':
      return { label: `Searching runbooks & KB: ${String(parsed.query || '')}`.trim(), isSnapshot: false };
    case 'kb_get':
      return { label: `Reading KB entry ${String(parsed.path || '')}`.trim(), isSnapshot: false };
    case 'query_logs':
      return { label: 'Reading recent service logs', isSnapshot: false };
    case 'query_metrics':
      return { label: 'Probing service health metrics', isSnapshot: false };
    case 'pod_status':
      return { label: 'Inspecting container & pod status', isSnapshot: false };
    case 'kube_events':
      return { label: 'Checking recent runtime events', isSnapshot: false };
    case 'what_changed':
    case 'gitops_what_changed':
      return { label: 'Inspecting recent GitOps changes & diffs', isSnapshot: false };
    case 'k8s_cluster_status':
      return { label: 'Checking live Kubernetes deployments & pods', isSnapshot: false };
    case 'slack_post_message':
      return { label: parsed.channel ? `Posting update to Slack (${String(parsed.channel)})` : 'Posting update to Slack', isSnapshot: false };
    case 'slack_read_channel':
      return { label: 'Reading recent Slack messages', isSnapshot: false };
    case 'github_list_prs':
      return { label: 'Listing GitHub pull requests', isSnapshot: false };
    case 'search_runbooks':
      return { label: parsed.query ? `Searching runbooks for "${String(parsed.query)}"` : 'Listing team runbooks & cookbooks', isSnapshot: false };
    case 'check_monitors':
      return { label: 'Evaluating live Prometheus health monitors', isSnapshot: false };
    case 'list_connectors':
      return { label: 'Checking connected integrations', isSnapshot: false };
    case 'traverse_service_graph':
      return { label: `Tracing service graph around ${String(parsed.service || 'target')}`, isSnapshot: false };
    default:
      return { label: `Running ${step.tool.replaceAll('_', ' ')}`, isSnapshot: false };
  }
}

function ToolStep({ step, open, onToggle }: { step: ToolEvent; open: boolean; onToggle: () => void }) {
  const { label, isSnapshot } = humanizeToolStep(step);
  const snapshot = isSnapshot ? parseMetricSnapshot(step.output) : null;
  const durLabel =
    step.duration_ms >= 1000 ? `${(step.duration_ms / 1000).toFixed(1)}s` : `${step.duration_ms}ms`;
  return (
    <li className="relative">
      <span className="absolute -left-[16px] top-[13px] h-px w-3 bg-[#2c303a]" />
      <span
        className={`absolute -left-[19px] top-[10px] h-1.5 w-1.5 rounded-full ring-2 ring-[#13151a] ${
          step.error ? 'bg-[#e5484d]' : isSnapshot ? 'bg-[#7aa2ff]' : 'bg-[#27a644]'
        }`}
      />
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1 text-left text-[12px] transition hover:bg-[#1b1f27]"
      >
        <span className="min-w-0 truncate text-[#cfd5e1]" title={label}>
          {label}
        </span>
        <span className="shrink-0 font-mono text-[10px] text-[#6d7380]">{durLabel}</span>
        {isSnapshot && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#5e6ad2]/15 px-1.5 py-0.5 text-[10px] text-[#9cb0ff]">
            <BarChart3 className="h-2.5 w-2.5" /> chart
          </span>
        )}
        {step.error && (
          <span className="shrink-0 rounded-full bg-[#e5484d]/15 px-1.5 py-0.5 text-[10px] text-[#e5484d]">
            error
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {step.evidence_id && (
            <span className="font-mono text-[10px] text-[#7b88a8]">{step.evidence_id}</span>
          )}
          <ChevronDown className={`h-3 w-3 text-[#6d7380] transition ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
      {open && (
        <div className="mb-2 mt-1 space-y-2 rounded-[8px] border border-[#23252a] bg-[#0b0c10] p-2.5">
          {snapshot ? (
            <MetricSnapshotCard snapshot={snapshot} evidenceId={step.evidence_id} />
          ) : (
            <>
              <div>
                <div className="text-[10px] uppercase tracking-[0.04em] text-[#62666d]">args</div>
                <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] text-[#8a8f98]">
                  {step.args || '—'}
                </pre>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-[0.04em] text-[#62666d]">
                  output{step.truncated ? ' (truncated)' : ''}
                </div>
                <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] text-[#a0a6b0]">
                  {step.output || '—'}
                </pre>
              </div>
            </>
          )}
          {step.error && <div className="text-[10px] text-[#e5484d]">{step.error}</div>}
        </div>
      )}
    </li>
  );
}
