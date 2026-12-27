import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Check,
  Download,
  RotateCcw,
  ShieldCheck,
  Copy,
  ExternalLink,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { FulcrumMascotIcon } from './FulcrumMascot';
import { readLibrary, writeLibrary, procedureSteps, type Progress } from '../runbookLibrary';
import { sandbox, accounts } from '../workspace';
import type { IncidentRecord } from '../types';
import './runbooks.css';
import { api } from '../api';
import type { MetricSnapshot, ObservabilityStatus, RunbookCheck, RunbookEntry } from '../types';
import { Markdown } from './Markdown';
import { MetricSnapshotCard } from './MetricSnapshotCard';

interface Props {
  incidents: IncidentRecord[];
  initialIncident?: IncidentRecord;
  onChanged: (entries: RunbookEntry[]) => void;
  agentBusy: boolean;
  onTestWithAgent?: (prompt: string, service: string, reference: string) => void;
}

type KindFilter = 'all' | 'runbook' | 'cookbook';

interface CheckRunState {
  loading: boolean;
  snapshot?: MetricSnapshot;
  error?: string;
}

const SERVICE_OPTIONS = [
  'boutique',
  'paymentservice',
  'checkoutservice',
  'frontend',
  'cartservice',
  'shippingservice',
  'productcatalogservice',
  'recommendationservice',
  'currencyservice',
  'redis-cart',
  'global',
];

const DEFAULT_DASHBOARD_UID = 'google-online-boutique';
const DEFAULT_DASHBOARD_SLUG = 'google-online-boutique-microservices';

function normalizeKind(kind?: string): 'runbook' | 'cookbook' {
  return kind?.toLowerCase() === 'cookbook' ? 'cookbook' : 'runbook';
}

function buildGrafanaPanelUrl(check: RunbookCheck, obs: ObservabilityStatus | null): string | null {
  if (!check.panel_id) return null;
  const uid = check.dashboard_uid || DEFAULT_DASHBOARD_UID;
  if (obs?.default_dashboard_url && obs.default_dashboard_url.includes(`/d/${uid}`)) {
    const sep = obs.default_dashboard_url.includes('?') ? '&' : '?';
    return `${obs.default_dashboard_url}${sep}viewPanel=${check.panel_id}`;
  }
  const base = (obs?.grafana_url || '').replace(/\/$/, '');
  if (!base) return null;
  const slug = uid === DEFAULT_DASHBOARD_UID ? DEFAULT_DASHBOARD_SLUG : uid;
  return `${base}/d/${uid}/${slug}?viewPanel=${check.panel_id}`;
}

function formatLastUsed(iso?: string): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return null;
  return new Date(ts).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function RunbooksPage({ onTestWithAgent, incidents, initialIncident, onChanged, agentBusy }: Props) {
  const [runbooks, setRunbooks] = useState<RunbookEntry[]>([]);
  const [obs, setObs] = useState<ObservabilityStatus | null>(null);
  const [obsLoading, setObsLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    initialIncident ? null : (readLibrary().selected ?? null),
  );
  const [runs, setRuns] = useState(() => readLibrary().runs);
  const [scope, setScope] = useState<Record<string, string>>(() =>
    initialIncident ? {} : (readLibrary().scope ?? {}),
  );
  const [loadError, setLoadError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const demo = sandbox();
  const [sample, setSample] = useState<import('../types').TelemetrySnapshot>();
  useEffect(() => {
    if (demo)
      void api
        .getTelemetry()
        .then(setSample)
        .catch(() => setSample(undefined));
  }, [demo]);
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [query, setQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  // Per-check execution state keyed by `${runbookId}::${checkIdx}`
  const [checkStates, setCheckStates] = useState<Record<string, CheckRunState>>({});
  const [runningAllFor, setRunningAllFor] = useState<string | null>(null);

  const [copiedStepKey, setCopiedStepKey] = useState<string | null>(null);

  // Modal state
  const [kind, setKind] = useState<'runbook' | 'cookbook'>('runbook');
  const [title, setTitle] = useState('');
  const [service, setService] = useState('boutique');
  const [faultPattern, setFaultPattern] = useState('');
  const [risk, setRisk] = useState<'Safe' | 'Guarded'>('Guarded');
  const [author, setAuthor] = useState('oncall-sre@team');
  const [content, setContent] = useState('');
  const [attachCheck, setAttachCheck] = useState(false);
  const [checkLabel, setCheckLabel] = useState('');
  const [checkQuery, setCheckQuery] = useState('');
  const [checkUnit, setCheckUnit] = useState('');
  const [checkPanelId, setCheckPanelId] = useState('');
  const [checkWindow, setCheckWindow] = useState('30');

  const loadRunbooks = useCallback(async () => {
    try {
      const res = await api.listRunbooks();
      const list = (res.runbooks ?? []).map((r) => ({ ...r, steps: procedureSteps(r.content) }));
      setRunbooks(list);
      onChanged(list);
      setLoadError('');
      setSelectedId((prev) =>
        list.some((r) => r.id === prev)
          ? prev
          : (list.find((r) => r.service === initialIncident?.workload)?.id ??
            (initialIncident ? list.find((r) => r.service === 'global')?.id : null) ??
            list[0]?.id ??
            null),
      );
    } catch {
      setLoadError('Could not load the library. Check the workbench connection.');
    } finally {
      setLoaded(true);
    }
  }, [onChanged, initialIncident]);

  const loadObs = useCallback(async () => {
    setObsLoading(true);
    try {
      const status = await api.getObservabilityStatus();
      setObs(status);
    } catch {
      setObs(null);
    } finally {
      setObsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRunbooks();
    if (!demo) void loadObs();
    const sync = () => {
      setRuns(readLibrary().runs);
      void loadRunbooks();
    };
    window.addEventListener('workspace:runbooks', sync);
    return () => window.removeEventListener('workspace:runbooks', sync);
  }, [loadRunbooks, loadObs, demo]);

  const runbookCount = runbooks.filter((r) => normalizeKind(r.kind) === 'runbook').length;
  const cookbookCount = runbooks.filter((r) => normalizeKind(r.kind) === 'cookbook').length;

  const filtered = runbooks.filter((r) => {
    if (kindFilter !== 'all' && normalizeKind(r.kind) !== kindFilter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    const checkHay = (r.checks ?? [])
      .map((c) => `${c.label} ${c.query}`)
      .join(' ')
      .toLowerCase();
    return (
      r.title.toLowerCase().includes(q) ||
      r.service.toLowerCase().includes(q) ||
      r.fault_pattern.toLowerCase().includes(q) ||
      r.content.toLowerCase().includes(q) ||
      r.author.toLowerCase().includes(q) ||
      checkHay.includes(q)
    );
  });

  const active = filtered.find((r) => r.id === selectedId) ?? filtered[0] ?? null;

  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const reveal = () => {
      const item = list.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
      if (!item) return;
      const bounds = list.getBoundingClientRect();
      const rect = item.getBoundingClientRect();
      if (rect.left < bounds.left || rect.right > bounds.right) list.scrollLeft += rect.left - bounds.left;
      if (rect.top < bounds.top || rect.bottom > bounds.bottom) list.scrollTop += rect.top - bounds.top;
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [active?.id, kindFilter, query]);
  const runSingleCheck = async (rb: RunbookEntry, check: RunbookCheck, idx: number) => {
    const stateKey = key + '::' + idx;
    setCheckStates((prev) => ({ ...prev, [stateKey]: { loading: true } }));
    try {
      const snapshot = await api.captureMetricSnapshot({
        query: check.query,
        title: check.label,
        description: `${rb.title} · ${rb.service}`,
        unit: check.unit,
        window_minutes: check.window_minutes ?? 60,
      });
      setCheckStates((prev) => ({ ...prev, [stateKey]: { loading: false, snapshot } }));
    } catch (err) {
      setCheckStates((prev) => ({
        ...prev,
        [stateKey]: {
          loading: false,
          error: err instanceof Error ? err.message : 'Failed to execute PromQL check',
        },
      }));
    }
  };

  const runAllChecks = async (rb: RunbookEntry) => {
    const checks = rb.checks ?? [];
    if (checks.length === 0) return;
    setRunningAllFor(rb.id);
    try {
      await Promise.allSettled(checks.map((c, idx) => runSingleCheck(rb, c, idx)));
    } finally {
      setRunningAllFor((cur) => (cur === rb.id ? null : cur));
    }
  };

  const handleCopyStep = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedStepKey(key);
      setTimeout(() => setCopiedStepKey((cur) => (cur === key ? null : cur)), 1500);
    } catch {
      setNote('Clipboard unavailable. Select the step text to copy it manually.');
    }
  };

  const handleCreate = async () => {
    if (!title.trim() || !content.trim()) return;
    setBusy(true);
    setNote(null);
    try {
      const parsedPanelId = parseInt(checkPanelId, 10);
      const parsedWindow = parseInt(checkWindow, 10);
      const checks: RunbookCheck[] =
        attachCheck && checkQuery.trim()
          ? [
              {
                label: checkLabel.trim() || `${service} diagnostic check`,
                query: checkQuery.trim(),
                unit: checkUnit.trim() || undefined,
                dashboard_uid: DEFAULT_DASHBOARD_UID,
                panel_id: Number.isFinite(parsedPanelId) && parsedPanelId > 0 ? parsedPanelId : undefined,
                window_minutes: Number.isFinite(parsedWindow) && parsedWindow > 0 ? parsedWindow : 30,
              },
            ]
          : [];

      const created = await api.addRunbook({
        title: title.trim(),
        service: service.trim(),
        fault_pattern: faultPattern.trim() || `${service} latency or error spike`,
        risk,
        kind,
        author: author.trim() || 'oncall-sre@team',
        content: content.trim(),
        checks: checks.length > 0 ? checks : undefined,
      });
      await loadRunbooks();
      setSelectedId(created.id);
      writeLibrary({ selected: created.id });
      setQuery('');
      setContent('');
      setKindFilter('all');
      setTitle('');
      setFaultPattern('');
      setAttachCheck(false);
      setCheckLabel('');
      setCheckQuery('');
      setCheckUnit('');
      setCheckPanelId('');
      setCheckWindow('30');
      setShowAdd(false);
      setNote('Saved ' + created.title + '.');
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Failed to save runbook');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    setNote(null);
    try {
      await api.deleteRunbook(id);
      setSelectedId(null);
      await loadRunbooks();
      setNote('Removed the procedure from the library.');
    } catch {
      setNote('Could not delete this procedure. Please retry.');
    } finally {
      setBusy(false);
    }
  };

  const promLive = Boolean(obs?.prometheus_reachable);
  const grafLive = Boolean(obs?.grafana_reachable);
  const obsLabel =
    promLive && grafLive
      ? 'Prometheus + Grafana Live'
      : promLive
        ? 'Prometheus Live · Grafana Offline'
        : grafLive
          ? 'Grafana Live · Prometheus Offline'
          : 'Observability Offline';

  const activeKind = active ? normalizeKind(active.kind) : 'runbook';
  const activeChecks = active?.checks ?? [];
  const activeUses = active?.uses ?? 0;
  const activeLastUsed = formatLastUsed(active?.last_used_at);
  const matches = incidents.filter(
    (i) => active && ['global', i.workload, i.namespace].includes(active.service),
  );
  const archived = Object.values(runs).flatMap((r) =>
    r.bookId === active?.id && r.incident && !incidents.some((i) => i.id === r.incident?.id)
      ? [r.incident]
      : [],
  );
  const incident = active
    ? [...matches, ...archived].find(
        (i) =>
          i.id ===
          (scope[active.id] ?? matches.find((m) => m.id === initialIncident?.id)?.id ?? matches[0]?.id),
      )
    : undefined;
  const key = JSON.stringify([active?.id, incident?.id ?? null]);
  const run = runs[key] ?? { done: [], notes: '' };
  const save = (patch: Partial<Progress>) => {
    if (!active) return;
    const next = {
      ...runs,
      [key]: {
        ...run,
        ...patch,
        bookId: active?.id,
        incident: incident && {
          id: incident.id,
          workload: incident.workload,
          status: incident.status,
          title: incident.title,
        },
      },
    };
    setRuns(next);
    if (active) setScope((prev) => ({ ...prev, [active.id]: incident?.id ?? '' }));
    writeLibrary({
      runs: next,
      selected: active?.id,
      scope: { ...readLibrary().scope, [active.id]: incident?.id ?? '' },
    });
  };
  const steps = active?.steps ?? [];
  const nextIndex = steps.findIndex((_, i) => !run.done.includes(i));
  const done = steps.filter((_, i) => run.done.includes(i)).length;
  const results = activeChecks.map((check, i) => {
    const result = checkStates[key + '::' + i];
    return (
      check.label +
      ' — ' +
      (result?.snapshot?.summary || result?.error || (result?.loading ? 'In progress' : 'Not run'))
    );
  });
  const target = incident?.workload ?? active?.service ?? '';
  const alias: Record<string, string> = { 'redis-cart': 'inventory', productcatalogservice: 'catalog' };
  const signal = sample?.services?.find((s) => s.name === (alias[target] ?? target.replace(/service$/, '')));
  const sampleText =
    signal && sample
      ? 'Sample at ' +
        new Date(sample.checked_at).toLocaleTimeString() +
        ' · ' +
        signal.name +
        ' · ' +
        signal.status +
        ' · ' +
        signal.error_pct.toFixed(1) +
        '% errors · p95 ' +
        signal.p95_ms +
        ' ms · ' +
        signal.rps +
        ' req/s'
      : '';
  const handoff = active
    ? [
        '# ' + active.title,
        'Service: ' + active.service + ' · Policy: ' + active.risk + ' · Owner: ' + active.author,
        incident
          ? 'Incident ' + incident.id + ' — ' + incident.title + ' (' + incident.status + ')'
          : 'Standalone review',
        demo ? sampleText || 'Sample workspace' : 'Workbench',
        '## Progress',
        steps.map((step, i) => '- [' + (run.done.includes(i) ? 'x' : ' ') + '] ' + step).join('\n') ||
          active.content,
        '## Notes',
        run.notes.trim() || 'No notes recorded.',
        ...(results.length ? ['## Metric checks', results.join('\n')] : []),
      ].join('\n\n')
    : '';
  function download() {
    const url = URL.createObjectURL(new Blob([handoff], { type: 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = (active?.id ?? 'runbook') + '-handoff.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function choose(id: string) {
    setSelectedId(id);
    setNote(null);
    writeLibrary({ selected: id });
  }
  return (
    <div className="rb">
      <header className="rb-top">
        <div>
          <h1>Runbooks</h1>
          <p>Find a procedure, check the evidence and leave a handoff for the next responder.</p>
        </div>
        <button
          className="rb-primary"
          onClick={() => {
            setNote(null);
            setShowAdd(true);
          }}
        >
          <Plus size={16} />
          New runbook
        </button>
      </header>
      {loadError && (
        <div role="alert" className="rb-alert">
          {loadError} <button onClick={() => void loadRunbooks()}>Retry</button>
        </div>
      )}
      {note && !showAdd && (
        <div className="rb-alert" role="status">
          {note}
          <button aria-label="Dismiss" onClick={() => setNote(null)}>
            <X size={15} />
          </button>
        </div>
      )}
      <div className="rb-grid">
        <section className="rb-library" aria-label="Procedure library">
          <label className="rb-search">
            <Search size={16} />
            <input
              type="search"
              placeholder="Search services or symptoms"
              aria-label="Search runbooks"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="rb-tabs">
            {(['all', 'runbook', 'cookbook'] as const).map((k, i) => (
              <button key={k} aria-pressed={kindFilter === k} onClick={() => setKindFilter(k)}>
                {['All', 'Runbooks', 'Cookbooks'][i]}{' '}
                <small>{[runbooks.length, runbookCount, cookbookCount][i]}</small>
              </button>
            ))}
          </div>
          <div ref={listRef} className="rb-list">
            {filtered.map((r) => (
              <button key={r.id} aria-pressed={r.id === active?.id} onClick={() => choose(r.id)}>
                <span className="rb-meta">
                  {normalizeKind(r.kind) === 'cookbook' ? <Terminal size={14} /> : <BookOpen size={14} />}
                  {r.service}
                  {r.service === initialIncident?.workload && <small>Related</small>}
                </span>
                <strong>{r.title}</strong>
                <span className="rb-meta">
                  {r.steps.length} steps · {r.risk}
                  {!!r.checks?.length && ' · ' + r.checks.length + ' checks'}
                </span>
              </button>
            ))}
            {!filtered.length && (
              <p>
                {!loaded
                  ? 'Loading library…'
                  : runbooks.length
                    ? 'No matching procedures.'
                    : 'No procedures yet.'}
              </p>
            )}
          </div>
        </section>
        {active ? (
          <article className="rb-detail">
            <div className="rb-heading">
              <div className="rb-meta">
                <span className="rb-type">{activeKind}</span>
                {active.service}
                <span className={active.risk === 'Guarded' ? 'rb-guard' : 'rb-safe'}>
                  <ShieldCheck size={14} />
                  {active.risk === 'Guarded' ? 'Approval required' : 'Read only'}
                </span>
              </div>
              <h2>{active.title}</h2>
              <p>{active.fault_pattern}</p>
              <div className="rb-meta">
                {active.author} · Updated {formatLastUsed(active.updated_at)}
                {activeUses > 0 && ' · Used ' + activeUses + ' times'}
                {activeLastUsed && ' · Last used ' + activeLastUsed}
              </div>
            </div>
            <div className="rb-context">
              <label>
                Incident
                <select
                  aria-label="Incident context"
                  value={incident?.id ?? ''}
                  onChange={(e) => {
                    setScope({ ...scope, [active.id]: e.target.value });
                    writeLibrary({
                      scope: { ...readLibrary().scope, [active.id]: e.target.value },
                      selected: active.id,
                    });
                  }}
                >
                  <option value="">Standalone review</option>
                  {archived.map((i) => (
                    <option key={i.id} value={i.id}>
                      Saved review · {i.title} · {i.id}
                    </option>
                  ))}
                  {matches.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.title} · {i.id}
                    </option>
                  ))}
                </select>
              </label>
              {onTestWithAgent && (
                <button
                  className="rb-ask"
                  aria-label="Ask Lory"
                  disabled={agentBusy}
                  title="Send the procedure, incident, checklist and notes to Lory"
                  onClick={() =>
                    onTestWithAgent(
                      'Help me with “' +
                        active.title +
                        '”. What should I verify next? If the checklist is complete, summarize the remaining risks. Do not make changes.',
                      target,
                      handoff + '\n\n## Full procedure\n' + active.content,
                    )
                  }
                >
                  <FulcrumMascotIcon size={19} trackMouse />
                  Ask Lory
                </button>
              )}
            </div>
            <section className="rb-steps">
              {steps.length > 0 && (
                <>
                  <div className="rb-line">
                    <h3>Checklist</h3>
                    <span>
                      {done} of {steps.length} complete
                    </span>
                    {done > 0 && (
                      <button
                        title="Reset checklist"
                        aria-label="Reset checklist"
                        onClick={() => {
                          if (confirm('Clear checkmarks for this review? Notes will be kept.'))
                            save({ done: [] });
                        }}
                      >
                        <RotateCcw size={14} />
                      </button>
                    )}
                  </div>
                  <progress max={steps.length} value={done} aria-label="Checklist progress" />
                  {steps.map((step, i) => {
                    const checked = run.done.includes(i);
                    const id = key + '::' + i;
                    return (
                      <div
                        key={id}
                        className={'rb-step ' + (checked ? 'is-done' : i === nextIndex ? 'is-next' : '')}
                      >
                        <label>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              save({ done: checked ? run.done.filter((n) => n !== i) : [...run.done, i] })
                            }
                          />
                          <span>{step.split('`').map((s, j) => (j % 2 ? <code key={j}>{s}</code> : s))}</span>
                        </label>
                        <button
                          aria-label={'Copy step ' + (i + 1)}
                          onClick={() => void handleCopyStep(id, step)}
                        >
                          {copiedStepKey === id ? <Check size={15} /> : <Copy size={15} />}
                        </button>
                      </div>
                    );
                  })}
                  {done === steps.length && (
                    <p role="status" className="rb-safe">
                      Checklist complete. Confirm recovery before closing the incident.
                    </p>
                  )}
                </>
              )}
              <details key={active.id} open={!steps.length}>
                <summary>Full procedure</summary>
                <div className="md">
                  <Markdown text={active.content} />
                </div>
              </details>
            </section>
            <div className="rb-evidence">
              {demo ? (
                <span>
                  <Activity size={14} />
                  {sampleText || 'Sample workspace · Live checks disabled'}
                </span>
              ) : (
                <button disabled={obsLoading} onClick={() => void loadObs()}>
                  <RefreshCw size={14} />
                  {obsLoading ? 'Checking connections…' : obsLabel}
                </button>
              )}
            </div>
            {activeChecks.length > 0 && (
              <div className="mt-5 rounded-[10px] border border-[#202228] bg-[#0a0b0e] p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8a8f98]">
                    <Terminal className="h-3.5 w-3.5 text-sky-400" />
                    Prometheus checks ({activeChecks.length})
                  </div>
                  <button
                    type="button"
                    disabled={demo || runningAllFor !== null}
                    onClick={() => void runAllChecks(active)}
                    className="linear-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] disabled:opacity-50"
                  >
                    {runningAllFor === active.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Play className="h-3 w-3" />
                    )}
                    Run All Checks
                  </button>
                </div>

                <div className="space-y-3">
                  {activeChecks.map((check, idx) => {
                    const stateKey = key + '::' + idx;
                    const state = checkStates[stateKey];
                    const panelUrl = buildGrafanaPanelUrl(check, obs);
                    return (
                      <div
                        key={stateKey}
                        className="space-y-2.5 rounded-[9px] border border-[#23252a] bg-[#111319] p-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-[#f7f8f8]">{check.label}</span>
                              {check.unit && (
                                <span className="rounded bg-[#1a1d26] px-1.5 py-0.5 font-mono text-[10px] text-[#9aa3b2]">
                                  {check.unit}
                                </span>
                              )}
                              <span className="rounded bg-[#1a1d26] px-1.5 py-0.5 font-mono text-[10px] text-[#7b818c]">
                                {check.window_minutes ?? 60}m
                              </span>
                            </div>
                            <pre className="mt-1.5 overflow-x-auto rounded border border-[#1f222a] bg-[#080a0e] px-2.5 py-1.5 font-mono text-[10px] text-[#a8c0ff]">
                              {check.query}
                            </pre>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {panelUrl && check.panel_id && (
                              <a
                                href={panelUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="linear-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] hover:border-amber-500/40 hover:text-amber-200"
                              >
                                <ExternalLink className="h-3 w-3" />
                                Grafana Panel #{check.panel_id}
                              </a>
                            )}
                            <button
                              type="button"
                              disabled={demo || state?.loading}
                              onClick={() => void runSingleCheck(active, check, idx)}
                              className="linear-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] disabled:opacity-50"
                            >
                              {state?.loading ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Play className="h-3 w-3" />
                              )}
                              Run Check
                            </button>
                          </div>
                        </div>

                        {state?.error && (
                          <div className="rounded-[7px] border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                            {state.error}
                          </div>
                        )}

                        {state?.snapshot && <MetricSnapshotCard snapshot={state.snapshot} />}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <label className="rb-notes">
              Investigation notes
              <textarea
                aria-label="Investigation notes"
                rows={3}
                value={run.notes}
                maxLength={4000}
                onChange={(e) => save({ notes: e.target.value })}
                placeholder="Record observations, decisions and what to check next…"
              />
            </label>
            <div className="rb-foot">
              <span>
                {accounts ? 'Notes and progress saved locally per account' : 'Progress stays in this tab'}
              </span>
              <button className="rb-download" onClick={download}>
                <Download size={15} />
                Download handoff
              </button>
              <button
                aria-label="Delete procedure"
                title="Delete procedure"
                disabled={busy}
                onClick={() => {
                  if (confirm('Delete “' + active.title + '” from this library?'))
                    void handleDelete(active.id);
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </article>
        ) : (
          <div className="rb-empty">
            <BookOpen size={30} />
            <h2>{runbooks.length ? 'No results' : 'Your procedure library'}</h2>
            {runbooks.length > 0 && (
              <button
                className="rb-download"
                onClick={() => {
                  setQuery('');
                  setKindFilter('all');
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        )}
      </div>

      {showAdd && (
        <div
          role="dialog"
          aria-label="New procedure"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <div className="linear-panel max-h-[92vh] w-full max-w-2xl overflow-y-auto p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#828fff]" />
                <h3 className="text-base font-semibold text-[#f7f8f8]">Add Runbook or Cookbook</h3>
              </div>
              <button onClick={() => setShowAdd(false)} className="text-[#8a8f98] hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[#8a8f98]">Type</label>
                  <select
                    value={kind}
                    onChange={(e) => setKind(e.target.value as 'runbook' | 'cookbook')}
                    className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                  >
                    <option value="runbook">Runbook (Incident SOP)</option>
                    <option value="cookbook">Cookbook (Diagnostic Recipe)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[#8a8f98]">Title</label>
                  <input
                    aria-label="Title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Pod Restart Triage Cookbook"
                    className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[#8a8f98]">Target Service</label>
                  <input
                    list="rb-services"
                    aria-label="Target service"
                    value={service}
                    onChange={(e) => setService(e.target.value)}
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2"
                  />
                  <datalist id="rb-services">
                    {SERVICE_OPTIONS.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="mb-1 block text-[#8a8f98]">Execution Policy</label>
                  <select
                    value={risk}
                    onChange={(e) => setRisk(e.target.value as 'Safe' | 'Guarded')}
                    className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                  >
                    <option value="Guarded">Guarded (Human Approval)</option>
                    <option value="Safe">Safe (Read-Only Triage)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[#8a8f98]">Owner / Team</label>
                  <input
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    placeholder="payments-oncall@team"
                    className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[#8a8f98]">Fault Pattern / Alert Signatures</label>
                <input
                  value={faultPattern}
                  onChange={(e) => setFaultPattern(e.target.value)}
                  placeholder="e.g. PodChaos / gRPC UNAVAILABLE / CrashLoopBackOff"
                  className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                />
              </div>

              {/* Optional PromQL Check */}
              <div className="rounded-[9px] border border-[#23252a] bg-[#0b0c10] p-3">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#d0d6e0]">
                  <input
                    type="checkbox"
                    checked={attachCheck}
                    onChange={(e) => setAttachCheck(e.target.checked)}
                    className="rounded border-[#343742] bg-[#090a0c] accent-[#5e6ad2]"
                  />
                  Attach a live PromQL check (optional)
                </label>

                {attachCheck && (
                  <div className="mt-3 space-y-2.5">
                    <div className="grid gap-2.5 sm:grid-cols-3">
                      <input
                        value={checkLabel}
                        onChange={(e) => setCheckLabel(e.target.value)}
                        placeholder="Label (e.g. Pod Restarts)"
                        className="rounded-[7px] border border-[#23252a] bg-[#090a0c] px-2.5 py-1.5 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                      />
                      <input
                        value={checkUnit}
                        onChange={(e) => setCheckUnit(e.target.value)}
                        placeholder="Unit (e.g. restarts, cores)"
                        className="rounded-[7px] border border-[#23252a] bg-[#090a0c] px-2.5 py-1.5 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          value={checkPanelId}
                          onChange={(e) => setCheckPanelId(e.target.value)}
                          placeholder="Panel #"
                          type="number"
                          min={1}
                          className="rounded-[7px] border border-[#23252a] bg-[#090a0c] px-2.5 py-1.5 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                        />
                        <input
                          value={checkWindow}
                          onChange={(e) => setCheckWindow(e.target.value)}
                          placeholder="Window (m)"
                          type="number"
                          min={1}
                          max={1440}
                          className="rounded-[7px] border border-[#23252a] bg-[#090a0c] px-2.5 py-1.5 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                        />
                      </div>
                    </div>
                    <input
                      value={checkQuery}
                      onChange={(e) => setCheckQuery(e.target.value)}
                      placeholder='sum(kube_pod_container_status_restarts_total{namespace="boutique"})'
                      className="w-full rounded-[7px] border border-[#23252a] bg-[#090a0c] px-2.5 py-1.5 font-mono text-[11px] text-[#a8c0ff] focus:border-[#5e6ad2] focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-[#8a8f98]">Steps & Notes (Markdown)</label>
                <textarea
                  aria-label="Procedure"
                  placeholder="Use a numbered list or bullets to create checklist steps."
                  rows={6}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] p-3 font-mono text-xs text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                />
              </div>
            </div>

            <p className="mt-2 text-xs text-zinc-400">
              {procedureSteps(content).length} checklist steps · Use numbered lines or bullets.
            </p>
            {note && (
              <p role="alert" className="text-sm text-amber-300">
                {note}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setShowAdd(false)} className="linear-btn-secondary px-3.5 py-2 text-xs">
                Cancel
              </button>
              <button
                disabled={
                  busy ||
                  !title.trim() ||
                  !service.trim() ||
                  !content.trim() ||
                  (attachCheck && !checkQuery.trim())
                }
                onClick={() => void handleCreate()}
                className="linear-btn-primary px-4 py-2 text-xs disabled:opacity-50"
              >
                Save {kind === 'cookbook' ? 'Cookbook' : 'Runbook'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
