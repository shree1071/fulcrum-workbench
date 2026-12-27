import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Download,
  ExternalLink,
  FileBarChart2,
  GitBranch,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type {
  BoutiqueChaosStatus,
  EvalCompareReport,
  IncidentRecord,
  MetricSnapshot,
  ObservabilityStatus,
  SystemState,
  TelemetrySnapshot,
} from '../types';
import { Markdown } from './Markdown';
import { MetricSnapshotCard } from './MetricSnapshotCard';
import { exportReportPdf } from '../pdfExport';

const PROM_PANELS = [
  {
    id: 'cpu',
    label: 'CPU',
    panelId: 5,
    title: 'Online Boutique · Pod CPU Usage',
    description: 'Rate of CPU usage per pod in the boutique namespace (Grafana panel 5).',
    query: 'sum by (pod) (rate(container_cpu_usage_seconds_total{namespace="boutique",container!="",container!="POD"}[1m]))',
    unit: 'cores',
  },
  {
    id: 'memory',
    label: 'Memory',
    panelId: 6,
    title: 'Online Boutique · Pod Memory Working Set',
    description: 'Working set memory per pod in MiB in the boutique namespace (Grafana panel 6).',
    query: 'sum by (pod) (container_memory_working_set_bytes{namespace="boutique",container!="",container!="POD"}) / 1024 / 1024',
    unit: 'MiB',
  },
  {
    id: 'restarts',
    label: 'Restarts',
    panelId: 7,
    title: 'Online Boutique · Container Restarts',
    description: 'Cumulative container restart count in the boutique namespace (Grafana panel 7).',
    query: 'sum by (container) (kube_pod_container_status_restarts_total{namespace="boutique"})',
    unit: '',
  },
  {
    id: 'network',
    label: 'Network RX',
    panelId: 8,
    title: 'Online Boutique · Network Receive Rate',
    description: 'Inbound network bytes per second per pod in the boutique namespace (Grafana panel 8).',
    query: 'sum by (pod) (rate(container_network_receive_bytes_total{namespace="boutique"}[1m]))',
    unit: 'B/s',
  },
] as const;

type PromPanelId = (typeof PROM_PANELS)[number]['id'];

interface Props {
  state: SystemState | null;
  incidents: IncidentRecord[];
  evalReport: EvalCompareReport | null;
  onRefresh: () => Promise<void>;
}

type ReportID = 'command-center' | 'incident-roi' | 'change-audit' | 'finops-gemini' | 'chaos-matrix' | 'safety-gate' | string;

interface ReportCard {
  id: ReportID;
  title: string;
  subtitle: string;
  version: string;
  tag: string;
  metricValue: string;
  metricLabel: string;
  accent: string;
  customBody?: string;
}

export function LiveReportsPage({ state, incidents, evalReport, onRefresh }: Props) {
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [chaos, setChaos] = useState<BoutiqueChaosStatus | null>(null);
  const [obs, setObs] = useState<ObservabilityStatus | null>(null);
  const [activeId, setActiveId] = useState<ReportID | null>(null);
  const [customReports, setCustomReports] = useState<ReportCard[]>([]);
  const [showBuilder, setShowBuilder] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [generating, setGenerating] = useState(false);
  const [activePanel, setActivePanel] = useState<PromPanelId | null>(null);
  const [snapshot, setSnapshot] = useState<MetricSnapshot | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  const loadLiveSources = async () => {
    const [tRes, cRes, oRes] = await Promise.allSettled([
      api.getTelemetry(),
      api.getChaosStatus(),
      api.getObservabilityStatus(),
    ]);
    if (tRes.status === 'fulfilled') setTelemetry(tRes.value);
    if (cRes.status === 'fulfilled') setChaos(cRes.value);
    if (oRes.status === 'fulfilled') setObs(oRes.value);
  };

  useEffect(() => {
    void loadLiveSources();
  }, []);

  const capturePanelSnapshot = async (panel: (typeof PROM_PANELS)[number]) => {
    setActivePanel(panel.id);
    setSnapshotLoading(true);
    setSnapshotError(null);
    try {
      const data = await api.captureMetricSnapshot({
        query: panel.query,
        title: panel.title,
        description: panel.description,
        unit: panel.unit || undefined,
        window_minutes: 30,
      });
      setSnapshot(data);
    } catch (err) {
      setSnapshot(null);
      setSnapshotError(err instanceof Error ? err.message : 'Failed to capture metric snapshot');
    } finally {
      setSnapshotLoading(false);
    }
  };

  const grafanaDashboardUrl = obs?.default_dashboard_url || obs?.grafana_url || '';
  const recalledCount = incidents.filter((i) => i.recalled).length;
  const geminiModel = state?.gemini_model || 'gemini-2.5-flash';

  const totalTokens = incidents.reduce(
    (sum, i) => sum + (i.usage?.input_tokens || 0) + (i.usage?.output_tokens || 0),
    0,
  );
  const totalCost = incidents.reduce((sum, i) => sum + (i.usage?.cost_usd || 0), 0);
  const approvedCount = incidents.reduce(
    (sum, i) => sum + i.actions.filter((a) => a.status === 'approved').length,
    0,
  );
  const blockedCount = incidents.reduce(
    (sum, i) => sum + i.actions.filter((a) => a.status === 'rejected').length,
    0,
  );

  const builtinCards: ReportCard[] = useMemo(() => {
    const svcs = telemetry?.services ?? [];
    const totalRps = svcs.reduce((a, b) => a + b.rps, 0);
    const failing = svcs.filter((s) => s.status !== 'healthy').length;
    const acc = evalReport ? `${Math.round(evalReport.fulcrum_accuracy * 100)}%` : 'Live';

    return [
      {
        id: 'command-center',
        title: 'Online Boutique SRE Command Center',
        subtitle: `Live ${svcs.length || 'cluster'}-service request topology, error ratios, and BEFORE/AFTER remediation flows for ${chaos?.repo || 'shree1071/online-boutique-chaos'}.`,
        version: 'v4 · live telemetry',
        tag: failing > 0 ? `${failing} degraded` : 'Healthy mesh',
        metricValue: svcs.length > 0 ? `${totalRps.toFixed(1)} req/s` : '—',
        metricLabel: `${svcs.length} microservices`,
        accent: failing > 0 ? 'rose' : 'emerald',
      },
      {
        id: 'incident-roi',
        title: 'Incident ROI & MTTR Economics',
        subtitle: `Accuracy (${acc}) vs raw-log baseline, grounded evidence verification, and engineer triage savings across scenarios.`,
        version: 'v3 · eval + live',
        tag: evalReport ? `${evalReport.model}` : 'Benchmark',
        metricValue: evalReport ? `${evalReport.results?.filter((r) => r.fulcrum_pass).length ?? Math.round(evalReport.fulcrum_accuracy * evalReport.total_scenarios)}/${evalReport.total_scenarios}` : `${incidents.length}`,
        metricLabel: evalReport ? 'scenarios solved' : 'investigations',
        accent: 'indigo',
      },
      {
        id: 'change-audit',
        title: 'Change-Aware Deployment & PR Audit',
        subtitle: 'GitOps commits correlated with outage onset, reverted regressions, and open CodeRabbit-style GitHub Fix PRs.',
        version: 'v2 · GitHub App',
        tag: state?.forge_live ? 'Live App' : 'Sandbox',
        metricValue: String(incidents.filter((i) => Boolean(i.pull_request)).length),
        metricLabel: 'fix PRs linked',
        accent: 'indigo',
      },
      {
        id: 'finops-gemini',
        title: 'FinOps & Gemini Token Budget',
        subtitle: 'Real-time token burn per investigation, HTTP 429 backoff resilience, and spend ceilings ($0.50 / 200K tok cap).',
        version: 'v3 · FinOps',
        tag: geminiModel,
        metricValue: `$${totalCost.toFixed(4)}`,
        metricLabel: `${totalTokens.toLocaleString()} tokens`,
        accent: 'amber',
      },
      {
        id: 'chaos-matrix',
        title: 'Chaos Mesh Fault Resilience Matrix',
        subtitle: 'Coverage across PodChaos, NetworkChaos delay & partition, StressChaos, HTTPChaos, and DNSChaos CRDs.',
        version: 'v1 · chaos-mesh.org',
        tag: chaos ? `${chaos.experiments.length} CRDs` : 'CRDs',
        metricValue: chaos ? (chaos.healthy ? 'Clean' : chaos.active_kind || 'Active') : '—',
        metricLabel: chaos ? (chaos.healthy ? '0 faults injected' : `origin: ${chaos.origin_service || chaos.target_service || 'boutique'}`) : 'chaos-mesh.org/v1alpha1',
        accent: !chaos || chaos.healthy ? 'emerald' : 'rose',
      },
      {
        id: 'safety-gate',
        title: 'Human-Gated Action & Guardrails Report',
        subtitle: 'Dry-run command inspection, read-only default posture, secret redaction checks, and explicit human approvals.',
        version: 'v2 · Zero Auto-Mutate',
        tag: 'Fail-Closed',
        metricValue: `${approvedCount} / ${blockedCount}`,
        metricLabel: 'approved / blocked',
        accent: 'emerald',
      },
    ];
  }, [telemetry, chaos, evalReport, incidents, state, geminiModel, totalCost, totalTokens, approvedCount, blockedCount]);

  const allCards = [...customReports, ...builtinCards];
  const activeCard = allCards.find((c) => c.id === activeId) ?? null;

  const handleGenerateCustom = async () => {
    const clean = prompt.trim();
    if (!clean || generating) return;
    setGenerating(true);
    try {
      const svcs = (telemetry?.services ?? []).map((s) => `${s.name}:${s.error_pct.toFixed(1)}%@${s.p95_ms}ms`).join(', ');
      const contextPrompt =
        `Generate a concise executive markdown Live Report titled "${clean}" using ONLY these live Fulcrum metrics:\n` +
        `- Repo: ${chaos?.repo || 'shree1071/online-boutique-chaos'}\n` +
        `- Chaos state: ${chaos?.active_fault || 'healthy'} (origin: ${chaos?.origin_service || 'none'})\n` +
        `- Online Boutique telemetry: ${svcs || 'no service telemetry available'}\n` +
        `- Total tracked incidents: ${incidents.length}, recalled: ${recalledCount}, approved actions: ${approvedCount}, blocked: ${blockedCount}\n` +
        `- Model: ${geminiModel}, tokens used: ${totalTokens}, retries: ${state?.rate_limit_retries_total ?? 0}.\n` +
        `Output structured Markdown sections with Summary, Evidence Table, and Recommended Checks.`;
      const res = await api.chatAgent({ message: contextPrompt, namespace: 'boutique', workload: 'paymentservice' });
      const newCard: ReportCard = {
        id: `custom-${Date.now()}`,
        title: clean.length > 52 ? `${clean.slice(0, 49)}...` : clean,
        subtitle: 'Gemini-authored custom live dashboard synthesized from active cluster & evaluation metrics.',
        version: `v1 · ${res.model || geminiModel}`,
        tag: 'Custom Report',
        metricValue: `${res.steps?.length ?? 0} calls`,
        metricLabel: `${(res.duration_ms / 1000).toFixed(1)}s`,
        accent: 'indigo',
        customBody: res.report_md ?? res.answer,
      };
      setCustomReports((prev) => [newCard, ...prev]);
      setActiveId(newCard.id);
      setShowBuilder(false);
      setPrompt('');
    } catch {
      const fallbackCard: ReportCard = {
        id: `custom-${Date.now()}`,
        title: clean,
        subtitle: 'Snapshot generated directly from live telemetry and incident store.',
        version: 'v1 · local snapshot',
        tag: 'Live Snapshot',
        metricValue: `${telemetry?.services?.length ?? 0} svcs`,
        metricLabel: `${incidents.length} incidents`,
        accent: 'indigo',
        customBody: `### Live Operational Snapshot: ${clean}\n\n- **Target Repo**: \`${chaos?.repo || 'shree1071/online-boutique-chaos'}\`\n- **Chaos State**: \`${chaos?.active_fault || 'healthy'}\`\n- **Incidents**: ${incidents.length} tracked (${recalledCount} recalled)\n- **Spend Controls**: $${totalCost.toFixed(4)} (${totalTokens.toLocaleString()} tokens)`,
      };
      setCustomReports((prev) => [fallbackCard, ...prev]);
      setActiveId(fallbackCard.id);
      setShowBuilder(false);
    } finally {
      setGenerating(false);
    }
  };

  const exportPdf = (card: ReportCard) => {
    const svcs = telemetry?.services ?? [];
    const failing = svcs.filter((s) => s.status !== 'healthy' || s.error_pct >= 5);
    const faultOrigin = chaos?.origin_service || chaos?.target_service || failing.find((s) => s.is_origin)?.name || 'paymentservice';
    const latestPrNum = incidents.find((i) => Boolean(i.pull_request?.number))?.pull_request?.number;
    exportReportPdf({
      filename: `${card.id}.pdf`,
      title: card.title,
      subtitle: card.subtitle,
      meta: [
        `Version: ${card.version}  |  Generated: ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC`,
        `Headline KPI: ${card.metricValue} (${card.metricLabel})`,
        `Target Repository: ${chaos?.repo || 'shree1071/online-boutique-chaos'} (namespace: boutique)`,
      ],
      sections: [
        {
          heading: 'Topology Comparison: Live Status Summary',
          lines: [
            `Active origin: ${faultOrigin} | Failing services: ${failing.length} | Prometheus alerts: ${obs?.prometheus_reachable ? `${obs.prometheus_firing}/${obs.prometheus_alerts} firing` : 'unavailable'}`,
            latestPrNum ? `Latest linked PR: #${latestPrNum} | Recalled incidents: ${recalledCount}/${incidents.length}` : `Recalled incidents: ${recalledCount}/${incidents.length}`,
          ],
        },
        {
          heading: 'Live Online Boutique Service Telemetry',
          lines: svcs.map(
            (s) =>
              `${s.name} [${s.status.toUpperCase()}${s.is_origin ? ' | ORIGIN' : ''}]: ${s.rps.toFixed(1)} req/s | error ${s.error_pct.toFixed(1)}% | p95 ${s.p95_ms}ms`,
          ),
        },
        ...(card.customBody
          ? [
              {
                heading: 'Executive Analysis & Recommendations',
                lines: card.customBody.split('\n'),
              },
            ]
          : []),
      ],
    });
  };

  if (activeCard) {
    const svcs = telemetry?.services ?? [];
    const failing = svcs.filter((s) => s.status !== 'healthy' || s.error_pct >= 5);
    const rawOrigin = chaos?.origin_service || chaos?.target_service || failing.find((s) => s.is_origin)?.name || 'paymentservice';
    const originSvc = svcs.find((s) => s.name === rawOrigin || s.name === `${rawOrigin}service`);
    const originLabel = originSvc?.name || (rawOrigin.endsWith('service') ? rawOrigin : `${rawOrigin}service`);
    const frontendSvc = svcs.find((s) => s.name === 'frontend');
    const checkoutSvc = svcs.find((s) => s.name === 'checkoutservice' || s.name === 'checkout');
    const hasFault = Boolean((chaos && !chaos.healthy) || failing.length > 0);
    const panelDeepLink = (panelId: number) => {
      if (!grafanaDashboardUrl) return '';
      const sep = grafanaDashboardUrl.includes('?') ? '&' : '?';
      return `${grafanaDashboardUrl}${sep}viewPanel=${panelId}`;
    };

    return (
      <div className="space-y-6">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setActiveId(null)}
              className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Live reports
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-semibold text-[#f7f8f8]">{activeCard.title}</h1>
                <span className="rounded-full border border-[#5e6ad2]/40 bg-[#5e6ad2]/15 px-2.5 py-0.5 text-[10px] font-medium text-[#b8c0ff]">
                  {activeCard.version}
                </span>
              </div>
              <p className="text-xs text-[#8a8f98]">{activeCard.subtitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void Promise.all([loadLiveSources(), onRefresh()])}
              className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh Data
            </button>
            <button
              onClick={() => exportPdf(activeCard)}
              className="linear-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
            >
              <Download className="h-3.5 w-3.5" /> Export PDF
            </button>
          </div>
        </div>

        {/* Before vs After Topology Diagram (inspired by Azure SRE Agent Topology Diff) */}
        <div className="linear-panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.06em] text-[#8a8f98]">
              <GitBranch className="h-4 w-4 text-[#828fff]" />
              Topology Comparison Diagram · BEFORE vs AFTER Remediation
            </div>
            <span className="font-mono text-[11px] text-[#62666d]">
              namespace: boutique · {chaos?.repo || 'shree1071/online-boutique-chaos'}
            </span>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {/* BEFORE fix / Fault Path */}
            <div className="rounded-[10px] border border-rose-500/35 bg-[#120b0c] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-rose-300">
                <span>{hasFault ? 'Active fault path (live telemetry)' : 'Fault path snapshot (no active fault)'}</span>
                <span className="shrink-0 whitespace-nowrap rounded bg-rose-500/20 px-2 py-0.5 font-mono text-[10px]">
                  {telemetry?.http_status ? `HTTP ${telemetry.http_status}` : '—'} · {originLabel}
                </span>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs">
                <div className="shrink-0 whitespace-nowrap rounded-lg border border-sky-500/40 bg-[#0d1924] px-3 py-2 text-sky-200">
                  <div className="font-semibold">frontend</div>
                  <div className="font-mono text-[10px] text-sky-300/80">
                    {frontendSvc ? `${frontendSvc.rps.toFixed(2)} req/s · ${frontendSvc.error_pct.toFixed(1)}%` : 'No telemetry'}
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-rose-400" />
                <div className="shrink-0 whitespace-nowrap rounded-lg border border-amber-500/40 bg-[#1c1409] px-3 py-2 text-amber-200">
                  <div className="font-semibold">checkoutservice</div>
                  <div className="font-mono text-[10px] text-amber-300/80">
                    {checkoutSvc ? `${checkoutSvc.error_pct.toFixed(1)}% errors` : 'No telemetry'}
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-rose-400" />
                <div className="shrink-0 whitespace-nowrap rounded-lg border border-rose-500 bg-[#2a0c10] px-3 py-2 text-rose-100 shadow-[0_0_16px_rgba(244,63,94,0.25)]">
                  <div className="font-semibold">{originLabel}</div>
                  <div className="font-mono text-[10px] text-rose-300">
                    {chaos?.active_kind || (chaos?.active_fault && chaos.active_fault !== 'healthy' ? chaos.active_fault : null) || (originSvc ? `${originSvc.error_pct.toFixed(1)}% errors` : '—')}
                  </div>
                </div>
              </div>
            </div>

            {/* AFTER fix / Healthy Baseline */}
            <div className="rounded-[10px] border border-[#27a644]/35 bg-[#09120c] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-[#7ce39c]">
                <span>Current verified path (human PR + Chaos delete)</span>
                <span className="shrink-0 whitespace-nowrap rounded bg-[#27a644]/20 px-2 py-0.5 font-mono text-[10px]">
                  {telemetry?.http_status ? `HTTP ${telemetry.http_status}` : '—'} · {telemetry?.healthy ? 'Healthy' : 'Degraded'}
                </span>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs">
                <div className="shrink-0 whitespace-nowrap rounded-lg border border-sky-500/40 bg-[#0d1924] px-3 py-2 text-sky-200">
                  <div className="font-semibold">frontend</div>
                  <div className="font-mono text-[10px] text-sky-300/80">
                    {frontendSvc ? `${frontendSvc.rps.toFixed(2)} req/s · ${frontendSvc.error_pct.toFixed(1)}%` : 'No telemetry'}
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-[#27a644]" />
                <div className="shrink-0 whitespace-nowrap rounded-lg border border-[#27a644]/40 bg-[#0c1b12] px-3 py-2 text-[#9cecb4]">
                  <div className="font-semibold">checkoutservice</div>
                  <div className="font-mono text-[10px] text-[#66d98a]">
                    {checkoutSvc ? `${checkoutSvc.status} · p95 ${checkoutSvc.p95_ms}ms` : 'No telemetry'}
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-[#27a644]" />
                <div className="shrink-0 whitespace-nowrap rounded-lg border border-[#27a644]/60 bg-[#0d2215] px-3 py-2 text-[#c3f7d2]">
                  <div className="font-semibold">{originLabel}</div>
                  <div className="font-mono text-[10px] text-[#7ce39c]">
                    {originSvc ? `${originSvc.status} · ${originSvc.rps.toFixed(2)} req/s` : 'No telemetry'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Live Grafana & Prometheus Snapshots */}
        <div className="linear-panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.06em] text-[#8a8f98]">
                <Activity className="h-4 w-4 text-[#27a644]" />
                Live Grafana &amp; Prometheus Snapshots
              </div>
              <p className="mt-1 text-xs text-[#62666d]">
                Capture real PromQL time-series from the <code className="text-[#828fff]">boutique</code> namespace or jump straight to the live Grafana panel.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {PROM_PANELS.map((panel) => (
                <button
                  key={panel.id}
                  type="button"
                  disabled={snapshotLoading && activePanel === panel.id}
                  onClick={() => void capturePanelSnapshot(panel)}
                  className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1.5 text-[11px] font-medium transition ${
                    activePanel === panel.id
                      ? 'border-[#5e6ad2]/60 bg-[#5e6ad2]/20 text-[#f7f8f8]'
                      : 'border-[#23252a] bg-[#141516] text-[#9aa3b2] hover:border-[#343844] hover:text-[#f7f8f8]'
                  } disabled:opacity-60`}
                >
                  {snapshotLoading && activePanel === panel.id && <Loader2 className="h-3 w-3 animate-spin" />}
                  {panel.label}
                </button>
              ))}
            </div>
          </div>

          {grafanaDashboardUrl && (
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#1d1f24] pt-3 text-[11px] text-[#8a8f98]">
              <span>Grafana panels:</span>
              {PROM_PANELS.map((panel) => (
                <a
                  key={`link-${panel.panelId}`}
                  href={panelDeepLink(panel.panelId)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-[#23252a] bg-[#141516] px-2.5 py-0.5 font-mono text-[10px] text-[#d0d6e0] transition hover:border-[#f5a623]/50 hover:text-[#ffd27d]"
                >
                  {panel.label} #{panel.panelId}
                  <ExternalLink className="h-2.5 w-2.5" />
                </a>
              ))}
            </div>
          )}

          <div className="mt-4">
            {snapshotLoading ? (
              <div className="flex items-center justify-center gap-2 rounded-[10px] border border-[#23252a] bg-[#0b0c0e] py-10 text-xs text-[#8a8f98]">
                <Loader2 className="h-4 w-4 animate-spin text-[#5e6ad2]" />
                Capturing live Prometheus snapshot…
              </div>
            ) : snapshotError ? (
              <div className="rounded-[8px] border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {snapshotError}
              </div>
            ) : snapshot ? (
              <MetricSnapshotCard snapshot={snapshot} />
            ) : (
              <div className="rounded-[10px] border border-dashed border-[#23252a] bg-[#0b0c0e] px-4 py-6 text-center text-xs text-[#62666d]">
                Select <strong className="text-[#d0d6e0]">CPU</strong>, <strong className="text-[#d0d6e0]">Memory</strong>,{' '}
                <strong className="text-[#d0d6e0]">Restarts</strong>, or <strong className="text-[#d0d6e0]">Network RX</strong> above to load a real Prometheus snapshot.
              </div>
            )}
          </div>
        </div>

        {activeCard.customBody ? (
          <div className="linear-panel p-5">
            <Markdown text={activeCard.customBody} />
          </div>
        ) : null}

        {/* Live Telemetry Table */}
        <div className="linear-panel overflow-hidden">
          <div className="border-b border-[#23252a] px-5 py-3.5 text-xs font-semibold uppercase tracking-[0.06em] text-[#8a8f98]">
            Live Online Boutique Service Ledger ({svcs.length} services)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#23252a] text-[11px] text-[#8a8f98]">
                <tr>
                  <th className="px-5 py-3">Service</th>
                  <th className="px-5 py-3">Layer</th>
                  <th className="px-5 py-3">Throughput</th>
                  <th className="px-5 py-3">Error Ratio</th>
                  <th className="px-5 py-3">p95 Latency</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c1e24]">
                {svcs.map((s) => (
                  <tr key={s.name} className="hover:bg-[#131418]">
                    <td className="px-5 py-3 font-medium text-[#f7f8f8]">
                      {s.name} {s.is_origin && <span className="ml-1 rounded bg-rose-600 px-1.5 py-0.5 text-[9px] text-white">ORIGIN</span>}
                    </td>
                    <td className="px-5 py-3 font-mono text-[#8a8f98]">{s.layer}</td>
                    <td className="px-5 py-3 font-mono text-[#d0d6e0]">{s.rps.toFixed(2)} req/s</td>
                    <td className={`px-5 py-3 font-mono ${s.error_pct >= 5 ? 'text-rose-400' : 'text-[#d0d6e0]'}`}>
                      {s.error_pct.toFixed(1)}%
                    </td>
                    <td className="px-5 py-3 font-mono text-[#d0d6e0]">{s.p95_ms}ms</td>
                    <td className="px-5 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          s.status === 'healthy' ? 'bg-[#27a644]/15 text-[#7ce39c]' : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header matching Azure SRE Agent Live reports gallery */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
            08 · Operational Intelligence
          </div>
          <div className="mt-1 flex items-center gap-2.5">
            <h1 className="text-[28px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#f7f8f8]">
              Live reports
            </h1>
            <span className="rounded-full border border-[#323540] bg-[#16171d] px-2.5 py-0.5 text-[11px] font-medium text-[#9aa1b0]">
              Preview
            </span>
          </div>
          <p className="mt-1 text-sm text-[#8a8f98]">
            Custom operational &amp; cost dashboards authored with Gemini. Open any report to inspect fresh live metrics.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => void Promise.all([loadLiveSources(), onRefresh()])}
            className="linear-btn-secondary inline-flex items-center gap-2 px-3.5 py-2 text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#8a8f98]" /> Refresh
          </button>
          <button
            onClick={() => setShowBuilder((v) => !v)}
            className="linear-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
          >
            <Plus className="h-3.5 w-3.5" /> New report
          </button>
        </div>
      </div>

      {/* Interactive Gemini Custom Report Composer */}
      {showBuilder && (
        <div className="linear-panel p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#f7f8f8]">
            <Sparkles className="h-4 w-4 text-[#828fff]" /> Author a new Live Report with Gemini
          </div>
          <p className="mt-1 text-xs text-[#8a8f98]">
            Describe the reliability, Chaos Mesh, GitOps change audit, or token cost report you want generated from current telemetry.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleGenerateCustom();
              }}
              placeholder="e.g. Executive Checkout Reliability & Chaos Mesh Readiness Summary..."
              className="min-w-[280px] flex-1 rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-xs text-[#f7f8f8] placeholder:text-[#62666d] focus:border-[#5e6ad2] focus:outline-none"
            />
            <button
              disabled={generating || !prompt.trim()}
              onClick={() => void handleGenerateCustom()}
              className="linear-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" /> {generating ? 'Generating...' : 'Generate Report'}
            </button>
          </div>
        </div>
      )}

      {/* Observability & Self-Improvement Live Strip */}
      <div className="grid gap-4 md:grid-cols-3">
        <div className="linear-panel flex items-center justify-between gap-3 p-4">
          <div>
            <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
              Prometheus Alerts
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold text-[#f7f8f8]">
                {obs?.prometheus_reachable ? obs.prometheus_alerts : '—'}
              </span>
              <span
                className={`text-[11px] ${
                  obs?.prometheus_firing ? 'text-rose-400' : 'text-[#7ce39c]'
                }`}
              >
                {obs?.prometheus_reachable
                  ? `${obs.prometheus_firing} firing`
                  : obs
                    ? 'offline'
                    : 'checking…'}
              </span>
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[10px] ${
              obs?.prometheus_reachable ? 'bg-[#27a644]/15 text-[#7ce39c]' : 'bg-[#1a1c22] text-[#8a8f98]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${obs?.prometheus_reachable ? 'bg-[#27a644]' : 'bg-[#62666d]'}`}
            />
            {obs?.prometheus_flavor || 'prometheus'}
          </span>
        </div>

        <div className="linear-panel flex items-center justify-between gap-3 p-4">
          <div>
            <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
              Grafana Dashboard
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold text-[#f7f8f8]">
                {obs?.grafana_reachable ? obs.grafana_version || 'Live' : obs ? 'Offline' : '—'}
              </span>
              <span className="text-[11px] text-[#62666d]">
                {obs?.grafana_reachable ? 'connected' : obs?.grafana_error || 'not reachable'}
              </span>
            </div>
          </div>
          {grafanaDashboardUrl ? (
            <a
              href={grafanaDashboardUrl}
              target="_blank"
              rel="noreferrer"
              className="linear-btn-secondary inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-[11px]"
            >
              Open Grafana
              <ExternalLink className="h-3 w-3" />
            </a>
          ) : null}
        </div>

        <div className="linear-panel flex items-center justify-between gap-3 p-4">
          <div>
            <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
              Self-Improvement Memory
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold text-[#f7f8f8]">
                {recalledCount}
              </span>
              <span className="text-[11px] text-[#8a8f98]">
                recalled of {incidents.length} incidents
              </span>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-[#5e6ad2]/35 bg-[#5e6ad2]/15 px-2.5 py-1 font-mono text-[10px] text-[#b8c0ff]">
            <Sparkles className="h-3 w-3" />
            {incidents.length > 0 ? `${Math.round((recalledCount / incidents.length) * 100)}% recall` : '0% recall'}
          </span>
        </div>
      </div>

      {/* Card Grid matching Screenshot 5 */}
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {allCards.map((card) => (
          <div
            key={card.id}
            onClick={() => setActiveId(card.id)}
            className="group cursor-pointer overflow-hidden rounded-[12px] border border-[#23252a] bg-[#0f1013] transition hover:border-[#5e6ad2]/70 hover:bg-[#121319]"
          >
            {/* Rich Miniature Dashboard Preview Canvas */}
            <div className="relative h-36 border-b border-[#1d1f24] bg-[#07080a] p-4">
              <div className="flex items-center justify-between text-[10px]">
                <span className="inline-flex items-center gap-1 font-mono text-[#8a8f98]">
                  <FileBarChart2 className="h-3 w-3 text-[#828fff]" /> {card.tag}
                </span>
                <span className="rounded border border-[#23252a] bg-[#121318] px-2 py-0.5 font-mono text-[10px] text-[#d0d6e0]">
                  {card.metricLabel}
                </span>
              </div>

              <div className="mt-4 flex items-baseline justify-between">
                <div className="font-mono text-2xl font-bold tracking-tight text-[#f7f8f8]">
                  {card.metricValue}
                </div>
                <div className="flex items-end gap-1">
                  {[38, 52, 44, 68, 84, 72, 92, 60].map((h, i) => (
                    <span
                      key={i}
                      style={{ height: `${Math.round((h / 100) * 34)}px` }}
                      className={`w-2 rounded-t-[2px] ${
                        card.accent === 'rose' && i >= 5
                          ? 'bg-rose-500/80'
                          : card.accent === 'emerald'
                            ? 'bg-[#27a644]/75'
                            : card.accent === 'amber'
                              ? 'bg-amber-400/75'
                              : 'bg-[#5e6ad2]/80'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <div className="mt-3 flex items-center gap-2 text-[10px] text-[#62666d]">
                <Activity className="h-3 w-3 text-[#27a644]" />
                <span>Synced with /api/telemetry + /api/chaos/status + /api/observability/status</span>
              </div>
            </div>

            {/* Footer */}
            <div className="p-4">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#f7f8f8] group-hover:text-white">{card.title}</h3>
                <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#62666d] group-hover:text-[#828fff]" />
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#8a8f98]">{card.subtitle}</p>
              <div className="mt-3 flex items-center justify-between text-[11px] text-[#62666d]">
                <span className="font-mono">{card.version}</span>
                <span className="inline-flex items-center gap-1 text-[#828fff]">
                  Open report <Zap className="h-3 w-3" />
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Bottom quick reassurance banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#202228] bg-[#0b0c0e] px-4 py-3 text-xs text-[#8a8f98]">
        <span className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[#27a644]" />
          Live reports execute strictly read-only queries against Fulcrum telemetry and verification ledgers.
        </span>
        <span className="font-mono text-[#d0d6e0]">{chaos?.repo || 'shree1071/online-boutique-chaos'}</span>
      </div>
    </div>
  );
}
