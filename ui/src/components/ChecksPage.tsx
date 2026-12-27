import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  LineChart,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { CheckAssertion, CheckSample, GrafanaWebhookStats, HealthCheck, MetricSnapshot, ObservabilityStatus } from '../types';
import { MetricSnapshotCard } from './MetricSnapshotCard';

interface Props {
  obsStatus: ObservabilityStatus | null;
  onAskLory: (prompt: string, workload?: string) => void;
}

const OP_WORDS: Record<string, string> = {
  lt: 'below',
  lte: 'at or below',
  gt: 'above',
  gte: 'at or above',
  eq: 'equal to',
  ne: 'not equal to',
};

const PRESETS: { label: string; title: string; query: string; unit: string; op: CheckAssertion['op']; value: number; panel: number; priority: 'critical' | 'high' | 'medium' | 'low' }[] = [
  {
    label: 'CPU peak',
    title: 'Peak pod CPU usage',
    query: 'sum by (pod) (rate(container_cpu_usage_seconds_total{namespace="boutique",container!="",container!="POD"}[1m]))',
    unit: 'cores',
    op: 'lt',
    value: 0.08,
    panel: 5,
    priority: 'high',
  },
  {
    label: 'Memory peak',
    title: 'Peak pod memory working set',
    query: 'sum by (pod) (container_memory_working_set_bytes{namespace="boutique",container!="",container!="POD"}) / 1024 / 1024',
    unit: 'MiB',
    op: 'lt',
    value: 120,
    panel: 6,
    priority: 'high',
  },
  {
    label: 'Restarts (15m)',
    title: 'Pod restarts in last 15m',
    query: 'sum(increase(kube_pod_container_status_restarts_total{namespace="boutique"}[15m])) or vector(0)',
    unit: 'restarts',
    op: 'eq',
    value: 0,
    panel: 7,
    priority: 'high',
  },
  {
    label: 'Network RX',
    title: 'Peak pod network receive rate',
    query: 'sum by (pod) (rate(container_network_receive_bytes_total{namespace="boutique"}[1m]))',
    unit: 'B/s',
    op: 'lt',
    value: 500000,
    panel: 8,
    priority: 'medium',
  },
];

function fmtVal(n: number, unit?: string): string {
  const num =
    Math.abs(n - Math.round(n)) < 1e-4
      ? n.toFixed(0)
      : (Math.abs(n) < 1 ? n.toFixed(3) : n.toFixed(2)).replace(/0+$/, '').replace(/\.$/, '');
  return unit ? `${num} ${unit}` : num;
}

function describeAssertion(a: CheckAssertion, unit?: string): string {
  const verb = OP_WORDS[a.op] ?? a.op;
  return `Expect ${verb} ${fmtVal(a.value, unit)}`;
}

function relativeTime(iso?: string): string {
  if (!iso) return 'never run';
  const diff = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diff < 5) return 'just now';
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  return `${Math.floor(diff / 3600)}h ago`;
}

function Sparkline({ samples, threshold }: { samples?: CheckSample[]; threshold: number }) {
  if (!samples || samples.length < 2) {
    return <span className="font-mono text-[10px] text-[#4e525b]">—</span>;
  }
  const w = 72;
  const h = 20;
  const vals = samples.map((s) => s.value);
  const min = Math.min(...vals, threshold);
  const max = Math.max(...vals, threshold);
  const span = max - min || 1;
  const toX = (i: number) => (i / (samples.length - 1)) * w;
  const toY = (v: number) => h - 2 - ((v - min) / span) * (h - 4);
  const path = samples.map((s, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(s.value).toFixed(1)}`).join(' ');
  const last = samples[samples.length - 1];
  const color = last.status === 'fail' ? '#f43f5e' : last.status === 'pass' ? '#27a644' : '#f59e0b';
  const ty = toY(threshold);
  return (
    <svg width={w} height={h} className="shrink-0 overflow-visible" aria-hidden="true">
      <line x1={0} y1={ty} x2={w} y2={ty} stroke="#343742" strokeDasharray="2 2" strokeWidth={1} />
      <path d={path} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" />
      <circle cx={toX(samples.length - 1)} cy={toY(last.value)} r={2} fill={color} />
    </svg>
  );
}

function guessService(label?: string): string | undefined {
  if (!label) return undefined;
  const cleaned = label.replace(/-[a-z0-9]{8,10}-[a-z0-9]{5}$/, '').replace(/-[a-f0-9]+$/, '');
  return cleaned || undefined;
}

export function ChecksPage({ obsStatus, onAskLory }: Props) {
  const [checks, setChecks] = useState<HealthCheck[]>([]);
  const [promConfigured, setPromConfigured] = useState(true);
  const [runningAll, setRunningAll] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<Record<string, MetricSnapshot>>({});
  const [snapLoading, setSnapLoading] = useState<Record<string, boolean>>({});
  const [snapError, setSnapError] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<'all' | 'fail' | 'pass' | 'paused'>('all');
  const [showAdd, setShowAdd] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hookStats, setHookStats] = useState<GrafanaWebhookStats | null>(null);
  const [copiedHook, setCopiedHook] = useState(false);

  // Add Monitor form
  const [title, setTitle] = useState('');
  const [query, setQuery] = useState('');
  const [unit, setUnit] = useState('');
  const [op, setOp] = useState<CheckAssertion['op']>('lt');
  const [threshold, setThreshold] = useState('0.08');
  const [priority, setPriority] = useState<'critical' | 'high' | 'medium' | 'low'>('high');
  const [panelId, setPanelId] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [res, ws] = await Promise.all([
        api.listChecks(),
        api.getGrafanaWebhookStats().catch(() => null),
      ]);
      setChecks(res.checks ?? []);
      setPromConfigured(res.prometheus_configured);
      if (ws) setHookStats(ws);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load monitors');
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 30000);
    return () => clearInterval(t);
  }, [load]);

  const counts = useMemo(() => {
    let pass = 0;
    let fail = 0;
    let paused = 0;
    for (const c of checks) {
      if (c.paused) paused++;
      else if (c.last_status === 'fail') fail++;
      else if (c.last_status === 'pass') pass++;
    }
    return { pass, fail, paused, total: checks.length };
  }, [checks]);

  const visible = useMemo(() => {
    return checks.filter((c) => {
      if (filter === 'paused') return c.paused;
      if (filter === 'fail') return !c.paused && c.last_status === 'fail';
      if (filter === 'pass') return !c.paused && c.last_status === 'pass';
      return true;
    });
  }, [checks, filter]);

  const handleRunAll = async () => {
    setRunningAll(true);
    setError(null);
    try {
      const res = await api.runAllChecks();
      setChecks(res.checks ?? []);
      setPromConfigured(res.prometheus_configured);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run monitors');
    } finally {
      setRunningAll(false);
    }
  };

  const handleRunOne = async (id: string) => {
    setRunningId(id);
    try {
      const updated = await api.runCheck(id);
      setChecks((prev) => prev.map((c) => (c.id === id ? updated : c)));
    } finally {
      setRunningId(null);
    }
  };

  const handleToggleChart = async (chk: HealthCheck) => {
    if (expandedId === chk.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(chk.id);
    setSnapLoading((p) => ({ ...p, [chk.id]: true }));
    setSnapError((p) => ({ ...p, [chk.id]: '' }));
    try {
      const snap = await api.captureMetricSnapshot({
        query: chk.query,
        title: chk.title,
        description: describeAssertion(chk.assertion, chk.unit),
        unit: chk.unit,
        window_minutes: 30,
      });
      setSnapshots((p) => ({ ...p, [chk.id]: snap }));
    } catch (err) {
      setSnapError((p) => ({ ...p, [chk.id]: err instanceof Error ? err.message : 'Snapshot failed' }));
    } finally {
      setSnapLoading((p) => ({ ...p, [chk.id]: false }));
    }
  };

  const handleTogglePause = async (chk: HealthCheck) => {
    const updated = await api.toggleCheck(chk.id, !chk.paused);
    setChecks((prev) => prev.map((c) => (c.id === chk.id ? updated : c)));
  };

  const handleDelete = async (id: string) => {
    await api.deleteCheck(id);
    setChecks((prev) => prev.filter((c) => c.id !== id));
    if (expandedId === id) setExpandedId(null);
  };

  const handleCreate = async () => {
    const num = Number(threshold);
    if (!title.trim() || !query.trim() || !Number.isFinite(num)) return;
    setSaving(true);
    try {
      const created = await api.addCheck({
        title: title.trim(),
        query: query.trim(),
        unit: unit.trim() || undefined,
        priority,
        panel_id: panelId.trim() ? Number(panelId) || undefined : undefined,
        assertion: { op, value: num },
        interval_seconds: 30,
      });
      setChecks((prev) => [created, ...prev]);
      setShowAdd(false);
      setTitle('');
      setQuery('');
      setUnit('');
      setPanelId('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save monitor');
    } finally {
      setSaving(false);
    }
  };

  const panelUrl = (chk: HealthCheck): string | null => {
    if (!chk.panel_id) return null;
    const base = obsStatus?.default_dashboard_url;
    if (base) return `${base}${base.includes('?') ? '&' : '?'}viewPanel=${chk.panel_id}`;
    if (obsStatus?.grafana_url && chk.dashboard_uid) {
      return `${obsStatus.grafana_url}/d/${chk.dashboard_uid}/${chk.dashboard_uid}?viewPanel=${chk.panel_id}`;
    }
    return null;
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#f7f8f8]">Live Monitors</h1>
          <p className="mt-1 text-xs text-[#8a8f98]">
            Plain-English health assertions continuously evaluated against Prometheus every 30s. Failing checks link straight to Grafana and Lory.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void handleRunAll()}
            disabled={runningAll}
            className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${runningAll ? 'animate-spin' : ''}`} />
            {runningAll ? 'Evaluating…' : 'Run All Now'}
          </button>
          <button
            onClick={() => setShowAdd(true)}
            className="linear-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5" /> Add Monitor
          </button>
        </div>
      </div>

      {/* Aurora-style Grafana Alert Webhook & Weighted Correlator */}
      <div className="rounded-[12px] border border-[#23252a] bg-[#0c0d10] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Webhook className="h-4 w-4 text-[#828fff]" />
            <span className="text-xs font-semibold text-[#f7f8f8]">Grafana Alert Webhook &amp; Correlator</span>
            <span className="rounded-full border border-[#23252a] bg-[#141519] px-2 py-0.5 font-mono text-[10px] text-[#8a8f98]">
              0.5 topo + 0.3 time + 0.2 sim ≥ 0.6
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              const url = hookStats?.webhook_url || 'http://127.0.0.1:8080/api/webhooks/grafana';
              const curl = `curl -X POST ${url} -H "Content-Type: application/json" -d '{"status":"firing","alerts":[{"status":"firing","labels":{"alertname":"BoutiqueDeploymentUnavailable","namespace":"boutique","deployment":"checkoutservice","severity":"critical"}}]}'`;
              void navigator.clipboard.writeText(curl);
              setCopiedHook(true);
              setTimeout(() => setCopiedHook(false), 1600);
            }}
            className="inline-flex items-center gap-1 rounded-[6px] border border-[#23252a] bg-[#141519] px-2.5 py-1 font-mono text-[10px] text-[#d0d6e0] hover:border-[#5e6ad2]"
          >
            {copiedHook ? <Check className="h-3 w-3 text-[#27a644]" /> : <Copy className="h-3 w-3" />}
            {copiedHook ? 'Copied curl' : 'Copy webhook curl'}
          </button>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px] text-[#8a8f98]">
          <code className="rounded bg-[#141519] px-2 py-0.5 text-[10px] text-[#c5cbff]">
            POST {hookStats?.webhook_url || 'http://127.0.0.1:8080/api/webhooks/grafana'}
          </code>
          <span>Received <strong className="font-mono text-[#f7f8f8]">{hookStats?.received ?? 0}</strong></span>
          <span>Opened <strong className="font-mono text-[#f7f8f8]">{hookStats?.opened ?? 0}</strong></span>
          <span>Correlated <strong className="font-mono text-[#7ce39c]">{hookStats?.correlated ?? 0}</strong></span>
          <span>Auto-resolved <strong className="font-mono text-[#7ce39c]">{hookStats?.resolved ?? 0}</strong></span>
          <span>LLM calls saved <strong className="font-mono text-[#828fff]">{hookStats?.llm_skipped ?? 0}</strong></span>
        </div>
        {hookStats && hookStats.events.length > 0 && (
          <div className="mt-3 space-y-1 border-t border-[#1e2026] pt-2.5">
            {hookStats.events.slice(0, 4).map((ev, idx) => (
              <div key={`${ev.fingerprint}-${idx}`} className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-[#aeb7c9]">
                <span className={`rounded px-1.5 py-0.5 uppercase ${
                  ev.action === 'correlated'
                    ? 'bg-[#5e6ad2]/15 text-[#9cb0ff]'
                    : ev.action === 'auto_resolved'
                      ? 'bg-[#27a644]/15 text-[#7ce39c]'
                      : 'bg-rose-500/15 text-rose-300'
                }`}>
                  {ev.action}
                </span>
                <span className="text-[#f7f8f8]">{ev.workload}</span>
                <span>{ev.alert_name}</span>
                <span className="text-[#62666d]">fp:{ev.fingerprint}</span>
                {ev.score !== undefined && ev.score > 0 && <span className="text-[#9cb0ff]">score={ev.score.toFixed(2)} ({ev.breakdown})</span>}
                {ev.llm_skipped && <span className="text-[#7ce39c]">LLM skipped</span>}
              </div>
            ))}
          </div>
        )}
      </div>

      {!promConfigured && (
        <div className="rounded-[10px] border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          Prometheus is not configured yet. Connect Prometheus in <strong>Connectors → Grafana &amp; Prometheus</strong> to evaluate monitors live.
        </div>
      )}

      {error && (
        <div className="rounded-[10px] border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Filter pills backed strictly by real counts */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {([
          ['all', `All (${counts.total})`],
          ['fail', `Failing (${counts.fail})`],
          ['pass', `Passing (${counts.pass})`],
          ['paused', `Paused (${counts.paused})`],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setFilter(key)}
            className={`rounded-full border px-3 py-1 font-medium transition ${
              filter === key
                ? key === 'fail' && counts.fail > 0
                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                  : 'border-[#34343a] bg-[#18191a] text-[#f7f8f8]'
                : 'border-[#23252a] bg-[#0f1011] text-[#8a8f98] hover:text-[#d0d6e0]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Monitors List */}
      <div className="linear-panel divide-y divide-[#1f2127] overflow-hidden">
        {visible.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#62666d]">
            <Activity className="mx-auto mb-2 h-5 w-5 text-[#4e525b]" />
            No monitors match this filter.
          </div>
        ) : (
          visible.map((chk) => {
            const isFail = !chk.paused && chk.last_status === 'fail';
            const isPass = !chk.paused && chk.last_status === 'pass';
            const isErr = !chk.paused && chk.last_status === 'error';
            const dot = chk.paused
              ? 'bg-[#62666d]'
              : isFail
                ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.6)]'
                : isPass
                  ? 'bg-[#27a644]'
                  : isErr
                    ? 'bg-amber-400'
                    : 'bg-[#4e525b]';
            const gUrl = panelUrl(chk);
            const open = expandedId === chk.id;
            const svc = guessService(chk.last_label);

            return (
              <div key={chk.id} className={`transition ${isFail ? 'bg-rose-500/[0.04]' : ''}`}>
                <div className="flex flex-wrap items-center gap-3 px-4 py-3.5">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />

                  <div className="min-w-[220px] flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-medium text-[#f7f8f8]">{chk.title}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                          chk.priority === 'critical'
                            ? 'bg-rose-500/15 text-rose-300'
                            : chk.priority === 'high'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-[#1a1c22] text-[#8a8f98]'
                        }`}
                      >
                        {chk.priority}
                      </span>
                      <span
                        title={
                          chk.state === 'proven'
                            ? 'Proven monitor: automatically opens an incident when failing'
                            : 'Silent monitor: records telemetry without waking AI'
                        }
                        className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-medium uppercase ${
                          chk.state === 'proven'
                            ? 'border-[#27a644]/35 bg-[#27a644]/10 text-[#7ce39c]'
                            : 'border-[#2b2e36] bg-[#141519] text-[#8a8f98]'
                        }`}
                      >
                        {chk.state === 'proven' ? 'proven' : 'silent'}
                      </span>
                      {chk.paused && (
                        <span className="rounded bg-[#1a1c22] px-1.5 py-0.5 text-[10px] text-[#8a8f98]">paused</span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#8a8f98]">
                      <span>{describeAssertion(chk.assertion, chk.unit)}</span>
                      <span className="text-[#4e525b]">·</span>
                      <span className={isFail ? 'font-mono text-rose-300' : isPass ? 'font-mono text-[#7ce39c]' : 'font-mono text-[#8a8f98]'}>
                        {chk.last_value !== undefined ? fmtVal(chk.last_value, chk.unit) : chk.last_error || 'pending'}
                      </span>
                      {chk.last_label && (
                        <>
                          <span className="text-[#4e525b]">on</span>
                          <code className="text-[#d0d6e0]">{chk.last_label}</code>
                        </>
                      )}
                      <span className="text-[#4e525b]">·</span>
                      <span className="text-[#62666d]">{relativeTime(chk.last_run_at)}</span>
                      {chk.run_count > 0 && (
                        <span className="text-[#4e525b]">
                          ({chk.fail_count}/{chk.run_count} failed)
                        </span>
                      )}
                    </div>
                  </div>

                  <Sparkline samples={chk.history} threshold={chk.assertion.value} />

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={() => void handleRunOne(chk.id)}
                      disabled={runningId === chk.id}
                      title="Evaluate now"
                      className="rounded-[6px] border border-[#23252a] bg-[#0f1011] px-2 py-1 text-[11px] text-[#d0d6e0] transition hover:border-[#34343a] disabled:opacity-50"
                    >
                      {runningId === chk.id ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Run'}
                    </button>
                    <button
                      onClick={() => void handleToggleChart(chk)}
                      className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 text-[11px] transition ${
                        open
                          ? 'border-[#5e6ad2] bg-[#5e6ad2]/15 text-[#c5cbff]'
                          : 'border-[#23252a] bg-[#0f1011] text-[#d0d6e0] hover:border-[#34343a]'
                      }`}
                    >
                      <LineChart className="h-3 w-3" /> Chart
                    </button>
                    {gUrl && (
                      <a
                        href={gUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-[6px] border border-[#23252a] bg-[#0f1011] px-2 py-1 text-[11px] text-[#8a8f98] transition hover:border-[#34343a] hover:text-[#f7f8f8]"
                      >
                        Panel #{chk.panel_id} <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    )}
                    <button
                      onClick={() =>
                        onAskLory(
                          `Investigate live monitor "${chk.title}" (${chk.last_status ?? 'pending'}). ${chk.last_observed ?? ''} Query: ${chk.query}. Check active chaos faults, Prometheus alerts, and capture a metric snapshot.`,
                          svc,
                        )
                      }
                      className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 text-[11px] transition ${
                        isFail
                          ? 'border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                          : 'border-[#23252a] bg-[#0f1011] text-[#828fff] hover:border-[#5e6ad2]/50'
                      }`}
                    >
                      <Sparkles className="h-3 w-3" /> Ask Lory
                    </button>
                    <button
                      onClick={() => void handleTogglePause(chk)}
                      title={chk.paused ? 'Resume monitor' : 'Pause monitor'}
                      className="rounded-[6px] border border-[#23252a] bg-[#0f1011] p-1 text-[#8a8f98] transition hover:text-[#f7f8f8]"
                    >
                      {chk.paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                    </button>
                    <button
                      onClick={() => void handleDelete(chk.id)}
                      title="Delete monitor"
                      className="rounded-[6px] border border-[#23252a] bg-[#0f1011] p-1 text-[#8a8f98] transition hover:border-rose-500/40 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {open && (
                  <div className="border-t border-[#1f2127] bg-[#0a0b0d] px-4 py-3">
                    {snapLoading[chk.id] ? (
                      <div className="flex items-center gap-2 py-4 text-xs text-[#8a8f98]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading live Prometheus snapshot…
                      </div>
                    ) : snapError[chk.id] ? (
                      <div className="text-xs text-rose-300">{snapError[chk.id]}</div>
                    ) : snapshots[chk.id] ? (
                      <MetricSnapshotCard snapshot={snapshots[chk.id]} compact />
                    ) : null}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Add Monitor Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="linear-panel w-full max-w-xl p-6">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#f7f8f8]">Add Live Monitor</h3>
              <button onClick={() => setShowAdd(false)} className="text-[#8a8f98] hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setTitle(p.title);
                    setQuery(p.query);
                    setUnit(p.unit);
                    setOp(p.op);
                    setThreshold(String(p.value));
                    setPanelId(String(p.panel));
                    setPriority(p.priority);
                  }}
                  className="rounded-full border border-[#23252a] bg-[#141516] px-2.5 py-1 text-[11px] text-[#828fff] hover:border-[#5e6ad2]"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-[#8a8f98]">Title</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Peak pod CPU usage"
                  className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#8a8f98]">PromQL Query</label>
                <textarea
                  rows={2}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder='sum by (pod) (rate(container_cpu_usage_seconds_total{namespace="boutique"}[1m]))'
                  className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] p-2.5 font-mono text-[11px] text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[#8a8f98]">Condition</label>
                  <select
                    value={op}
                    onChange={(e) => setOp(e.target.value)}
                    className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-2.5 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                  >
                    <option value="lt">below (&lt;)</option>
                    <option value="lte">at/below (&lt;=)</option>
                    <option value="eq">equal (==)</option>
                    <option value="gt">above (&gt;)</option>
                    <option value="gte">at/above (&gt;=)</option>
                    <option value="ne">not equal (!=)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[#8a8f98]">Threshold</label>
                  <input
                    value={threshold}
                    onChange={(e) => setThreshold(e.target.value)}
                    type="number"
                    step="any"
                    className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[#8a8f98]">Unit</label>
                  <input
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="cores / MiB"
                    className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[#8a8f98]">Grafana Panel</label>
                  <input
                    value={panelId}
                    onChange={(e) => setPanelId(e.target.value)}
                    placeholder="5"
                    className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[#8a8f98]">Priority</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as 'critical' | 'high' | 'medium' | 'low')}
                  className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                >
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setShowAdd(false)} className="linear-btn-secondary px-3.5 py-2 text-xs">
                Cancel
              </button>
              <button
                disabled={saving || !title.trim() || !query.trim()}
                onClick={() => void handleCreate()}
                className="linear-btn-primary px-4 py-2 text-xs disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save & Evaluate'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
