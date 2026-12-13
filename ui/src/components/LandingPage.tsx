import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  GitCommit,
  GitPullRequest,
  Play,
  ShieldCheck,
  Sparkles,
  Terminal,
  X,
  Zap,
  ZoomIn,
} from 'lucide-react';
import type { ConnectorView, EvalCompareReport, IncidentRecord, MCPServerView, SystemState } from '../types';
import { FulcrumMascotIcon } from './FulcrumMascot';

export type WorkbenchTargetPage =
  | 'dashboard'
  | 'investigations'
  | 'reports'
  | 'runbooks'
  | 'faults'
  | 'models'
  | 'mcp'
  | 'policies'
  | 'slack_prs'
  | 'telemetry'
  | 'eval'
  | 'docs';

interface Props {
  state: SystemState | null;
  incidents: IncidentRecord[];
  connectors: ConnectorView[];
  mcpServers: MCPServerView[];
  evalReport: EvalCompareReport | null;
  busy: boolean;
  onQuickConnect: (body: { id: string; connected: boolean; endpoint?: string; account_label?: string }) => Promise<void>;
  onOpenWizard: () => void;
  onEnterWorkbench: (targetPage?: WorkbenchTargetPage, focusConnectorId?: string) => void;
}

const ORBITAL_LOGOS = [
  { id: 'github', label: 'GitHub', logo: '/logos/github.svg', x: 180, y: 24, color: '#828fff', dur: '2.1s' },
  { id: 'grafana', label: 'Grafana', logo: '/logos/grafana.svg', x: 278, y: 50, color: '#e45a2d', dur: '2.6s' },
  { id: 'kubectl', label: 'Kubernetes', logo: '/logos/kubernetes.svg', x: 316, y: 115, color: '#27a644', dur: '2.0s' },
  { id: 'slack', label: 'Slack', logo: '/logos/slack.png', x: 278, y: 180, color: '#828fff', dur: '2.8s' },
  { id: 'datadog', label: 'Datadog', logo: '/logos/datadog.svg', x: 180, y: 206, color: '#5e6ad2', dur: '2.3s' },
  { id: 'pagerduty', label: 'PagerDuty', logo: '/logos/pagerduty.svg', x: 82, y: 180, color: '#27a644', dur: '2.5s' },
  { id: 'gcp', label: 'Google Cloud', logo: '/logos/gcp.svg', x: 44, y: 115, color: '#e45a2d', dur: '2.2s' },
  { id: 'gemini', label: 'Gemini', logo: '/logos/google.svg', x: 82, y: 50, color: '#828fff', dur: '2.4s' },
];

const HERO_SCENARIOS = [
  {
    id: 'payment-config',
    tab: 'Config Regression',
    alert: 'boutique/paymentservice · HTTP 500',
    change: 'commit 14d3432 · signingProfile: v9-missing · circuitBreaker: false',
    evidence: [
      'what_changed: src/paymentservice/payment-config.json diff',
      'pod_status: paymentservice-0 CrashLoopBackOff · 95% edge errors',
      'search_runbooks: rb-payment-signing matched',
    ],
    action: 'PR #6: revert 14d3432 & restore guard (human-gated)',
    conf: '95%',
  },
  {
    id: 'chaos-pod',
    tab: 'Chaos Mesh PodKill',
    alert: 'boutique/currencyservice · gRPC Unavailable',
    change: 'PodChaos online-boutique-currency-pod-failure (port 7000 refused)',
    evidence: [
      'kube_events: PodChaos injected in namespace boutique',
      'query_metrics: frontend 5xx 0.0% → 100.0% (handlers.go:64)',
      'telemetry_map: origin isolated to currencyservice',
    ],
    action: 'Delete active PodChaos CRD & verify HTTP 200',
    conf: '98%',
  },
  {
    id: 'oom',
    tab: 'Memory Limit',
    alert: 'boutique/cartservice · OOMKilled (137)',
    change: 'Helm rev 19 · limits.memory 512Mi → 128Mi',
    evidence: [
      'pod_status: exitCode=137 reason=OOMKilled',
      'query_metrics: container_memory_working_set_bytes = 127.8MiB',
      'what_changed: charts/cartservice/values.yaml',
    ],
    action: 'PR rollback Helm rev 18 (dry-run ready)',
    conf: '96%',
  },
];

const LOOP_STEPS = [
  { icon: Zap, label: 'Alert & Chaos', sub: 'any webhook or CRD', color: '#f43f5e' },
  { icon: GitCommit, label: 'Diff First', sub: 'what_changed → verify', color: '#5e6ad2' },
  { icon: GitPullRequest, label: 'PR & Slack Card', sub: 'drafted for review', color: '#828fff' },
  { icon: Check, label: 'Human Approves', sub: 'click Merge PR', color: '#27a644' },
  { icon: Sparkles, label: 'Instant Recall', sub: 're-checked at ~7% cost', color: '#27a644' },
] as const;

interface ProofShot {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  src: string;
  alt: string;
  highlights: string[];
}

const PRIMARY_PROOF_SHOTS: ProofShot[] = [
  {
    id: 'slack',
    badge: '01 · SLACK CHATOPS ALERT',
    title: 'Real-time outage diagnosis in Slack',
    subtitle:
      'Triggered on commit 14d3432 against shree1071/online-boutique-chaos. Posts root cause, 95% confidence score, grounded evidence ratio, and human-gated next steps directly to #all-fulcrum-online-botique.',
    src: '/assets/slack-alert.jpg',
    alt: 'Fulcrum live Slack outage notification in #all-fulcrum-online-botique',
    highlights: ['95% confidence · 2/2 evidence traced', 'Compact Block Kit payload', 'Read-only until human approval'],
  },
  {
    id: 'github-pr',
    badge: '02 · HUMAN-APPROVED GITHUB FIX PR',
    title: 'Automated remediation PR #6 merged on GitHub',
    subtitle:
      'Signed via Fulcrum GitHub App JWT (`fulcrum-sre[bot]`). Reverts the bad payment-config.json mutation, adds a circuit-breaker guard, and displays a scannable file-by-file fix table.',
    src: '/assets/github-fix-pr.jpg',
    alt: 'Fulcrum AI SRE automated GitHub Pull Request #6 merged on main',
    highlights: ['+21 -13 lines across 2 files', 'RS256 GitHub App PR creation', 'Merged only after human sign-off'],
  },
];

const SUPPORTING_PROOF_SHOTS: ProofShot[] = [
  {
    id: 'service-map',
    badge: '03 · LIVE SERVICE MAP & ORIGIN ISOLATION',
    title: '9-service topology pinpoints exact failure origin',
    subtitle:
      'Isolates payment as ORIGIN (95% errors) propagating to checkout and frontend while currency, cart, and catalog stay green.',
    src: '/assets/live-service-map.png',
    alt: 'Fulcrum Live Service Map showing payment ORIGIN failure',
    highlights: ['Per-edge error % telemetry', 'Cascade blast-radius isolation'],
  },
  {
    id: 'copilot',
    badge: '04 · ASK LORY COPILOT & EVIDENCE AUDIT',
    title: 'Inspect every citation before confirming or opening a PR',
    subtitle:
      'Operators review traced tool calls (`what_changed`, `pod_status`, `search_runbooks`) and confirm, correct, or reject before triggering PR #6.',
    src: '/assets/ask-lory-copilot.png',
    alt: 'Fulcrum Ask Lory Incident Copilot with traced evidence and human diagnosis verification buttons',
    highlights: ['Confirm / Correct / Reject bar', 'Live GitHub PR # button'],
  },
];

export function LandingPage({
  state,
  incidents,
  connectors,
  mcpServers,
  evalReport,
  busy,
  onQuickConnect,
  onOpenWizard,
  onEnterWorkbench,
}: Props) {
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [heroIdx, setHeroIdx] = useState(0);
  const [quickTarget, setQuickTarget] = useState<ConnectorView | null>(null);
  const [quickAccount, setQuickAccount] = useState('production');
  const [quickEndpoint, setQuickEndpoint] = useState('');
  const [zoomShot, setZoomShot] = useState<ProofShot | null>(null);

  useEffect(() => {
    if (!zoomShot) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomShot(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomShot]);

  const installCmd = 'fulcrum workbench --addr 127.0.0.1:8080';
  const totalTools = mcpServers.reduce((acc, s) => acc + s.tools.length, 0) + 6;
  const evalScenarios = evalReport?.total_scenarios ?? 14;
  const fulcrumAcc = evalReport ? `${Math.round(evalReport.fulcrum_accuracy * 100)}%` : '100%';
  const baselineAcc = evalReport ? `${Math.round(evalReport.baseline_accuracy * 100)}%` : '14%';
  const groundingPct = evalReport ? `${Math.round(evalReport.fulcrum_avg_grounding * 100)}%` : '100%';

  const connMap = new Map(connectors.map((c) => [c.id, c]));
  const logoConnectors = connectors.filter((c) => Boolean(c.icon_path));
  const half = Math.ceil(logoConnectors.length / 2);
  const rowA = logoConnectors.slice(0, half);
  const rowB = logoConnectors.slice(half);
  const connectedCount = connectors.filter((c) => c.status === 'connected').length;
  const activeHero = HERO_SCENARIOS[heroIdx];

  const handleCopy = async () => {
    await navigator.clipboard.writeText(installCmd);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1600);
  };

  const openQuickModal = (id: string) => {
    const found = connMap.get(id);
    if (!found) {
      onEnterWorkbench('mcp');
      return;
    }
    setQuickTarget(found);
    setQuickAccount(found.account_label || 'production');
    setQuickEndpoint(found.endpoint || '');
  };

  return (
    <div className="min-h-screen bg-[#010102] text-[#f7f8f8]">
      {/* Sticky Linear Top Nav */}
      <header className="sticky top-0 z-40 h-14 border-b border-[#23252a] bg-[#010102]/90 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-[1140px] items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-[6px] border border-[#23252a] bg-[#0f1011]">
              <FulcrumMascotIcon mood="ready" size={18} trackMouse />
            </div>
            <span className="text-sm font-semibold tracking-[-0.02em] text-[#f7f8f8]">Fulcrum</span>
            <span className="hidden rounded border border-[#23252a] bg-[#0f1011] px-1.5 py-0.5 font-mono text-[10px] text-[#8a8f98] sm:inline">
              AI SRE
            </span>
          </div>

          <nav className="hidden items-center gap-6 text-[13px] text-[#8a8f98] md:flex">
            <a href="#live-proof" className="transition hover:text-[#f7f8f8]">
              Slack &amp; PRs
            </a>
            <a href="#security" className="transition hover:text-[#f7f8f8]">
              Architecture
            </a>
            <a href="#learning" className="transition hover:text-[#f7f8f8]">
              Learning Loop
            </a>
            <a href="#connectors" className="transition hover:text-[#f7f8f8]">
              Connectors
            </a>
            <a href="#benchmarks" className="transition hover:text-[#f7f8f8]">
              Benchmarks
            </a>
            <button onClick={() => onEnterWorkbench('docs')} className="transition hover:text-[#f7f8f8]">
              Docs
            </button>
          </nav>

          <div className="flex items-center gap-2">
            <button
              onClick={() => onEnterWorkbench('docs')}
              className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
            >
              <BookOpen className="h-3.5 w-3.5 text-[#828fff]" />
              Docs
            </button>
            <button onClick={onOpenWizard} className="linear-btn-secondary hidden px-3 py-1.5 text-xs sm:inline-flex">
              Setup Wizard
            </button>
            <button
              onClick={() => onEnterWorkbench('investigations')}
              className="linear-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
            >
              Open Workbench
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1140px] px-6 pb-24 pt-12">
        {/* 1. HERO: crisp value proposition left + live interactive triage simulator right */}
        <section className="grid items-center gap-8 lg:grid-cols-12">
          <div className="text-center lg:col-span-6 lg:text-left">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#23252a] bg-[#0f1011] px-3 py-1 text-[11px] font-medium tracking-[0.04em] text-[#d0d6e0]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#27a644]" />
              GEMINI AI SRE · ONLINE BOUTIQUE + CHAOS MESH
            </div>

            <h1 className="mt-5 text-[42px] font-semibold leading-[1.04] tracking-[-0.035em] text-[#f7f8f8] sm:text-[54px]">
              Debug outages in seconds.
            </h1>

            <p className="mx-auto mt-3.5 max-w-xl text-[15px] leading-[1.6] text-[#8a8f98] lg:mx-0">
              Fulcrum correlates Git commits, Kubernetes Chaos Mesh events, and microservice metrics into cited root
              causes — alerting Slack and opening human-gated GitHub Fix PRs.
            </p>

            <div className="mx-auto mt-6 grid max-w-xl gap-2.5 sm:grid-cols-3 lg:mx-0">
              {[
                { v: fulcrumAcc, l: `Gemini 3 Flash accuracy (${evalScenarios} faults)`, c: '#5e6ad2' },
                { v: '~7%', l: 'of full token cost on recurring failures', c: '#27a644' },
                { v: 'Zero', l: 'system changes without human approval', c: '#828fff' },
              ].map((s) => (
                <div key={s.l} className="linear-inset px-3.5 py-3 text-left">
                  <div className="text-lg font-semibold" style={{ color: s.c }}>
                    {s.v}
                  </div>
                  <div className="mt-0.5 text-[11px] leading-snug text-[#8a8f98]">{s.l}</div>
                </div>
              ))}
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5 lg:justify-start">
              <button
                onClick={onOpenWizard}
                className="linear-btn-primary inline-flex items-center gap-2 px-4 py-2.5 text-sm"
              >
                <Play className="h-4 w-4" />
                Guided Setup ({connectedCount} Ready)
              </button>
              <button
                onClick={() => onEnterWorkbench('dashboard')}
                className="linear-btn-secondary inline-flex items-center gap-2 px-4 py-2.5 text-sm"
              >
                Open SRE Chat
              </button>
              <button
                onClick={() => onEnterWorkbench('docs')}
                className="linear-btn-secondary inline-flex items-center gap-2 px-4 py-2.5 text-sm"
              >
                <BookOpen className="h-4 w-4 text-[#828fff]" />
                Read Docs
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-3 lg:justify-start">
              <button
                onClick={handleCopy}
                className="inline-flex items-center gap-2 rounded-[8px] border border-[#23252a] bg-[#0f1011] px-3 py-2 font-mono text-xs text-[#8a8f98] transition hover:border-[#34343a] hover:text-[#d0d6e0]"
              >
                <Terminal className="h-3.5 w-3.5 text-[#5e6ad2]" />
                <span>{installCmd}</span>
                {copiedCmd ? <Check className="h-3 w-3 text-[#27a644]" /> : <Copy className="h-3 w-3" />}
              </button>
              <span className="inline-flex items-center gap-1.5 text-[11px] text-[#62666d]">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#27a644]" />
                Diagnoses stay hypotheses until human-confirmed · Sandbox testbed
              </span>
            </div>
          </div>

          {/* RIGHT: Interactive Live Investigation Simulator (replaces decorative droplet widget) */}
          <div className="lg:col-span-6">
            <div className="linear-panel-lg p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#23252a] pb-3">
                <div className="flex items-center gap-2">
                  <FulcrumMascotIcon mood="investigating" size={20} trackMouse />
                  <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-[#8a8f98]">
                    Change-Aware ReAct Trace
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#27a644]/30 bg-[#27a644]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#27a644]">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#27a644]" />
                  {state?.gemini_configured ? state.gemini_model : 'gemini-3-flash-preview'}
                </span>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1 rounded-[8px] border border-[#23252a] bg-[#010102] p-0.5 text-[11px]">
                  {HERO_SCENARIOS.map((sc, idx) => (
                    <button
                      key={sc.id}
                      onClick={() => setHeroIdx(idx)}
                      className={`rounded-[6px] px-2.5 py-1 font-medium transition ${
                        heroIdx === idx ? 'bg-[#18191a] text-[#f7f8f8]' : 'text-[#8a8f98] hover:text-[#d0d6e0]'
                      }`}
                    >
                      {sc.tab}
                    </button>
                  ))}
                </div>
                <span className="rounded-full bg-[#27a644]/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#27a644]">
                  Verified {activeHero.conf}
                </span>
              </div>

              <div className="mt-3 rounded-[10px] border border-[#23252a] bg-[#010102] p-4">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-mono text-[#828fff]">{activeHero.alert}</span>
                  <span className="shrink-0 font-mono text-[11px] text-[#62666d]">what_changed → verify</span>
                </div>
                <div className="mt-2.5 rounded-[6px] border border-[#5e6ad2]/30 bg-[#5e6ad2]/10 px-3 py-2 font-mono text-xs text-[#f7f8f8]">
                  {activeHero.change}
                </div>
                <div className="mt-2.5 space-y-1.5 font-mono text-[11px]">
                  {activeHero.evidence.map((ev, i) => (
                    <div
                      key={ev}
                      className="flex items-center justify-between gap-2 rounded bg-[#0f1011] px-2.5 py-1.5 text-[#d0d6e0]"
                    >
                      <span className="truncate">
                        [{i}] {ev}
                      </span>
                      <span className="shrink-0 text-[#27a644]">TRACED</span>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#23252a] pt-3">
                  <span className="font-mono text-[11px] text-[#8a8f98]">{activeHero.action}</span>
                  <button
                    onClick={() => onEnterWorkbench('faults')}
                    className="linear-btn-primary px-3 py-1 text-[11px]"
                  >
                    Run in Workbench →
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 2. LIVE SLACK + GITHUB PR SCREENSHOTS (Captured from production demo run) */}
        <section id="live-proof" className="mt-16">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#5e6ad2]">
                Verified End-to-End Flow
              </div>
              <h2 className="mt-1 text-[30px] font-semibold tracking-[-0.03em] text-[#f7f8f8]">
                From Chaos Mesh outage to Slack alert and merged GitHub PR
              </h2>
              <p className="mt-1 max-w-2xl text-sm text-[#8a8f98]">
                Screenshots captured from our non-prod Google Cloud Online Boutique cluster running under Chaos Mesh.
                Diagnoses stay hypotheses until human confirmation. Click any screenshot to inspect full resolution.
              </p>
            </div>
            <button
              onClick={() => onEnterWorkbench('slack_prs')}
              className="linear-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
            >
              Inspect Live Slack &amp; PR Feed
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Primary Screenshots: Slack Alert + GitHub Fix PR */}
          <div className="grid gap-6 lg:grid-cols-2">
            {PRIMARY_PROOF_SHOTS.map((shot) => (
              <div key={shot.id} className="linear-panel-lg flex flex-col overflow-hidden">
                <div className="border-b border-[#23252a] bg-[#0c0d0f] px-5 py-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-[#828fff]">
                      {shot.badge}
                    </span>
                    <button
                      onClick={() => setZoomShot(shot)}
                      className="inline-flex items-center gap-1 rounded border border-[#23252a] bg-[#141516] px-2 py-0.5 text-[10px] text-[#8a8f98] transition hover:border-[#5e6ad2] hover:text-[#f7f8f8]"
                    >
                      <ZoomIn className="h-3 w-3" />
                      Expand
                    </button>
                  </div>
                  <h3 className="mt-1 text-base font-semibold text-[#f7f8f8]">{shot.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#8a8f98]">{shot.subtitle}</p>
                </div>

                <button
                  onClick={() => setZoomShot(shot)}
                  className="group relative block w-full overflow-hidden bg-[#040407] text-left focus:outline-none"
                  title={`Click to zoom ${shot.title}`}
                >
                  <img
                    src={shot.src}
                    alt={shot.alt}
                    loading="lazy"
                    className="h-[290px] w-full object-cover object-top transition duration-300 group-hover:scale-[1.015]"
                  />
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-[#040407]/85 to-transparent" />
                  <span className="pointer-events-none absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-md border border-[#23252a] bg-[#0f1011]/90 px-2.5 py-1 text-[11px] text-[#d0d6e0]">
                    <ZoomIn className="h-3 w-3 text-[#828fff]" />
                    Inspect screenshot
                  </span>
                </button>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#23252a] bg-[#0f1011] px-5 py-3">
                  <div className="flex flex-wrap gap-1.5">
                    {shot.highlights.map((h) => (
                      <span
                        key={h}
                        className="rounded-[4px] border border-[#23252a] bg-[#141516] px-2 py-0.5 font-mono text-[10px] text-[#d0d6e0]"
                      >
                        {h}
                      </span>
                    ))}
                  </div>
                  <button
                    onClick={() => openQuickModal(shot.id === 'slack' ? 'slack' : 'github')}
                    className="text-xs font-medium text-[#5e6ad2] hover:text-[#828fff]"
                  >
                    Connect {shot.id === 'slack' ? 'Slack' : 'GitHub'} →
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Supporting Proof Strip: Service Map + Ask Lory Copilot */}
          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            {SUPPORTING_PROOF_SHOTS.map((shot) => (
              <div key={shot.id} className="linear-panel flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
                <button
                  onClick={() => setZoomShot(shot)}
                  className="group relative h-36 w-full shrink-0 overflow-hidden rounded-[8px] border border-[#23252a] bg-[#040407] sm:w-52"
                >
                  <img
                    src={shot.src}
                    alt={shot.alt}
                    loading="lazy"
                    className="h-full w-full object-cover object-left-top transition duration-300 group-hover:scale-105"
                  />
                  <span className="absolute bottom-1.5 right-1.5 rounded bg-black/75 p-1 text-[#d0d6e0]">
                    <ZoomIn className="h-3 w-3" />
                  </span>
                </button>
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[#27a644]">{shot.badge}</div>
                  <h4 className="mt-1 text-sm font-semibold text-[#f7f8f8]">{shot.title}</h4>
                  <p className="mt-1 text-xs leading-relaxed text-[#8a8f98]">{shot.subtitle}</p>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {shot.highlights.map((h) => (
                      <span
                        key={h}
                        className="rounded border border-[#23252a] bg-[#0f1011] px-2 py-0.5 font-mono text-[10px] text-[#8a8f98]"
                      >
                        {h}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* 3. INFINITE SCROLLING OFFICIAL LOGOS MARQUEE */}
        <section id="connectors" className="mt-16">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-medium text-[#8a8f98]">
              Integrations &amp; MCP · <span className="text-[#f7f8f8]">{connectors.length} supported tools</span>
            </div>
            <button onClick={() => onEnterWorkbench('mcp')} className="text-xs font-medium text-[#5e6ad2] hover:text-[#828fff]">
              Open All Connectors →
            </button>
          </div>

          <div className="marquee-mask marquee-group space-y-4 overflow-hidden py-1">
            <div className="animate-marquee-left gap-4">
              {[...rowA, ...rowA].map((c, idx) => {
                const isConnected = c.status === 'connected';
                return (
                  <button
                    key={`${c.id}-a-${idx}`}
                    onClick={() => openQuickModal(c.id)}
                    className={`flex shrink-0 items-center gap-3 rounded-[10px] border px-5 py-3.5 transition ${
                      isConnected
                        ? 'border-[#27a644]/40 bg-[#0f1011]'
                        : 'border-[#23252a] bg-[#0f1011] hover:border-[#5e6ad2]'
                    }`}
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-white p-1.5">
                      {c.icon_path && <img src={c.icon_path} alt={c.name} className="h-full w-full object-contain" />}
                    </div>
                    <span className="whitespace-nowrap text-sm font-medium text-[#f7f8f8]">{c.name}</span>
                    <span className={`h-1.5 w-1.5 rounded-full ${isConnected ? 'bg-[#27a644]' : 'bg-[#34343a]'}`} />
                  </button>
                );
              })}
            </div>

            <div className="animate-marquee-right gap-4">
              {[...rowB, ...rowB].map((c, idx) => {
                const isConnected = c.status === 'connected';
                return (
                  <button
                    key={`${c.id}-b-${idx}`}
                    onClick={() => openQuickModal(c.id)}
                    className={`flex shrink-0 items-center gap-3 rounded-[10px] border px-5 py-3.5 transition ${
                      isConnected
                        ? 'border-[#27a644]/40 bg-[#0f1011]'
                        : 'border-[#23252a] bg-[#0f1011] hover:border-[#5e6ad2]'
                    }`}
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-white p-1.5">
                      {c.icon_path && <img src={c.icon_path} alt={c.name} className="h-full w-full object-contain" />}
                    </div>
                    <span className="whitespace-nowrap text-sm font-medium text-[#f7f8f8]">{c.name}</span>
                    <span className={`h-1.5 w-1.5 rounded-full ${isConnected ? 'bg-[#27a644]' : 'bg-[#34343a]'}`} />
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* 4. ARCHITECTURE BENTO: Policy Gateway & MCP Constellation */}
        <section id="security" className="mt-16 grid gap-6 lg:grid-cols-2">
          <div className="linear-panel-lg flex flex-col justify-between p-6">
            <div>
              <h3 className="text-[20px] font-semibold tracking-[-0.02em] text-[#f7f8f8]">Sandboxed by default</h3>
              <p className="mt-1 text-xs text-[#8a8f98]">
                Read-only probes, server-side secrets, and explicit human approval before any mutation.
              </p>
            </div>

            <div className="mt-5 rounded-[12px] border border-[#23252a] bg-[#040407] p-5">
              <div className="relative grid grid-cols-12 items-center gap-2">
                <div className="col-span-4 rounded-[10px] border border-dashed border-[#5e6ad2]/60 bg-[#0f1011] p-2.5">
                  <div className="mb-2 text-center font-mono text-[10px] text-[#8a8f98]">agent loops</div>
                  <div className="space-y-1.5">
                    {['react-triage', 'verify-pass', 'pr-draft'].map((s, idx) => (
                      <div
                        key={s}
                        className="flex items-center gap-2 rounded-[6px] border border-[#23252a] bg-[#141516] px-2.5 py-1.5 font-mono text-[10px] text-[#d0d6e0]"
                      >
                        <span
                          className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#27a644]"
                          style={{ animationDelay: `${idx * 300}ms` }}
                        />
                        {s}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="col-span-3 flex items-center justify-center">
                  <svg viewBox="0 0 110 144" className="h-36 w-full overflow-visible">
                    <defs>
                      <path id="f-allow-1" d="M 0 26 C 28 26, 36 16, 110 16" />
                      <path id="f-allow-2" d="M 0 72 C 30 72, 42 54, 110 54" />
                      <path id="f-block-1" d="M 0 72 C 22 72, 30 92, 46 92" />
                      <path id="f-block-2" d="M 0 118 C 22 118, 30 128, 46 128" />
                    </defs>

                    <path d="M 0 26 C 28 26, 36 16, 110 16" fill="none" stroke="#27a644" strokeOpacity="0.35" strokeWidth="1.75" strokeDasharray="5 5" className="animate-dash-flow" />
                    <path d="M 0 72 C 30 72, 42 54, 110 54" fill="none" stroke="#27a644" strokeOpacity="0.35" strokeWidth="1.75" strokeDasharray="5 5" className="animate-dash-flow" />
                    <path d="M 0 72 C 22 72, 30 92, 110 92" fill="none" stroke="#f43f5e" strokeOpacity="0.22" strokeWidth="1.5" strokeDasharray="3 4" />
                    <path d="M 0 118 C 22 118, 30 128, 110 128" fill="none" stroke="#f43f5e" strokeOpacity="0.22" strokeWidth="1.5" strokeDasharray="3 4" />

                    <g>
                      <circle r="6" fill="#27a644" fillOpacity="0.28">
                        <animateMotion dur="1.7s" repeatCount="indefinite"><mpath href="#f-allow-1" /></animateMotion>
                      </circle>
                      <circle r="3" fill="#4ade80">
                        <animateMotion dur="1.7s" repeatCount="indefinite"><mpath href="#f-allow-1" /></animateMotion>
                      </circle>
                    </g>
                    <g>
                      <circle r="6" fill="#27a644" fillOpacity="0.28">
                        <animateMotion dur="2.1s" begin="0.7s" repeatCount="indefinite"><mpath href="#f-allow-2" /></animateMotion>
                      </circle>
                      <circle r="3" fill="#4ade80">
                        <animateMotion dur="2.1s" begin="0.7s" repeatCount="indefinite"><mpath href="#f-allow-2" /></animateMotion>
                      </circle>
                    </g>

                    <g>
                      <circle r="5" fill="#f43f5e" fillOpacity="0.3">
                        <animateMotion dur="1.4s" begin="0.2s" repeatCount="indefinite"><mpath href="#f-block-1" /></animateMotion>
                      </circle>
                      <circle r="2.6" fill="#fb7185">
                        <animateMotion dur="1.4s" begin="0.2s" repeatCount="indefinite"><mpath href="#f-block-1" /></animateMotion>
                      </circle>
                    </g>
                    <g>
                      <circle r="5" fill="#f43f5e" fillOpacity="0.3">
                        <animateMotion dur="1.8s" begin="0.9s" repeatCount="indefinite"><mpath href="#f-block-2" /></animateMotion>
                      </circle>
                      <circle r="2.6" fill="#fb7185">
                        <animateMotion dur="1.8s" begin="0.9s" repeatCount="indefinite"><mpath href="#f-block-2" /></animateMotion>
                      </circle>
                    </g>

                    <rect x="44" y="6" width="24" height="132" rx="8" fill="#141516" stroke="#5e6ad2" strokeOpacity="0.55" strokeWidth="1.2" />
                    <text
                      x="56"
                      y="72"
                      fill="#f7f8f8"
                      fontSize="7"
                      fontFamily="JetBrains Mono, monospace"
                      textAnchor="middle"
                      transform="rotate(-90 56 72)"
                    >
                      policy gateway
                    </text>
                  </svg>
                </div>

                <div className="col-span-5 space-y-2">
                  {[
                    { label: 'gitops.what_changed', ok: true },
                    { label: 'human.approve_pr', ok: true },
                    { label: 'kube-system.mutate', ok: false },
                    { label: '169.254.169.254', ok: false },
                  ].map((ep) => (
                    <div
                      key={ep.label}
                      className={`flex items-center gap-2 rounded-[6px] border px-2.5 py-1.5 font-mono text-[10px] ${
                        ep.ok ? 'border-[#27a644]/35 bg-[#0f1011]' : 'border-[#23252a] bg-[#0f1011]'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          ep.ok ? 'animate-pulse bg-[#27a644]' : 'bg-rose-500'
                        }`}
                      />
                      <span className={ep.ok ? 'text-[#d0d6e0]' : 'text-[#62666d] line-through'}>{ep.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="linear-panel-lg flex flex-col justify-between p-6">
            <div>
              <h3 className="text-[20px] font-semibold tracking-[-0.02em] text-[#f7f8f8]">
                Uses the tools you already have
              </h3>
              <p className="mt-1 text-xs text-[#8a8f98]">
                Click any logo to connect via Composio or Streamable HTTP MCP ({totalTools} tools ready).
              </p>
            </div>

            <div className="mt-5 rounded-[12px] border border-[#23252a] bg-[#040407] p-5">
              <div className="relative mx-auto h-[290px] max-w-[380px]">
                <svg viewBox="0 0 360 230" className="absolute inset-0 h-full w-full">
                  <ellipse
                    cx="180"
                    cy="115"
                    rx="132"
                    ry="91"
                    fill="none"
                    stroke="#34343a"
                    strokeWidth="1.2"
                    strokeDasharray="6 6"
                    className="animate-spin-slow"
                  />
                  <ellipse
                    cx="180"
                    cy="115"
                    rx="78"
                    ry="54"
                    fill="none"
                    stroke="#5e6ad2"
                    strokeOpacity="0.45"
                    strokeWidth="1.2"
                    strokeDasharray="16 12"
                    className="animate-spin-reverse"
                  />

                  {ORBITAL_LOGOS.map((node, i) => (
                    <g key={node.label}>
                      <line
                        x1="180"
                        y1="115"
                        x2={node.x}
                        y2={node.y}
                        stroke="#5e6ad2"
                        strokeOpacity="0.28"
                        strokeWidth="1.2"
                        strokeDasharray="4 4"
                        className="animate-dash-flow"
                      />
                      <circle r="6" fill={node.color} fillOpacity="0.25">
                        <animateMotion
                          dur={node.dur}
                          begin={`${i * 0.22}s`}
                          repeatCount="indefinite"
                          path={`M ${node.x} ${node.y} L 180 115 L ${node.x} ${node.y}`}
                        />
                      </circle>
                      <circle r="3" fill={node.color}>
                        <animateMotion
                          dur={node.dur}
                          begin={`${i * 0.22}s`}
                          repeatCount="indefinite"
                          path={`M ${node.x} ${node.y} L 180 115 L ${node.x} ${node.y}`}
                        />
                      </circle>
                    </g>
                  ))}
                </svg>

                <button
                  onClick={() => onEnterWorkbench('mcp')}
                  title="Open Connectors & MCP"
                  className="absolute left-1/2 top-1/2 z-10 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[12px] border border-[#5e6ad2]/80 bg-[#0f1011] shadow-[0_0_28px_rgba(94,106,210,0.4)] transition hover:scale-105 hover:border-[#828fff]"
                >
                  <FulcrumMascotIcon mood="investigating" size={30} trackMouse />
                </button>

                {ORBITAL_LOGOS.map((node) => {
                  const isConnected = connMap.get(node.id)?.status === 'connected';
                  return (
                    <button
                      key={node.label}
                      onClick={() => openQuickModal(node.id)}
                      style={{ left: `${(node.x / 360) * 100}%`, top: `${(node.y / 230) * 100}%` }}
                      title={`Click to connect ${node.label}`}
                      className={`group absolute z-10 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[12px] border bg-[#141516] p-2 shadow-md transition hover:scale-110 ${
                        isConnected ? 'border-[#27a644] ring-2 ring-[#27a644]/30' : 'border-[#34343a] hover:border-[#5e6ad2]'
                      }`}
                    >
                      <div className="flex h-full w-full items-center justify-center rounded-[6px] bg-white p-1">
                        <img src={node.logo} alt={node.label} className="h-full w-full object-contain" />
                      </div>
                      {isConnected && (
                        <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-[#010102] bg-[#27a644]" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* 5. CORE CAPABILITIES */}
        <section id="features" className="mt-16">
          <div className="mb-6 text-center">
            <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#5e6ad2]">Core Capabilities</div>
            <h2 className="mt-1.5 text-[28px] font-semibold tracking-[-0.025em] text-[#f7f8f8]">
              Built for evidence-backed incident resolution
            </h2>
          </div>

          <div className="grid gap-5 md:grid-cols-3">
            <div className="linear-panel flex flex-col justify-between p-5">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#f7f8f8]">
                  <GitCommit className="h-4 w-4 text-[#5e6ad2]" />
                  Change-Aware Localization
                </div>
                <p className="mt-1.5 text-xs text-[#8a8f98]">
                  Correlates bounded Git commits &amp; ConfigMaps before scanning noisy pod logs.
                </p>
              </div>
              <pre className="mt-4 rounded-[8px] border border-[#23252a] bg-[#010102] p-3 font-mono text-[10px] leading-relaxed">
                <span className="text-[#62666d]">src/paymentservice/payment-config.json</span>
                {'\n'}
                <span className="text-rose-400">- &quot;signingProfile&quot;: &quot;v9-missing&quot;</span>
                {'\n'}
                <span className="text-[#27a644]">+ &quot;signingProfile&quot;: &quot;v2-prod&quot;</span>
              </pre>
            </div>

            <div className="linear-panel flex flex-col justify-between p-5">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#f7f8f8]">
                  <ShieldCheck className="h-4 w-4 text-[#27a644]" />
                  Adversarial Evidence Audit
                </div>
                <p className="mt-1.5 text-xs text-[#8a8f98]">
                  Second-pass verifier checks every citation and isolates telemetry outages into data_gaps.
                </p>
              </div>
              <div className="mt-4 space-y-1.5 rounded-[8px] border border-[#23252a] bg-[#010102] p-3 font-mono text-[10px]">
                <div className="flex justify-between text-[#d0d6e0]">
                  <span>[0] what_changed</span>
                  <span className="text-[#27a644]">TRACED</span>
                </div>
                <div className="flex justify-between text-[#d0d6e0]">
                  <span>[1] query_logs</span>
                  <span className="text-amber-300">DATA_GAP (503)</span>
                </div>
              </div>
            </div>

            <div className="linear-panel flex flex-col justify-between p-5">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#f7f8f8]">
                  <BookOpen className="h-4 w-4 text-[#828fff]" />
                  Runbooks &amp; OKF Memory
                </div>
                <p className="mt-1.5 text-xs text-[#8a8f98]">
                  Consults team-authored runbooks and merged KB PRs with mandatory human sign-off.
                </p>
              </div>
              <div className="mt-4 flex flex-wrap gap-1.5 rounded-[8px] border border-[#23252a] bg-[#010102] p-3">
                {['search_runbooks', 'threatcheck', 'RS256 GitHub PR', 'Slack Socket'].map((slug) => (
                  <span key={slug} className="rounded bg-[#141516] px-2 py-0.5 text-[10px] text-[#d0d6e0]">
                    {slug}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 6. THE LEARNING LOOP */}
        <section id="learning" className="mt-16">
          <div className="mb-6 text-center">
            <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#5e6ad2]">The Learning Loop</div>
            <h2 className="mt-1.5 text-[28px] font-semibold tracking-[-0.025em] text-[#f7f8f8]">
              Investigate once. Answer from memory next time.
            </h2>
            <p className="mx-auto mt-1.5 max-w-xl text-sm text-[#8a8f98]">
              Every resolved incident produces a Git-backed Open Knowledge Format (OKF) entry in{' '}
              <a
                href="https://github.com/shree1071/fulcrum-workbench"
                target="_blank"
                rel="noreferrer"
                className="text-[#828fff] underline-offset-2 hover:underline"
              >
                fulcrum-workbench
              </a>
              . Nothing is recalled until a human merges the PR.
            </p>
          </div>

          <div className="linear-panel-lg p-6 sm:p-8">
            <div className="rounded-[12px] border border-[#23252a] bg-[#040407] p-5">
              <div className="grid items-start gap-3 sm:grid-cols-5">
                {LOOP_STEPS.map((step) => (
                  <div key={step.label} className="flex flex-col items-center gap-1.5 text-center">
                    <div
                      className="flex h-11 w-11 items-center justify-center rounded-[10px] border bg-[#0f1011]"
                      style={{ borderColor: `${step.color}55`, boxShadow: `0 0 18px ${step.color}22` }}
                    >
                      <step.icon className="h-5 w-5" style={{ color: step.color }} />
                    </div>
                    <div className="text-[11px] font-semibold text-[#f7f8f8]">{step.label}</div>
                    <div className="text-[10px] text-[#62666d]">{step.sub}</div>
                  </div>
                ))}
              </div>

              <svg viewBox="0 0 900 64" className="mt-2 h-14 w-full" aria-hidden="true">
                <defs>
                  <path id="rl-loop-path" d="M 856 14 C 884 56, 680 60, 450 60 C 220 60, 44 40, 44 16" />
                </defs>
                <path
                  d="M 24 14 C 250 14, 640 14, 876 14"
                  fill="none"
                  stroke="#5e6ad2"
                  strokeOpacity="0.3"
                  strokeWidth="1.5"
                  strokeDasharray="5 5"
                  className="animate-dash-flow"
                />
                <path
                  d="M 856 14 C 884 56, 680 60, 450 60 C 220 60, 44 40, 44 16"
                  fill="none"
                  stroke="#27a644"
                  strokeOpacity="0.35"
                  strokeWidth="1.5"
                  strokeDasharray="4 6"
                />
                <circle r="5" fill="#27a644" fillOpacity="0.28">
                  <animateMotion dur="3.2s" repeatCount="indefinite"><mpath href="#rl-loop-path" /></animateMotion>
                </circle>
                <circle r="2.5" fill="#4ade80">
                  <animateMotion dur="3.2s" repeatCount="indefinite"><mpath href="#rl-loop-path" /></animateMotion>
                </circle>
                <text x="450" y="50" fill="#27a644" fontSize="11" fontFamily="JetBrains Mono, monospace" textAnchor="middle" opacity="0.85">
                  merged PR → compound verified memory
                </text>
              </svg>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="linear-inset p-4">
                <div className="text-[10px] uppercase tracking-[0.06em] text-[#8a8f98]">First time · full investigation</div>
                <div className="mt-1 text-xl font-semibold text-[#f7f8f8]">
                  Gemini 3 Flash <span className="text-sm font-normal text-[#8a8f98]">· 16,729 avg tokens · $0.003</span>
                </div>
                <p className="mt-1 text-[11px] text-[#62666d]">
                  100% root-cause localization across all 14 fault scenarios in 4,483 ms average.
                </p>
              </div>
              <div className="linear-inset p-4" style={{ borderColor: '#27a64455' }}>
                <div className="text-[10px] uppercase tracking-[0.06em] text-[#27a644]">Next time · instant recall</div>
                <div className="mt-1 text-xl font-semibold text-[#f7f8f8]">
                  Re-checked verify <span className="text-sm font-normal text-[#8a8f98]">· ~1,100 tokens</span>
                  <span className="ml-2 rounded bg-[#27a644]/15 px-1.5 py-0.5 text-[11px] font-medium text-[#27a644]">
                    ~7% of the cost
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-[#62666d]">
                  Never blindly replayed: always passes adversarial re-check or falls through to live ReAct triage.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 7. BENCHMARK + DOCS CTA */}
        <section id="benchmarks" className="mt-16">
          <div className="linear-panel-lg flex flex-col items-center justify-between gap-6 p-8 md:flex-row">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#5e6ad2]">
                {evalScenarios}-Scenario Multi-Model Evaluation · 6 Fault Categories
              </div>
              <div className="mt-1 text-2xl font-semibold tracking-[-0.025em] text-[#f7f8f8]">
                {fulcrumAcc} Fulcrum vs. {baselineAcc} raw logs
              </div>
              <div className="mt-1 text-xs text-[#8a8f98]">
                {groundingPct} transcript-verified citations · benchmarked across Gemini 3 Flash, Gemini 2.5 Flash, and
                Gemini 3.1 Flash Lite.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button onClick={() => onEnterWorkbench('docs')} className="linear-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs">
                <BookOpen className="h-3.5 w-3.5 text-[#828fff]" />
                Technical Docs
              </button>
              <button onClick={() => onEnterWorkbench('eval')} className="linear-btn-secondary px-4 py-2 text-xs">
                View Benchmarks
              </button>
              <button
                onClick={() => onEnterWorkbench('investigations')}
                className="linear-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm"
              >
                Launch Fulcrum
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Fullscreen Screenshot Inspection Modal */}
      {zoomShot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
          onClick={() => setZoomShot(null)}
        >
          <div
            className="linear-panel-lg flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#23252a] bg-[#0f1011] px-5 py-3">
              <div>
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[#828fff]">{zoomShot.badge}</div>
                <div className="text-sm font-semibold text-[#f7f8f8]">{zoomShot.title}</div>
              </div>
              <button
                onClick={() => setZoomShot(null)}
                className="rounded-md border border-[#23252a] p-1.5 text-[#8a8f98] hover:text-[#f7f8f8]"
                aria-label="Close screenshot preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-auto bg-[#040407] p-4">
              <img src={zoomShot.src} alt={zoomShot.alt} className="mx-auto max-h-[72vh] rounded-[8px] border border-[#23252a] object-contain" />
            </div>
            <div className="border-t border-[#23252a] bg-[#0f1011] px-5 py-3 text-xs text-[#8a8f98]">
              {zoomShot.subtitle}
            </div>
          </div>
        </div>
      )}

      {/* Quick Configure Modal */}
      {quickTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="linear-panel w-full max-w-md p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                {quickTarget.icon_path && (
                  <div className="flex h-10 w-10 items-center justify-center rounded-[8px] bg-white p-1.5">
                    <img src={quickTarget.icon_path} alt={quickTarget.name} className="h-full w-full object-contain" />
                  </div>
                )}
                <div>
                  <h3 className="text-sm font-semibold text-[#f7f8f8]">{quickTarget.name}</h3>
                  <div className="text-[11px] text-[#8a8f98]">{quickTarget.category}</div>
                </div>
              </div>
              <button onClick={() => setQuickTarget(null)} className="text-[#8a8f98] hover:text-[#f7f8f8]">
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 text-xs text-[#8a8f98]">{quickTarget.detail}</p>

            <div className="mt-4 space-y-2.5 text-xs">
              <input
                value={quickAccount}
                onChange={(e) => setQuickAccount(e.target.value)}
                placeholder="Environment label (e.g. production)"
                className="w-full rounded-[8px] border border-[#23252a] bg-[#010102] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
              />
              <input
                value={quickEndpoint}
                onChange={(e) => setQuickEndpoint(e.target.value)}
                placeholder="Optional endpoint / webhook URL"
                className="w-full rounded-[8px] border border-[#23252a] bg-[#010102] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
              />
            </div>

            <div className="mt-5 flex items-center justify-between gap-2">
              <button
                onClick={() => {
                  const id = quickTarget.id;
                  setQuickTarget(null);
                  onEnterWorkbench('mcp', id);
                }}
                className="text-xs text-[#8a8f98] hover:text-[#f7f8f8]"
              >
                Open in Workbench →
              </button>
              <div className="flex gap-2">
                {quickTarget.status === 'connected' && (
                  <button
                    disabled={busy}
                    onClick={async () => {
                      await onQuickConnect({ id: quickTarget.id, connected: false });
                      setQuickTarget(null);
                    }}
                    className="rounded-[8px] border border-rose-500/40 px-3 py-1.5 text-xs text-rose-300"
                  >
                    Disconnect
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={async () => {
                    await onQuickConnect({
                      id: quickTarget.id,
                      connected: true,
                      account_label: quickAccount,
                      endpoint: quickEndpoint,
                    });
                    setQuickTarget(null);
                  }}
                  className="linear-btn-primary px-4 py-1.5 text-xs"
                >
                  {quickTarget.status === 'connected' ? 'Save' : 'Save & Connect'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
