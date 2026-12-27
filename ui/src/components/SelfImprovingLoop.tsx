import { useMemo, useState, type ReactNode } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  BookOpen,
  ChevronDown,
  CornerDownLeft,
  ExternalLink,
  GitPullRequest,
  Play,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Zap,
  RefreshCw,
} from 'lucide-react';
import { api } from '../api';
import type {
  AuditEntry,
  CatalogEntryView,
  IncidentRecord,
  ObservabilityStatus,
  RunbookEntry,
} from '../types';

export interface SelfImprovingLoopProps {
  entries: CatalogEntryView[];
  incidents?: IncidentRecord[];
  auditLog?: AuditEntry[];
  runbooks?: RunbookEntry[];
  obsStatus?: ObservabilityStatus | null;
  onAskLory?: (prompt: string, workload?: string) => void;
  onNavigate?: (tab: 'investigations' | 'runbooks' | 'faults' | 'slack_prs') => void;
}

type StageId = 'triggered' | 'evidence' | 'verified' | 'pr' | 'recall';

function isObservabilityStep(step: { tool: string; output?: string }): boolean {
  const tool = (step.tool || '').toLowerCase();
  if (tool.startsWith('prometheus_') || tool.startsWith('grafana_') || tool.includes('metric_snapshot')) {
    return true;
  }
  const out = step.output || '';
  return out.includes('"kind":"metric_snapshot"') || out.includes('"kind": "metric_snapshot"');
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return `${Math.round(n)}`;
}

function totalTokens(inc: IncidentRecord): number {
  return (inc.usage?.input_tokens ?? 0) + (inc.usage?.output_tokens ?? 0);
}

function formatDeltaPct(base: number, current: number): string | null {
  if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(current)) return null;
  const pct = Math.round(((base - current) / base) * 100);
  if (pct === 0) return '0%';
  return pct > 0 ? `-${pct}%` : `+${Math.abs(pct)}%`;
}

export function SelfImprovingLoop({
  entries,
  incidents = [],
  auditLog = [],
  runbooks,
  obsStatus = null,
  onAskLory,
  onNavigate,
}: SelfImprovingLoopProps) {
  const [selectedStage, setSelectedStage] = useState<StageId | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const handleSyncMergedPRs = async () => {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await api.syncLearningLoop();
      setSyncMsg(`Synced ${res.synced} new · ${res.total_catalog_entries} KB entries`);
      window.location.reload();
    } catch (err) {
      setSyncMsg(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const metrics = useMemo(() => {
    const obsIncidents = incidents.filter((inc) => inc.steps.some(isObservabilityStep));
    const promSteps = incidents.reduce(
      (sum, inc) => sum + inc.steps.filter((s) => (s.tool || '').toLowerCase().startsWith('prometheus_')).length,
      0,
    );
    const grafanaSteps = incidents.reduce(
      (sum, inc) => sum + inc.steps.filter((s) => (s.tool || '').toLowerCase().startsWith('grafana_')).length,
      0,
    );
    const snapshotSteps = incidents.reduce(
      (sum, inc) =>
        sum +
        inc.steps.filter(
          (s) =>
            (s.tool || '').toLowerCase().includes('metric_snapshot') ||
            (s.output || '').includes('"kind":"metric_snapshot"') ||
            (s.output || '').includes('"kind": "metric_snapshot"'),
        ).length,
      0,
    );

    const confirmed = incidents.filter((i) => i.diagnosis_review?.status === 'confirmed');
    const corrected = incidents.filter((i) => i.diagnosis_review?.status === 'corrected');
    const humanVerified = confirmed.length + corrected.length;

    const withPr = incidents.filter((i) => Boolean(i.pull_request));
    const openPrs = withPr.filter((i) => i.pull_request?.state === 'open').length;
    const mergedPrs = withPr.filter((i) => i.pull_request?.state === 'merged').length;
    const closedPrs = withPr.filter((i) => i.pull_request?.state === 'closed').length;

    const recalled = incidents.filter((i) => i.recalled);
    const recalledCompleted = recalled.filter((i) => i.status === 'completed');
    const fullCompleted = incidents.filter((i) => !i.recalled && i.status === 'completed');

    const avg = (list: IncidentRecord[], fn: (inc: IncidentRecord) => number) =>
      list.length === 0 ? 0 : list.reduce((s, item) => s + fn(item), 0) / list.length;

    const fullAvgMs = avg(fullCompleted, (i) => i.duration_ms);
    const fullAvgTokens = avg(fullCompleted, totalTokens);
    const fullAvgCalls = avg(fullCompleted, (i) => i.usage?.model_calls ?? 0);

    const recallAvgMs = avg(recalledCompleted, (i) => i.duration_ms);
    const recallAvgTokens = avg(recalledCompleted, totalTokens);
    const recallAvgCalls = avg(recalledCompleted, (i) => i.usage?.model_calls ?? 0);

    const totalCatalogRecalls = entries.reduce((s, e) => s + (e.recalls ?? 0), 0);
    const totalCatalogResolved = entries.reduce((s, e) => s + (e.resolved ?? 0), 0);
    const avgTrust =
      entries.length === 0 ? null : entries.reduce((s, e) => s + (e.trust_factor ?? 0), 0) / entries.length;

    const runbookUses = runbooks ? runbooks.reduce((s, r) => s + (r.uses ?? 0), 0) : null;

    const completedCount = incidents.filter((i) => i.status === 'completed').length;
    const investigatingCount = incidents.filter((i) => i.status === 'investigating').length;
    const failedCount = incidents.filter((i) => i.status === 'failed').length;

    const promConnected = Boolean(obsStatus?.prometheus_reachable);
    const grafanaConnected = Boolean(obsStatus?.grafana_reachable);

    return {
      obsIncidents,
      promSteps,
      grafanaSteps,
      snapshotSteps,
      confirmedCount: confirmed.length,
      correctedCount: corrected.length,
      humanVerified,
      withPr,
      openPrs,
      mergedPrs,
      closedPrs,
      recalled,
      recalledCompleted,
      fullCompleted,
      fullAvgMs,
      fullAvgTokens,
      fullAvgCalls,
      recallAvgMs,
      recallAvgTokens,
      recallAvgCalls,
      totalCatalogRecalls,
      totalCatalogResolved,
      avgTrust,
      runbookUses,
      completedCount,
      investigatingCount,
      failedCount,
      promConnected,
      grafanaConnected,
      obsConnected: promConnected || grafanaConnected,
    };
  }, [entries, incidents, obsStatus, runbooks]);

  const stages: Array<{
    id: StageId;
    index: number;
    label: string;
    value: string;
    sub: string;
    icon: typeof Activity;
    active: boolean;
    liveDot?: boolean;
    liveTitle?: string;
    detail: ReactNode;
    navTab?: 'investigations' | 'runbooks' | 'faults' | 'slack_prs';
    navLabel?: string;
  }> = [
    {
      id: 'triggered',
      index: 1,
      label: 'Incident Triggered',
      value: String(incidents.length),
      sub:
        incidents.length === 0
          ? 'No alerts run yet'
          : `${metrics.completedCount} done · ${metrics.investigatingCount} active`,
      icon: Activity,
      active: incidents.length > 0,
      navTab: 'investigations',
      navLabel: 'Open Investigations',
      detail: (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#8a8f98]">
          <span>
            Completed: <strong className="font-mono text-[#f7f8f8]">{metrics.completedCount}</strong>
          </span>
          <span>
            Investigating: <strong className="font-mono text-[#f7f8f8]">{metrics.investigatingCount}</strong>
          </span>
          <span>
            Failed: <strong className="font-mono text-[#f7f8f8]">{metrics.failedCount}</strong>
          </span>
          <span>
            Audit events recorded: <strong className="font-mono text-[#f7f8f8]">{auditLog.length}</strong>
          </span>
        </div>
      ),
    },
    {
      id: 'evidence',
      index: 2,
      label: 'Grafana / Prom Evidence',
      value: String(metrics.obsIncidents.length),
      sub: obsStatus
        ? metrics.obsConnected
          ? [metrics.promConnected && 'Prom live', metrics.grafanaConnected && 'Grafana live']
              .filter(Boolean)
              .join(' · ')
          : 'Sources offline'
        : `${metrics.promSteps + metrics.grafanaSteps + metrics.snapshotSteps} metric steps`,
      icon: BarChart3,
      active: metrics.obsIncidents.length > 0 || metrics.obsConnected,
      liveDot: metrics.obsConnected,
      liveTitle: [
        metrics.promConnected ? 'Prometheus reachable' : 'Prometheus not reachable',
        metrics.grafanaConnected ? 'Grafana reachable' : 'Grafana not reachable',
      ].join(' · '),
      navTab: 'investigations',
      navLabel: 'Inspect Evidence',
      detail: (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#8a8f98]">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span>
              Incidents with metric evidence:{' '}
              <strong className="font-mono text-[#f7f8f8]">
                {metrics.obsIncidents.length}/{incidents.length}
              </strong>
            </span>
            <span>
              Prom queries: <strong className="font-mono text-[#f7f8f8]">{metrics.promSteps}</strong>
            </span>
            <span>
              Grafana calls: <strong className="font-mono text-[#f7f8f8]">{metrics.grafanaSteps}</strong>
            </span>
            <span>
              Snapshots: <strong className="font-mono text-[#f7f8f8]">{metrics.snapshotSteps}</strong>
            </span>
            {obsStatus && (
              <span>
                Firing alerts:{' '}
                <strong className="font-mono text-[#f7f8f8]">{obsStatus.prometheus_firing}</strong>
              </span>
            )}
          </div>
          {obsStatus?.default_dashboard_url && (
            <a
              href={obsStatus.default_dashboard_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#23252a] bg-[#0f1011] px-2.5 py-1 text-[11px] font-medium text-[#828fff] transition-colors hover:border-[#34343a] hover:text-[#f7f8f8]"
            >
              Open Grafana
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      ),
    },
    {
      id: 'verified',
      index: 3,
      label: 'Human Verified',
      value: String(metrics.humanVerified),
      sub:
        metrics.humanVerified === 0
          ? '0 confirmed · 0 corrected'
          : `${metrics.confirmedCount} confirmed · ${metrics.correctedCount} corrected`,
      icon: UserCheck,
      active: metrics.humanVerified > 0,
      navTab: 'investigations',
      navLabel: 'Review Diagnoses',
      detail: (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#8a8f98]">
          <span>
            Confirmed: <strong className="font-mono text-[#27a644]">{metrics.confirmedCount}</strong>
          </span>
          <span>
            Corrected: <strong className="font-mono text-[#828fff]">{metrics.correctedCount}</strong>
          </span>
          <span>
            Pending review:{' '}
            <strong className="font-mono text-[#f7f8f8]">
              {incidents.filter((i) => !i.diagnosis_review || i.diagnosis_review.status === 'pending').length}
            </strong>
          </span>
          <span>
            Rejected:{' '}
            <strong className="font-mono text-[#f7f8f8]">
              {incidents.filter((i) => i.diagnosis_review?.status === 'rejected').length}
            </strong>
          </span>
        </div>
      ),
    },
    {
      id: 'pr',
      index: 4,
      label: 'OKF KB PR Curated',
      value: String(metrics.withPr.length),
      sub: `${metrics.openPrs} open · ${metrics.mergedPrs} merged`,
      icon: GitPullRequest,
      active: metrics.withPr.length > 0,
      navTab: 'slack_prs',
      navLabel: 'Open Slack & PRs',
      detail: (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#8a8f98]">
          <span>
            Open PRs: <strong className="font-mono text-[#828fff]">{metrics.openPrs}</strong>
          </span>
          <span>
            Merged PRs: <strong className="font-mono text-[#27a644]">{metrics.mergedPrs}</strong>
          </span>
          {metrics.closedPrs > 0 && (
            <span>
              Closed PRs: <strong className="font-mono text-[#f7f8f8]">{metrics.closedPrs}</strong>
            </span>
          )}
          <span>
            Threatcheck passed:{' '}
            <strong className="font-mono text-[#f7f8f8]">
              {metrics.withPr.filter((i) => i.pull_request?.threatcheck_passed).length}/{metrics.withPr.length}
            </strong>
          </span>
        </div>
      ),
    },
    {
      id: 'recall',
      index: 5,
      label: 'Instant Recall',
      value: String(metrics.recalled.length),
      sub: `${entries.length} indexed ${entries.length === 1 ? 'entry' : 'entries'}`,
      icon: Zap,
      active: metrics.recalled.length > 0 || entries.length > 0,
      navTab: 'investigations',
      navLabel: 'View Recalls',
      detail: (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#8a8f98]">
          <span>
            Recalled incidents: <strong className="font-mono text-[#27a644]">{metrics.recalled.length}</strong>
          </span>
          <span>
            Indexed KB entries: <strong className="font-mono text-[#f7f8f8]">{entries.length}</strong>
          </span>
          <span>
            Total catalog recalls:{' '}
            <strong className="font-mono text-[#f7f8f8]">{metrics.totalCatalogRecalls}</strong>
          </span>
          <span>
            Avg trust factor:{' '}
            <strong className="font-mono text-[#f7f8f8]">
              {metrics.avgTrust === null ? '—' : metrics.avgTrust.toFixed(2)}
            </strong>
          </span>
        </div>
      ),
    },
  ];

  const isEmpty = incidents.length === 0 && entries.length === 0;
  const activeStage = stages.find((s) => s.id === selectedStage) ?? null;

  const durationDelta =
    metrics.fullCompleted.length > 0 && metrics.recalledCompleted.length > 0
      ? formatDeltaPct(metrics.fullAvgMs, metrics.recallAvgMs)
      : null;
  const tokenDelta =
    metrics.fullCompleted.length > 0 && metrics.recalledCompleted.length > 0
      ? formatDeltaPct(metrics.fullAvgTokens, metrics.recallAvgTokens)
      : null;

  return (
    <section className="linear-panel p-5" aria-label="Self-improving incident loop">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#5e6ad2]" />
            <h2 className="text-sm font-medium text-[#f7f8f8]">Self-Improving Loop</h2>
            <span className="rounded-full border border-[#23252a] bg-[#141516] px-2 py-0.5 text-[10px] font-medium text-[#8a8f98]">
              Live data only
            </span>
          </div>
          <p className="mt-1 text-xs text-[#8a8f98]">
            Verified incidents become curated OKF pull requests. Once merged, matching future alerts short-circuit via
            Instant Recall.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8a8f98]">
          <button
            type="button"
            onClick={() => void handleSyncMergedPRs()}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#5e6ad2]/40 bg-[#5e6ad2]/15 px-2.5 py-1 text-[11px] font-medium text-[#c5cbff] transition hover:bg-[#5e6ad2]/25 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing…' : 'Sync merged PRs'}
          </button>
          {syncMsg && <span className="font-mono text-[10px] text-[#7ce39c]">{syncMsg}</span>}
          {obsStatus && (
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-[#23252a] bg-[#141516] px-2.5 py-1"
              title={`Checked ${obsStatus.checked_at}`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  metrics.obsConnected ? 'bg-[#27a644]' : 'bg-[#62666d]'
                }`}
              />
              {metrics.obsConnected ? 'Observability live' : 'Observability offline'}
            </span>
          )}
          <span className="inline-flex items-center gap-1 text-[#62666d]">
            <CornerDownLeft className="h-3 w-3 text-[#5e6ad2]" />
            Closed feedback loop
          </span>
        </div>
      </div>

      {/* 5-Stage Closed-Loop Flow */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
        {stages.map((stage, idx) => {
          const Icon = stage.icon;
          const isSelected = selectedStage === stage.id;
          return (
            <div key={stage.id} className="relative flex items-stretch">
              <button
                type="button"
                onClick={() => setSelectedStage((prev) => (prev === stage.id ? null : stage.id))}
                aria-expanded={isSelected}
                className={`group flex w-full flex-col justify-between rounded-[10px] border p-3.5 text-left transition-colors focus:outline-none focus:ring-1 focus:ring-[#5e6ad2] ${
                  isSelected
                    ? 'border-[#5e6ad2] bg-[#141516]'
                    : stage.active
                      ? 'border-[#23252a] bg-[#141516] hover:border-[#34343a]'
                      : 'border-[#23252a] bg-[#010102] hover:border-[#34343a]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] text-[#62666d]">0{stage.index}</span>
                    <Icon
                      className={`h-3.5 w-3.5 ${
                        stage.id === 'recall' && stage.active
                          ? 'text-[#27a644]'
                          : stage.active
                            ? 'text-[#828fff]'
                            : 'text-[#62666d]'
                      }`}
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    {stage.liveDot && (
                      <span
                        className="h-2 w-2 rounded-full bg-[#27a644]"
                        title={stage.liveTitle}
                        aria-label={stage.liveTitle}
                      />
                    )}
                    <ChevronDown
                      className={`h-3 w-3 text-[#62666d] transition-transform ${
                        isSelected ? 'rotate-180 text-[#828fff]' : 'group-hover:text-[#8a8f98]'
                      }`}
                    />
                  </div>
                </div>

                <div className="mt-2.5">
                  <div className="font-mono text-2xl font-semibold tracking-tight text-[#f7f8f8]">
                    {stage.value}
                  </div>
                  <div className="mt-0.5 text-xs font-medium text-[#d0d6e0]">{stage.label}</div>
                  <div className="mt-1 truncate text-[11px] text-[#8a8f98]" title={stage.sub}>
                    {stage.sub}
                  </div>
                </div>
              </button>

              {idx < stages.length - 1 && (
                <div
                  className="pointer-events-none absolute -right-[15px] top-1/2 z-10 hidden -translate-y-1/2 items-center justify-center lg:flex"
                  aria-hidden="true"
                >
                  <span className="flex h-5 w-5 items-center justify-center rounded-full border border-[#23252a] bg-[#0f1011] text-[#62666d]">
                    <ArrowRight className="h-3 w-3" />
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Expandable Stage Breakdown */}
      {activeStage && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#23252a] bg-[#010102] px-3.5 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="mb-1 text-[11px] font-medium text-[#d0d6e0]">
              Stage 0{activeStage.index} · {activeStage.label}
            </div>
            {activeStage.detail}
          </div>
          {onNavigate && activeStage.navTab && (
            <button
              type="button"
              onClick={() => onNavigate(activeStage.navTab!)}
              className="shrink-0 inline-flex items-center gap-1.5 rounded-[6px] border border-[#23252a] bg-[#141516] px-2.5 py-1.5 text-[11px] font-medium text-[#f7f8f8] transition-colors hover:border-[#34343a] hover:text-[#828fff]"
            >
              {activeStage.navLabel}
              <ArrowRight className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {/* Real Recall Economics & Trust Card + Optional Empty-State CTAs */}
      <div className="mt-4 grid gap-3 lg:grid-cols-3">
        {/* Recall vs Full Economics */}
        <div className="linear-inset p-3.5 lg:col-span-2">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5 text-[#27a644]" />
              <span className="text-xs font-medium text-[#f7f8f8]">Recall Economics (Measured)</span>
            </div>
            <span className="font-mono text-[11px] text-[#8a8f98]">
              {metrics.fullCompleted.length} full · {metrics.recalledCompleted.length} recalled completed
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {/* Full Investigations */}
            <div className="rounded-[8px] border border-[#23252a] bg-[#0f1011] p-3">
              <div className="text-[11px] text-[#8a8f98]">Full investigations (n={metrics.fullCompleted.length})</div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <div className="text-[10px] text-[#62666d]">Avg time</div>
                  <div className="mt-0.5 font-mono font-medium text-[#f7f8f8]">
                    {metrics.fullCompleted.length > 0 ? formatDuration(metrics.fullAvgMs) : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#62666d]">Avg tokens</div>
                  <div className="mt-0.5 font-mono font-medium text-[#f7f8f8]">
                    {metrics.fullCompleted.length > 0 ? formatTokens(metrics.fullAvgTokens) : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#62666d]">Avg calls</div>
                  <div className="mt-0.5 font-mono font-medium text-[#f7f8f8]">
                    {metrics.fullCompleted.length > 0 ? metrics.fullAvgCalls.toFixed(1) : '—'}
                  </div>
                </div>
              </div>
            </div>

            {/* Instant Recall */}
            <div className="rounded-[8px] border border-[#23252a] bg-[#0f1011] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#8a8f98]">
                  Instant Recall (n={metrics.recalledCompleted.length})
                </span>
                {(durationDelta || tokenDelta) && (
                  <span className="rounded-full bg-[#27a644]/15 px-2 py-0.5 font-mono text-[10px] font-medium text-[#27a644]">
                    {durationDelta ? `${durationDelta} time` : ''}
                    {durationDelta && tokenDelta ? ' · ' : ''}
                    {tokenDelta ? `${tokenDelta} tok` : ''}
                  </span>
                )}
              </div>
              {metrics.recalledCompleted.length === 0 ? (
                <p className="mt-2 text-[11px] leading-relaxed text-[#8a8f98]">
                  Run a scenario, merge its OKF PR, and re-run it to measure real Instant Recall savings.
                </p>
              ) : (
                <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="text-[10px] text-[#62666d]">Avg time</div>
                    <div className="mt-0.5 font-mono font-medium text-[#27a644]">
                      {formatDuration(metrics.recallAvgMs)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#62666d]">Avg tokens</div>
                    <div className="mt-0.5 font-mono font-medium text-[#27a644]">
                      {formatTokens(metrics.recallAvgTokens)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#62666d]">Avg calls</div>
                    <div className="mt-0.5 font-mono font-medium text-[#27a644]">
                      {metrics.recallAvgCalls.toFixed(1)}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Trust & Runbooks Card */}
        <div className="linear-inset flex flex-col justify-between p-3.5">
          <div className="mb-2 flex items-center gap-1.5">
            <BookOpen className="h-3.5 w-3.5 text-[#5e6ad2]" />
            <span className="text-xs font-medium text-[#f7f8f8]">Catalog Trust &amp; Runbooks</span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-[8px] border border-[#23252a] bg-[#0f1011] p-2.5">
              <div className="text-[10px] text-[#62666d]">Avg KB trust</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-[#f7f8f8]">
                {metrics.avgTrust === null ? '—' : `${Math.round(Math.max(0, Math.min(1, metrics.avgTrust)) * 100)}%`}
              </div>
              <div className="mt-0.5 text-[10px] text-[#8a8f98]">
                {metrics.totalCatalogResolved} resolved
              </div>
            </div>

            {runbooks ? (
              <div className="rounded-[8px] border border-[#23252a] bg-[#0f1011] p-2.5">
                <div className="text-[10px] text-[#62666d]">Runbooks consulted</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-[#f7f8f8]">
                  {metrics.runbookUses}
                </div>
                <div className="mt-0.5 text-[10px] text-[#8a8f98]">
                  {runbooks.length} active {runbooks.length === 1 ? 'runbook' : 'runbooks'}
                </div>
              </div>
            ) : (
              <div className="rounded-[8px] border border-[#23252a] bg-[#0f1011] p-2.5">
                <div className="text-[10px] text-[#62666d]">Catalog recalls</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-[#f7f8f8]">
                  {metrics.totalCatalogRecalls}
                </div>
                <div className="mt-0.5 text-[10px] text-[#8a8f98]">
                  {entries.length} indexed
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Empty-state 1-click CTAs */}
      {isEmpty && (onNavigate || onAskLory) && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-dashed border-[#23252a] bg-[#010102] px-4 py-3">
          <p className="text-xs text-[#8a8f98]">
            The loop is ready and waiting for its first real incident. Start with a fault scenario or browse runbooks.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('faults')}
                className="linear-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
              >
                <Play className="h-3 w-3" />
                Trigger Fault Scenario
              </button>
            )}
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('runbooks')}
                className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
              >
                <BookOpen className="h-3 w-3" />
                Open Runbooks
              </button>
            )}
            {onAskLory && (
              <button
                type="button"
                onClick={() =>
                  onAskLory(
                    'Summarize the current cluster health and explain how Fulcrum will turn our first verified incident into Instant Recall knowledge.',
                  )
                }
                className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
              >
                <Sparkles className="h-3 w-3 text-[#828fff]" />
                Ask Lory
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
