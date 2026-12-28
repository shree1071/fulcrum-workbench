import { callersAtRisk, mapFocus } from '../mapFocus';
import {
  Globe,
  Boxes,
  CreditCard,
  ShoppingCart,
  Truck,
  Database,
  Coins,
  Waypoints,
  Package,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  X,
  ChevronDown,
} from 'lucide-react';
import './atlas.css';
import type { Graph } from '../discover';
import { serviceId, storefrontFrame, type BoutiqueSignal } from '../boutique';
import { BoutiqueNotice } from './BoutiqueNotice';
import { expired, latest } from '../graphState';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { sandbox } from '../workspace';
import {
  Activity,
  AlertTriangle,
  ExternalLink,
  GitBranch,
  RotateCcw,
  Search,
  Sparkles,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type {
  IncidentRecord,
  BoutiqueChaosStatus,
  ServiceBucket,
  ServiceEdge,
  ServiceTelemetry,
  TelemetrySnapshot,
} from '../types';

interface Props {
  notice?: BoutiqueSignal;
  openIncident: (id: string) => void;
  project?: Graph;
  notification: (snap: TelemetrySnapshot) => React.ReactNode;
  inputs?: (snap: TelemetrySnapshot) => React.ReactNode;
  service: string;
  onService: (name: string) => void;
  inspector: (snapshot: TelemetrySnapshot, name: string) => React.ReactNode;
  onSnapshot?: (snapshot: TelemetrySnapshot | null) => void;
  onDetected?: (incident: IncidentRecord, fault: string, snap: TelemetrySnapshot) => void;
  onResearchDetected?: (fault: string) => boolean;
  onInvestigate?: (prompt: string, target: string, snapshot: TelemetrySnapshot) => void;
}

const LABELED_EDGES = new Set([
  'frontend>checkout',
  'frontend>recommendation',
  'checkout>cart',
  'checkout>payment',
  'checkout>shipping',
  'recommendation>catalog',
  'catalog>currency',
  'catalog>inventory',
]);

interface ComputedEdgeGeom {
  key: string;
  edge: ServiceEdge;
  d: string;
  midX: number;
  midY: number;
  isErr: boolean;
}

function heatBg(b: ServiceBucket): string {
  if (b.error_pct <= 0) return '#222429';
  if (b.error_pct >= 85) return '#7f1d1d';
  if (b.error_pct >= 65) return '#b93822';
  if (b.error_pct >= 45) return '#d95736';
  if (b.error_pct >= 25) return '#ef7d57';
  if (b.error_pct >= 10) return '#f6aa85';
  return '#fcd5c5';
}

function fmtShortTime(iso?: string): string {
  if (!iso) return '--:--';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '--:--';
  }
}

function fmtClockTime(iso?: string): string {
  if (!iso) return '--:--:--';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  } catch {
    return '--:--:--';
  }
}

function layerForService(svc: ServiceTelemetry): 'ENTRY' | 'L1' | 'L2' | 'DOWNSTREAM' {
  if (svc.layer === 'ENTRY' || svc.name === 'frontend' || svc.name === 'storefront') return 'ENTRY';
  if (svc.layer === 'L1' || svc.name === 'checkout' || svc.name === 'recommendation') return 'L1';
  if (
    svc.layer === 'DOWNSTREAM' ||
    svc.name === 'currency' ||
    svc.name === 'inventory' ||
    svc.name === 'redis'
  )
    return 'DOWNSTREAM';
  return 'L2';
}

function isFailingStatus(status: string): boolean {
  return status === 'down' || status === 'offline' || status === 'errors';
}

function isDegradedStatus(status: string): boolean {
  return status === 'degraded' || status === 'slow';
}

function MiniNodeSparkline({ buckets, isError }: { buckets: ServiceBucket[]; isError: boolean }) {
  const vals = buckets.slice(-10).map((b) => b.error_pct);
  const w = 46;
  const h = 20;
  if (vals.length === 0) {
    return (
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block">
        <line x1={0} y1={h - 3} x2={w} y2={h - 3} stroke="#2e7ef7" strokeWidth="1.6" />
      </svg>
    );
  }
  const hasErr = vals.some((v) => v > 0);
  const stroke = isError || hasErr ? '#ef4444' : '#3b82f6';
  const pts = vals
    .map((v, i) => {
      const x = vals.length === 1 ? w : (i / (vals.length - 1)) * w;
      const y = h - 3 - (Math.min(100, Math.max(0, v)) / 100) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
}

interface ChartProps {
  title: string;
  buckets: ServiceBucket[];
  baselineLatencyMs: number;
  hoverIdx: number | null;
  onHoverIdx: (idx: number | null) => void;
  kind: 'error' | 'latency' | 'rps';
}

function LargeMetricChart({ title, buckets, baselineLatencyMs, hoverIdx, onHoverIdx, kind }: ChartProps) {
  const W = 460;
  const H = 108;
  const padL = 44;
  const padR = 10;
  const padT = 12;
  const padB = 18;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const series = useMemo<ServiceBucket[]>(() => {
    if (buckets.length > 0) return buckets;
    return Array.from({ length: 10 }, (_, i) => ({
      ts: new Date(Date.now() - (9 - i) * 10000).toISOString(),
      rps: 0,
      error_pct: 0,
      p95_ms: 0,
      requests: 0,
      errors: 0,
    }));
  }, [buckets]);

  const rawVals = series.map((b) => (kind === 'error' ? b.error_pct : kind === 'latency' ? b.p95_ms : b.rps));
  const rawMax = Math.max(...rawVals, 0);

  let yMax = 100;
  if (kind === 'error') {
    yMax = 100;
  } else if (kind === 'latency') {
    const cap = Math.max(rawMax, baselineLatencyMs * 1.4, 80);
    yMax = cap > 450 ? Math.ceil(cap / 250) * 250 : Math.ceil(cap / 50) * 50;
  } else {
    yMax = rawMax > 10 ? Math.ceil(rawMax / 5) * 5 : rawMax > 2 ? Math.ceil(rawMax) : 2.5;
  }

  const formatTick = (v: number): string => {
    if (kind === 'error') return `${v === 0 ? '0.0' : Math.round(v)}%`;
    if (kind === 'latency') return v >= 1000 ? `${(v / 1000).toFixed(1)}s` : `${Math.round(v)}ms`;
    return v === 0 ? '0.0' : v >= 5 ? `${Math.round(v)}` : v.toFixed(1);
  };

  const baselineVal = kind === 'error' ? 5 : kind === 'latency' ? baselineLatencyMs : 0;
  const baselineY = padT + innerH - (Math.min(yMax, baselineVal) / yMax) * innerH;

  let peakIdx = 0;
  let peakVal = -1;
  rawVals.forEach((v, idx) => {
    if (v >= peakVal) {
      peakVal = v;
      peakIdx = idx;
    }
  });

  const coords = rawVals.map((v, i) => {
    const x = series.length === 1 ? padL + innerW / 2 : padL + (i / (series.length - 1)) * innerW;
    const y = padT + innerH - (Math.min(yMax, Math.max(0, v)) / yMax) * innerH;
    return { x, y, v, b: series[i] };
  });

  const linePath = coords
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`
      : '';

  const startTs = fmtShortTime(series[0]?.ts);
  const endTs = fmtShortTime(series[series.length - 1]?.ts);
  const active = hoverIdx !== null && coords[hoverIdx] ? coords[hoverIdx] : null;

  const strokeColor = kind === 'error' ? '#e5534b' : kind === 'latency' ? '#e07b39' : '#1fa971';
  const fillColor = kind === 'error' ? 'rgba(229, 83, 75, 0.16)' : 'rgba(224, 123, 57, 0.10)';

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-medium text-[#8a8f98]">{title}</span>
        {active && (
          <span className="font-mono text-[#f7f8f8]">
            {fmtShortTime(active.b.ts)} · {formatTick(active.v)}
          </span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-28 w-full select-none overflow-visible"
        onMouseLeave={() => onHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * W;
          const clamped = Math.max(padL, Math.min(padL + innerW, relX));
          const ratio = (clamped - padL) / innerW;
          const idx = Math.round(ratio * (series.length - 1));
          onHoverIdx(Math.max(0, Math.min(series.length - 1, idx)));
        }}
      >
        {[1, 0.5, 0].map((frac) => {
          const y = padT + innerH - frac * innerH;
          return (
            <g key={frac}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#1d1f24" strokeWidth="1" />
              <text
                x={padL - 6}
                y={y + 3.5}
                textAnchor="end"
                fill="#62666d"
                fontSize="10"
                fontFamily="ui-monospace, monospace"
              >
                {formatTick(yMax * frac)}
              </text>
            </g>
          );
        })}

        {kind !== 'rps' && (
          <g>
            <line
              x1={padL}
              y1={baselineY}
              x2={W - padR}
              y2={baselineY}
              stroke={kind === 'error' ? 'rgba(229,83,75,0.45)' : 'rgba(208,214,224,0.35)'}
              strokeWidth="1"
              strokeDasharray="4 4"
            />
            <text
              x={W - padR - 2}
              y={baselineY - 4}
              textAnchor="end"
              fill={kind === 'error' ? '#e5534b' : '#8a8f98'}
              fontSize="9.5"
            >
              {kind === 'error' ? 'SLO 5%' : 'baseline'}
            </text>
          </g>
        )}

        {kind === 'rps' ? (
          coords.map((p, i) => {
            const barW = Math.max(12, innerW / series.length - 6);
            const x = p.x - barW / 2;
            const barH = Math.max(2, padT + innerH - p.y);
            const isActive = hoverIdx === i;
            return (
              <rect
                key={i}
                x={x}
                y={padT + innerH - barH}
                width={barW}
                height={barH}
                rx={2.5}
                fill={p.b.error_pct > 50 ? '#c97a2b' : '#1fa971'}
                opacity={hoverIdx === null || isActive ? 0.92 : 0.45}
              />
            );
          })
        ) : (
          <>
            <path d={areaPath} fill={fillColor} />
            <path d={linePath} fill="none" stroke={strokeColor} strokeWidth="2.1" strokeLinejoin="round" />
          </>
        )}

        {active && (
          <line
            x1={active.x}
            y1={padT}
            x2={active.x}
            y2={padT + innerH}
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="1"
            strokeDasharray="2 2"
          />
        )}

        {peakVal > 0 && coords[peakIdx] && (
          <circle
            cx={coords[peakIdx].x}
            cy={coords[peakIdx].y}
            r="3.5"
            fill={strokeColor}
            stroke="#0c0d0f"
            strokeWidth="1.2"
          />
        )}
        {coords.length > 0 && (
          <circle
            cx={coords[coords.length - 1].x}
            cy={coords[coords.length - 1].y}
            r="3.5"
            fill="#f7f8f8"
            stroke="#0c0d0f"
            strokeWidth="1.2"
          />
        )}

        <text x={padL} y={H - 2} fill="#62666d" fontSize="9.5" fontFamily="ui-monospace, monospace">
          {startTs}
        </text>
        <text
          x={W - padR}
          y={H - 2}
          textAnchor="end"
          fill="#62666d"
          fontSize="9.5"
          fontFamily="ui-monospace, monospace"
        >
          {endTs}
        </text>
      </svg>
    </div>
  );
}

function ServiceTelemetryCard({
  svc,
  highlighted,
  onSelect,
  onInvestigate,
}: {
  svc: ServiceTelemetry;
  highlighted: boolean;
  onSelect: () => void;
  onInvestigate?: (prompt: string) => void;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const baselineLat = svc.baseline_p95_ms || 32;
  const latDelta = Math.round(svc.p95_ms - baselineLat);
  const errDelta = svc.error_pct;
  const failing = isFailingStatus(svc.status) || svc.error_pct >= 5;
  const slow = !failing && isDegradedStatus(svc.status);

  return (
    <div
      onClick={onSelect}
      className={`cursor-pointer rounded-[12px] border p-5 transition ${
        highlighted
          ? 'border-[#5e6ad2] bg-[#11131a] shadow-[0_0_0_1px_rgba(94,106,210,0.4)]'
          : failing
            ? 'border-rose-500/35 bg-[#110e10] hover:border-rose-400/60'
            : 'border-[#23252a] bg-[#0e0f12] hover:border-[#343740]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-base font-semibold text-[#f7f8f8]">{svc.name}</span>
          {svc.is_origin && (
            <span className="rounded-full border border-rose-500/60 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rose-200">
              ORIGIN
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
              failing
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                : slow
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-[#27a644]/40 bg-[#27a644]/10 text-[#66d98a]'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${failing ? 'bg-rose-500' : slow ? 'bg-amber-400' : 'bg-[#27a644]'}`}
            />
            {failing ? 'Errors' : slow ? 'Slow' : 'Healthy'}
          </span>
          {onInvestigate && failing && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onInvestigate(
                  `Investigate elevated errors on Online Boutique ${svc.name} (${svc.error_pct.toFixed(1)}% error ratio, p95=${svc.p95_ms}ms, rps=${svc.rps.toFixed(2)}). Check Chaos Mesh experiments, logs, and recent commits in shree1071/online-boutique-chaos.`,
                );
              }}
              className="inline-flex items-center gap-1 rounded-[6px] border border-[#5e6ad2]/50 bg-[#5e6ad2]/15 px-2.5 py-1 text-[11px] font-medium text-[#b8c0ff] hover:bg-[#5e6ad2]/30"
            >
              <Sparkles className="h-3 w-3" /> Investigate
            </button>
          )}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-4 border-b border-[#1c1e24] pb-4">
        <div>
          <div className="text-[11px] text-[#8a8f98]">Error ratio</div>
          <div className="mt-0.5 font-mono text-2xl font-bold text-[#f7f8f8]">
            {svc.error_pct.toFixed(svc.error_pct >= 10 ? 0 : 1)}%
          </div>
          <div
            className={`mt-0.5 font-mono text-[11px] ${errDelta > 0 ? 'text-rose-400' : 'text-[#62666d]'}`}
          >
            {errDelta > 0 ? `▲ ${errDelta.toFixed(1)} pts` : '≈ baseline'}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#8a8f98]">p95 latency</div>
          <div className="mt-0.5 font-mono text-2xl font-bold text-[#f7f8f8]">{Math.round(svc.p95_ms)}ms</div>
          <div
            className={`mt-0.5 font-mono text-[11px] ${latDelta > 15 ? 'text-amber-300' : latDelta < -10 ? 'text-[#27a644]' : 'text-[#62666d]'}`}
          >
            {latDelta === 0 ? '≈ baseline' : latDelta > 0 ? `▲ +${latDelta}ms` : `▼ ${Math.abs(latDelta)}ms`}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#8a8f98]">Requests/s</div>
          <div className="mt-0.5 font-mono text-2xl font-bold text-[#f7f8f8]">{svc.rps.toFixed(2)}</div>
          <div className="mt-0.5 text-[11px] text-[#62666d]">throughput</div>
        </div>
      </div>

      <div className="mt-4 space-y-4">
        <LargeMetricChart
          title="Error ratio · 100s"
          buckets={svc.buckets || []}
          baselineLatencyMs={baselineLat}
          hoverIdx={hoverIdx}
          onHoverIdx={setHoverIdx}
          kind="error"
        />
        <LargeMetricChart
          title="p95 latency · 100s"
          buckets={svc.buckets || []}
          baselineLatencyMs={baselineLat}
          hoverIdx={hoverIdx}
          onHoverIdx={setHoverIdx}
          kind="latency"
        />
        <LargeMetricChart
          title="Requests/s · 100s"
          buckets={svc.buckets || []}
          baselineLatencyMs={baselineLat}
          hoverIdx={hoverIdx}
          onHoverIdx={setHoverIdx}
          kind="rps"
        />
      </div>
    </div>
  );
}

export function LiveTelemetryAtlas({
  notice,
  openIncident,
  project,
  notification,
  inputs,
  service,
  onService,
  inspector,
  onSnapshot,
  onInvestigate,
  onDetected,
  onResearchDetected,
}: Props) {
  const [frame, setSnap] = useState<TelemetrySnapshot | null>(null);
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const stale = frame && expired(frame, now);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const signal = autoRefresh ? notice : undefined;
  const snap = useMemo(() => stale ? null : storefrontFrame(frame, signal), [frame, stale, signal]);
  useEffect(() => {
    onSnapshot?.(snap);
    return () => onSnapshot?.(null);
  }, [snap, onSnapshot]);
  const [faultError, setFaultError] = useState('');
  const [chaos, setChaos] = useState<BoutiqueChaosStatus | null>(null);
  const [chaosBusy, setChaosBusy] = useState(false);
  const selectedService = serviceId(service);
  const setSelectedService = (name: string | null) => onService(name ?? '');
  const [geometry, setEdgeGeoms] = useState<ComputedEdgeGeom[]>([]);

  const [hoverHeat, setHoverHeat] = useState<{
    svc: string;
    ts: string;
    error_pct: number;
    p95_ms: number;
    rps: number;
    also: string[];
  } | null>(null);

  const mapRef = useRef<HTMLElement>(null);
  const [expanded, expand] = useState(false);
  const [impact, showImpact] = useState(false);
  const [hovered, hoverNode] = useState('');
  const [motion, animate] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [visible, setVisible] = useState(true);
  const faultMenu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const update = () => expand(document.fullscreenElement === mapRef.current);
    const dismiss = (e: Event) => {
      if (faultMenu.current && !faultMenu.current.contains(e.target as Node)) faultMenu.current.open = false;
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && faultMenu.current) faultMenu.current.open = false;
    };
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  useEffect(() => {
    if (!selectedService) showImpact(false);
  }, [selectedService]);
  const canvasRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const refreshSnap = useCallback(() => {
    api
      .getTelemetry()
      .then((d) => setSnap((old) => latest(old, d)))
      .catch(() => {});
    api
      .getChaosStatus()
      .then((c) => setChaos(c))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    refreshSnap();

    if (!autoRefresh) {
      return () => {
        active = false;
      };
    }

    const handleFrame = (rawData: string) => {
      if (!active) return;
      try {
        const next = JSON.parse(rawData) as TelemetrySnapshot;
        setSnap((old) => latest(old, next));
      } catch {
        // ignore malformed SSE chunk
      }
    };

    if (sandbox()) {
      const timer = window.setInterval(refreshSnap, 2000);
      return () => {
        active = false;
        window.clearInterval(timer);
      };
    }
    const es = new EventSource('/api/telemetry/stream');
    // Backend emits named SSE frames ("event: telemetry"); handle both named and unnamed frames.
    es.addEventListener('telemetry', (ev) => handleFrame((ev as MessageEvent).data));
    es.onmessage = (msg) => handleFrame(msg.data);
    return () => {
      active = false;
      es.close();
    };
  }, [autoRefresh, refreshSnap]);

  const triggerQuickChaos = async (fault: string) => {
    if (faultMenu.current) faultMenu.current.open = false;
    setChaosBusy(true);
    try {
      setFaultError('');
      const result = await api.injectChaosFault(fault, fault !== 'recover');
      void refreshSnap();
      if (result.incident) {
        const next = await api.getTelemetry().catch(() => null);
        if (next) setSnap((old) => latest(old, next));
        onDetected?.(
          result.incident,
          fault,
          next ?? {
            checked_at: result.incident.started_at,
            healthy: false,
            running: false,
            http_status: 0,
            services: [],
            edges: [],
            containers: [],
            events: [],
            error: 'Telemetry unavailable',
          },
        );
      } else if (fault !== 'recover')
        setFaultError(result.trigger_error || 'No incident was created. Check the monitor.');
    } catch (error) {
      setFaultError(error instanceof Error ? error.message : 'Could not run this experiment.');
    } finally {
      setChaosBusy(false);
    }
  };

  const services = useMemo<ServiceTelemetry[]>(() => {
    const raw = snap?.services ?? [];
    return [...raw].sort((a, b) => a.name.localeCompare(b.name));
  }, [snap]);

  const edges = useMemo<ServiceEdge[]>(() => {
    const raw = snap?.edges ?? [];
    return raw;
  }, [snap]);

  // Traffic samples change every poll. Measure the DOM only when the topology or card size changes.
  const topologyKey = JSON.stringify([
    services.map((s) => [s.name, layerForService(s)]),
    edges.map((e) => [e.from, e.to]),
  ]);
  const edgeRef = useRef(edges);
  useLayoutEffect(() => {
    edgeRef.current = edges;
  }, [edges]);
  const recomputeEdges = useCallback(() => {
    const box = canvasRef.current;
    if (!box) return;
    const boxRect = box.getBoundingClientRect();
    if (boxRect.width < 10 || boxRect.height < 10) return;

    const nextGeoms: ComputedEdgeGeom[] = [];
    for (const edge of edgeRef.current) {
      const fromEl = nodeRefs.current[edge.from];
      const toEl = nodeRefs.current[edge.to];
      if (!fromEl || !toEl) continue;
      const r1 = fromEl.getBoundingClientRect();
      const r2 = toEl.getBoundingClientRect();

      const x1 = r1.right - boxRect.left;
      const y1 = r1.top + r1.height * 0.52 - boxRect.top;
      const x2 = r2.left - boxRect.left - 4;
      const y2 = r2.top + r2.height * 0.52 - boxRect.top;
      const dx = Math.max(36, (x2 - x1) * 0.5);
      const c1x = x1 + dx;
      const c2x = x2 - dx;
      // Route cross-layer edges underneath intermediate columns so they never cross card text.
      const isCrossCol = edge.from === 'frontend' && edge.to === 'catalog';
      const c1y = isCrossCol ? y1 + 110 : y1;
      const c2y = isCrossCol ? y2 + 52 : y2;
      const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      // Evaluate cubic Bezier midpoint at t=0.5
      const midX = 0.125 * x1 + 0.375 * c1x + 0.375 * c2x + 0.125 * x2;
      const midY = 0.125 * y1 + 0.375 * c1y + 0.375 * c2y + 0.125 * y2;
      const isErr = !edge.healthy || edge.error_pct >= 5;
      nextGeoms.push({ key: `${edge.from}>${edge.to}`, edge, d, midX, midY, isErr });
    }

    setEdgeGeoms(nextGeoms);
  }, []);

  useLayoutEffect(() => {
    recomputeEdges();
    const box = canvasRef.current;
    if (!box) return;
    const ro = new ResizeObserver(() => recomputeEdges());
    ro.observe(box);
    for (const card of Object.values(nodeRefs.current)) if (card) ro.observe(card);
    return () => ro.disconnect();
  }, [recomputeEdges, topologyKey]);

  const edgeGeoms = useMemo(() => {
    const samples = new Map(edges.map((edge) => [edge.from + '>' + edge.to, edge]));
    return geometry.flatMap((g) => {
      const edge = samples.get(g.key);
      return edge ? [{ ...g, edge, isErr: !edge.healthy || edge.error_pct >= 5 }] : [];
    });
  }, [geometry, edges]);
  const loaded = !!snap && services.length > 0;
  useEffect(() => {
    if (!loaded || !canvasRef.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(canvasRef.current);
    return () => observer.disconnect();
  }, [loaded]);
  const focus = mapFocus(edges, selectedService);
  const active = selectedService || hovered;
  const emphasis = (e: ServiceEdge) =>
    impact && selectedService
      ? focus.links.has(e.from + '>' + e.to)
      : !!active && (e.from === active || e.to === active);
  useEffect(() => {
    const card = nodeRefs.current[selectedService];
    const scroller = canvasRef.current?.parentElement;
    if (!card || !scroller) return;
    const center = () => {
      const a = card.getBoundingClientRect(),
        b = scroller.getBoundingClientRect();
      if (a.left < b.left || a.right > b.right)
        scroller.scrollLeft += a.left - b.left - (b.width - a.width) / 2;
    };
    const ro = new ResizeObserver(center);
    ro.observe(scroller);
    center();
    return () => ro.disconnect();
  }, [selectedService, loaded]);
  const totalRps = services.reduce((acc, s) => acc + s.rps, 0);
  const failingCount = services.filter((s) => s.status !== 'healthy').length;
  const research = (prompt: string, target: string) => snap && onInvestigate?.(prompt, target, snap);
  const originSvc = services.find((s) => s.is_origin)?.name || '';
  const atRisk = callersAtRisk(services, edges, originSvc);
  useEffect(() => {
    showImpact(!!originSvc && selectedService === originSvc);
  }, [selectedService, originSvc]);
  const worstSvc = useMemo(() => [...services].sort((a, b) => b.error_pct - a.error_pct)[0], [services]);

  // Aurora-inspired Impact Radius & Single Point of Failure (SPOF) analysis computed strictly from live edges.
  const { callersBySvc, depsBySvc, spofSet } = useMemo(() => {
    const callers = new Map<string, string[]>();
    const deps = new Map<string, string[]>();
    for (const e of edges) {
      callers.set(e.to, [...(callers.get(e.to) ?? []), e.from]);
      deps.set(e.from, [...(deps.get(e.from) ?? []), e.to]);
    }
    const spofs = new Set<string>();
    for (const [svc, list] of callers.entries()) {
      if (list.length >= 2) spofs.add(svc);
    }
    return { callersBySvc: callers, depsBySvc: deps, spofSet: spofs };
  }, [edges]);
  const focusSvc = selectedService || originSvc || '';
  const focusCallers = focusSvc ? callersBySvc.get(focusSvc) ?? [] : [];
  const focusDeps = focusSvc ? depsBySvc.get(focusSvc) ?? [] : [];

  const entryNodes = services.filter((s) => layerForService(s) === 'ENTRY');
  const l1Nodes = services.filter((s) => layerForService(s) === 'L1');
  const l2Nodes = services.filter((s) => layerForService(s) === 'L2');
  const downNodes = services.filter((s) => layerForService(s) === 'DOWNSTREAM');

  const heatmapServices = useMemo(
    () => [...services].sort((a, b) => a.name.localeCompare(b.name)),
    [services],
  );
  const sortedBySeverity = useMemo(
    () =>
      [...services].sort((a, b) => {
        if (b.error_pct !== a.error_pct) return b.error_pct - a.error_pct;
        return b.p95_ms - a.p95_ms;
      }),
    [services],
  );

  const heatTimestamps = heatmapServices[0]?.buckets ?? [];
  const tsStart = fmtClockTime(heatTimestamps[0]?.ts);
  const tsMid = fmtClockTime(heatTimestamps[Math.floor(heatTimestamps.length / 2)]?.ts);
  const tsEnd = fmtClockTime(heatTimestamps[heatTimestamps.length - 1]?.ts);

  const renderNodeCard = (svc: ServiceTelemetry) => {
    const isErr = isFailingStatus(svc.status) || svc.error_pct >= 5;
    const risk = !isErr && atRisk.has(svc.name);
    const isSlow = !isErr && (risk || isDegradedStatus(svc.status));
    const selected = selectedService === svc.name;
    const related =
      selected ||
      (!impact && hovered === svc.name) ||
      edges.some((e) => emphasis(e) && (e.from === svc.name || e.to === svc.name));
    const Glyph =
      (
        {
          frontend: Globe,
          checkout: ShoppingCart,
          cart: ShoppingCart,
          payment: CreditCard,
          shipping: Truck,
          catalog: Package,
          currency: Coins,
          inventory: Database,
          recommendation: Waypoints,
        } as Record<string, typeof Globe>
      )[svc.name] ?? Boxes;
    const state =
      svc.status === 'offline'
        ? 'unknown'
        : svc.status === 'down'
          ? 'down'
          : isSlow
            ? 'degraded'
            : isErr
              ? 'errors'
              : 'healthy';

    return (
      <div
        key={svc.name}
        ref={(el) => {
          nodeRefs.current[svc.name] = el;
        }}
        onMouseEnter={() => hoverNode(svc.name)}
        onMouseLeave={() => hoverNode('')}
        data-map-state={state}
        data-muted={!!active && !related}
        role="button"
        tabIndex={0}
        aria-label={'Inspect ' + svc.name}
        aria-pressed={selected}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setSelectedService(selected ? null : svc.name);
          }
        }}
        onClick={() => setSelectedService(selected ? null : svc.name)}
        className={`atlas-node relative cursor-pointer rounded-[12px] border p-2.5 transition ${
          isErr
            ? 'border-rose-500/80 bg-[#170c0d] shadow-[0_0_24px_rgba(244,63,94,0.18)]'
            : isSlow
              ? 'border-amber-500/60 bg-[#14110b]'
              : selected
                ? 'border-[#5e6ad2]/80 bg-[#11131a]'
                : 'border-[#25272e] bg-[#101114] hover:border-[#3c404b]'
        }`}
      >
        <div className="atlas-name">
          <Glyph size={15} />
          <strong>{svc.name}</strong>
          {spofSet.has(svc.name) && (
            <span
              title={`Single point of failure — ${(callersBySvc.get(svc.name) ?? []).length} direct callers`}
              className="ml-1 rounded border border-amber-500/35 bg-amber-500/10 px-1 py-0 text-[9px] font-mono font-medium uppercase text-amber-300"
            >
              SPOF
            </span>
          )}
          <span title={risk ? 'Depends on ' + originSvc : state} aria-label={risk ? 'At risk' : state}>
            {svc.is_origin ? 'Origin' : risk ? 'At risk' : state === 'healthy' ? '' : state}
          </span>
        </div>
        <div className="atlas-metrics mt-3 grid grid-cols-[1fr_1fr_1fr_46px] items-end gap-1">
          <div className="min-w-0">
            <div className="text-[10px] text-[#62666d]">req/s</div>
            <div className="mt-0.5 font-mono text-[11px] font-semibold text-[#f7f8f8]">
              {svc.rps >= 10 ? svc.rps.toFixed(1) : svc.rps.toFixed(2)}
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[10px] text-[#62666d]">errors</div>
            <div
              className={`mt-0.5 font-mono text-[11px] font-semibold ${svc.error_pct >= 5 ? 'text-rose-400' : 'text-[#d0d6e0]'}`}
            >
              {snap !== frame && svc.status === 'down' && svc.error_pct === 0
                ? 'Pending' : svc.error_pct.toFixed(svc.error_pct >= 10 ? 0 : 1) + '%'}
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[10px] text-[#62666d]">p95</div>
            <div
              className={`mt-0.5 font-mono text-[11px] font-semibold ${svc.p95_ms >= 220 ? 'text-amber-300' : 'text-[#f7f8f8]'}`}
            >
              {Math.round(svc.p95_ms)}ms
            </div>
          </div>
          <div className="flex flex-col items-end overflow-hidden">
            <div className="whitespace-nowrap text-[9.5px] text-[#62666d]">trend</div>
            <div className="mt-1">
              <MiniNodeSparkline buckets={svc.buckets || []} isError={isErr} />
            </div>
          </div>
        </div>
      </div>
    );
  };

  if (!snap || !services.length)
    return (
      <div role="status" className="linear-inset p-4 text-sm text-zinc-300">
        <BoutiqueNotice notice={signal} open={openIncident} />
        <strong>{stale ? 'Telemetry stale · health unknown' : 'Waiting for service telemetry'}</strong>
        {frame && (
          <p>
            Last check {fmtClockTime(frame.checked_at)} · {frame.error || 'No current observations'}
          </p>
        )}
        <button
          className="mt-2 text-indigo-300"
          onClick={() => {
            setAutoRefresh(true);
            refreshSnap();
          }}
        >
          Refresh telemetry
        </button>
      </div>
    );
  return (
    <div className="space-y-6">
      {inputs?.(snap)}
      {/* 1. LIVE SERVICE MAP — Online Boutique 9-service architecture + Chaos Mesh controls */}
      <section ref={mapRef} className="atlas-shell">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 text-xs font-semibold uppercase tracking-[0.08em] text-[#8a8f98]">
            <GitBranch className="h-4 w-4 text-[#828fff]" />
            <span className="atlas-title">Online Boutique</span>
            <span className="atlas-tag">{sandbox() ? 'Demo' : autoRefresh ? 'Live' : 'Paused'}</span>
            <a
              href={`https://github.com/${chaos?.repo || 'shree1071/online-boutique-chaos'}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-[#262830] bg-[#121318] px-2.5 py-0.5 font-mono text-[10px] font-normal normal-case tracking-normal text-[#828fff] hover:text-white"
            >
              {chaos?.repo || 'shree1071/online-boutique-chaos'}
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
          </div>
          <div className="atlas-controls flex flex-wrap items-center gap-4 text-xs text-[#8a8f98]">
            <select
              className="max-w-40 rounded-md border border-zinc-700 bg-zinc-900 p-1.5 text-zinc-200"
              aria-label="Find service"
              value={selectedService}
              onChange={(e) => onService(e.target.value)}
            >
              <option value="">All services</option>
              {services.map((s) => (
                <option key={s.name}>{s.name}</option>
              ))}
              {project?.nodes
                .filter((n) => !services.some((s) => s.name === n))
                .map((n) => (
                  <option value={n} key={n}>
                    {n} · GitHub only
                  </option>
                ))}
            </select>
            <span className="font-mono">updated {fmtClockTime(snap?.checked_at)}</span>
            <label className="flex cursor-pointer items-center gap-1.5 text-[#d0d6e0]">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#5e6ad2]"
              />
              Auto-refresh 2s
            </label>
            <button
              title={motion ? 'Pause traffic animation' : 'Animate traffic'}
              aria-label={motion ? 'Pause traffic animation' : 'Animate traffic'}
              onClick={() => animate(!motion)}
            >
              {motion ? <Pause size={14} /> : <Play size={14} />}
            </button>
            {document.fullscreenEnabled && (
              <button
                title={expanded ? 'Exit full screen' : 'Full screen'}
                aria-label={expanded ? 'Exit full screen' : 'Full screen'}
                onClick={() =>
                  void (expanded ? document.exitFullscreen() : mapRef.current?.requestFullscreen())?.catch(
                    () => setFaultError('Full screen unavailable'),
                  )
                }
              >
                {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
            )}
          </div>
        </div>

        <BoutiqueNotice notice={signal} open={openIncident} />
        {/* Summary pills + Quick Chaos Mesh Bar */}
        <div className="atlas-summary flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full border border-[#23252a] bg-[#121316] px-3 py-1 font-medium text-[#d0d6e0]">
              {services.length} services
            </span>
            <span className="rounded-full border border-[#23252a] bg-[#121316] px-3 py-1 font-mono text-[#d0d6e0]">
              {totalRps.toFixed(1)} req/s total
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium ${
                failingCount > 0
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                  : 'border-[#27a644]/40 bg-[#27a644]/10 text-[#7ce39c]'
              }`}
            >
              <span className={`h-2 w-2 rounded-full ${failingCount > 0 ? 'bg-rose-500' : 'bg-[#27a644]'}`} />
              {failingCount > 0 ? `${failingCount} failing or slow` : sandbox() ? 'Sample services healthy' : 'All services healthy'}
            </span>
            {atRisk.size > 0 && (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-amber-300">
                {atRisk.size} at risk · {[...atRisk].join(', ')}
              </span>
            )}
            {originSvc && (
              <button
                className="atlas-origin"
                onClick={() => {
                  onService(originSvc);
                  showImpact(true);
                }}
              >
                Origin · {originSvc} →
              </button>
            )}
            {focusSvc && (focusCallers.length > 0 || focusDeps.length > 0) && (
              <span
                className="hidden items-center gap-1.5 rounded-full border border-[#25272e] bg-[#101114] px-2.5 py-1 text-[10px] text-[#9aa3b2] lg:inline-flex"
                title={`Aurora-style impact radius for ${focusSvc}`}
              >
                <span className="font-mono text-[#c5cbff]">{focusSvc}</span>
                {focusCallers.length > 0 && (
                  <span>
                    ← callers: <strong className="font-mono text-[#f7f8f8]">{focusCallers.join(', ')}</strong>
                  </span>
                )}
                {focusDeps.length > 0 && (
                  <span>
                    → deps: <strong className="font-mono text-[#d0d6e0]">{focusDeps.join(', ')}</strong>
                  </span>
                )}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {faultError && (
              <span role="alert" className="text-amber-300">
                {faultError}
              </span>
            )}
            {sandbox() && !failingCount && (
              <button
                className="rounded-md border border-rose-400/40 bg-rose-500/10 px-2.5 py-1 font-semibold text-rose-200"
                disabled={chaosBusy}
                onClick={() => void triggerQuickChaos('website')}
              >
                Simulate website outage
              </button>
            )}
            <details className="atlas-fault" ref={faultMenu}>
              <summary>
                {sandbox() ? 'More scenarios' : 'Inject fault'}
                <ChevronDown size={13} />
              </summary>
              <div>
                <button
                  disabled={chaosBusy}
                  onClick={() => void triggerQuickChaos('pod-kill')}
                  className={`inline-flex items-center gap-1 rounded-[6px] border px-2.5 py-1 font-medium transition ${
                    snap?.fault_mode === 'pod-kill'
                      ? 'border-rose-500 bg-rose-500/20 text-rose-200'
                      : 'border-[#26282e] bg-[#121316] text-[#d0d6e0] hover:border-rose-500/50'
                  }`}
                >
                  <Zap className="h-3 w-3 text-rose-400" /> PodChaos (payment)
                </button>
                <button
                  disabled={chaosBusy}
                  onClick={() => void triggerQuickChaos('network-delay')}
                  className={`inline-flex items-center gap-1 rounded-[6px] border px-2.5 py-1 font-medium transition ${
                    snap?.fault_mode === 'network-delay'
                      ? 'border-amber-500 bg-amber-500/20 text-amber-200'
                      : 'border-[#26282e] bg-[#121316] text-[#d0d6e0] hover:border-amber-500/50'
                  }`}
                >
                  <Zap className="h-3 w-3 text-amber-400" /> NetworkDelay
                </button>
                <button
                  disabled={chaosBusy}
                  onClick={() => void triggerQuickChaos('cpu-stress')}
                  className={`inline-flex items-center gap-1 rounded-[6px] border px-2.5 py-1 font-medium transition ${
                    snap?.fault_mode === 'cpu-stress'
                      ? 'border-amber-500 bg-amber-500/20 text-amber-200'
                      : 'border-[#26282e] bg-[#121316] text-[#d0d6e0] hover:border-amber-500/50'
                  }`}
                >
                  <Zap className="h-3 w-3 text-amber-400" /> StressChaos (redis)
                </button>
              </div>
            </details>
            {failingCount > 0 && (
              <>
                <button
                  disabled={chaosBusy}
                  onClick={() => void triggerQuickChaos('recover')}
                  className="inline-flex items-center gap-1 rounded-[6px] border border-[#27a644]/50 bg-[#27a644]/15 px-2.5 py-1 font-medium text-[#7ce39c] hover:bg-[#27a644]/25"
                >
                  <RotateCcw className="h-3 w-3" /> Recover
                </button>
                {onInvestigate && (
                  <button
                    onClick={() =>
                      onResearchDetected?.(snap?.fault_mode ?? '') ||
                      research(
                        `Live Chaos Mesh incident on Online Boutique: fault=${snap?.fault_mode || 'outage'}, origin=${originSvc || 'payment'}, error=${worstSvc?.error_pct.toFixed(1)}%. Inspect traces, logs, Chaos Mesh CRDs, and shree1071/online-boutique-chaos commits.`,
                        originSvc || worstSvc?.name || 'payment',
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-[6px] bg-[#5e6ad2] px-2.5 py-1 font-medium text-white hover:bg-[#6e7ae2]"
                  >
                    <Search className="h-3 w-3" /> Research issue
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {notification(snap)}
        {project && (
          <details className="mt-3 text-xs text-zinc-400">
            <summary className="cursor-pointer text-indigo-300">
              GitHub coverage · {project.nodes.filter((n) => services.some((s) => s.name === n)).length}/
              {project.nodes.length} matched to metrics · inspect declared dependencies
            </summary>
            <div className="my-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {project.nodes.map((id) => (
                <button
                  className="rounded-lg border border-zinc-800 bg-zinc-900 p-2 text-left"
                  key={id}
                  onClick={() => onService(id)}
                >
                  <strong className="text-zinc-100">{id}</strong> ·{' '}
                  {services.find((s) => s.name === id)?.status ?? 'No telemetry'}
                  <div className="mt-1">
                    {project.edges
                      .filter(([a]) => a === id)
                      .map(([, b]) => '→ ' + b)
                      .join(' ') || 'No declared dependencies'}
                  </div>
                </button>
              ))}
            </div>
          </details>
        )}
        <div className="atlas-workspace">
          {/* 4-column Online Boutique topology with live DOM-measured curved Bezier SVG paths */}
          <div className="atlas-scroll">
            <div ref={canvasRef} className="atlas-canvas">
              <svg width="100%" height="100%" className="pointer-events-none absolute inset-0 z-10">
                <defs>
                  <marker id="arrow-ok" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                    <path d="M0,0 L6,3 L0,6 Z" fill="#3b82f6" />
                  </marker>
                  <marker id="arrow-err" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                    <path d="M0,0 L6,3 L0,6 Z" fill="#ef4444" />
                  </marker>
                </defs>

                {edgeGeoms.map((g) => {
                  const highlighted = emphasis(g.edge);
                  const strokeW = Math.min(4.2, Math.max(1.3, 1.1 + g.edge.rps / 5));
                  return (
                    <g key={g.key}>
                      <path
                        id={`ob-${g.key}`}
                        d={g.d}
                        fill="none"
                        stroke={g.isErr ? '#ef4444' : highlighted ? '#a5b4fc' : '#475569'}
                        strokeWidth={g.isErr ? Math.max(2.6, strokeW) : strokeW}
                        opacity={highlighted ? 1 : active ? 0.19 : g.isErr ? 1 : 0.78}
                        markerEnd={g.isErr ? 'url(#arrow-err)' : 'url(#arrow-ok)'}
                      />
                      {motion && visible && (!active || highlighted) && g.edge.rps > 0 && (
                        <circle r={g.isErr ? 3.5 : 2.8} fill={g.isErr ? '#f87171' : '#60a5fa'}>
                          <animateMotion dur={g.isErr ? '1.3s' : '2.4s'} repeatCount="indefinite">
                            <mpath href={`#ob-${g.key}`} />
                          </animateMotion>
                        </circle>
                      )}
                    </g>
                  );
                })}
              </svg>

              {/* Midpoint floating edge pills matching reference topology */}
              <div className="pointer-events-none absolute inset-0 z-20">
                {edgeGeoms
                  .filter((g) => (active ? emphasis(g.edge) : LABELED_EDGES.has(g.key) || g.isErr))
                  .map((g) => (
                    <span
                      key={`lbl-${g.key}`}
                      style={{ left: `${g.midX}px`, top: `${g.midY}px`, transform: 'translate(-50%, -50%)' }}
                      className={`absolute whitespace-nowrap rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold shadow ${
                        g.isErr
                          ? 'border-rose-500/75 bg-[#2b0c10]/95 text-rose-200'
                          : 'border-[#252830] bg-[#121318]/90 text-[#9aa1ad]'
                      }`}
                    >
                      {g.edge.error_pct >= 5
                        ? Math.round(g.edge.error_pct) + '%'
                        : Number(g.edge.rps.toFixed(1)) + '/s'}
                    </span>
                  ))}
              </div>

              <div className="atlas-lanes">
                {/* ENTRY */}
                <div className="flex flex-col justify-between rounded-[10px] border border-[#1a1b20] bg-[#0c0d10]/85 p-2">
                  <div className="mb-3 text-center text-[10px] font-semibold uppercase tracking-[0.12em] text-[#62666d]">
                    ENTRY
                  </div>
                  <div className="my-auto space-y-3">{entryNodes.map(renderNodeCard)}</div>
                  <div />
                </div>

                {/* SERVICES L1 */}
                <div className="flex flex-col justify-between rounded-[10px] border border-[#1a1b20] bg-[#0c0d10]/85 p-2">
                  <div className="mb-3 text-center text-[10px] font-semibold uppercase tracking-[0.12em] text-[#62666d]">
                    SERVICES · L1
                  </div>
                  <div className="my-auto space-y-5">{l1Nodes.map(renderNodeCard)}</div>
                  <div />
                </div>

                {/* SERVICES L2 */}
                <div className="rounded-[10px] border border-[#1a1b20] bg-[#0c0d10]/85 p-2">
                  <div className="mb-3 text-center text-[10px] font-semibold uppercase tracking-[0.12em] text-[#62666d]">
                    SERVICES · L2
                  </div>
                  <div className="space-y-3">{l2Nodes.map(renderNodeCard)}</div>
                </div>

                {/* DOWNSTREAM */}
                <div className="flex flex-col justify-between rounded-[10px] border border-[#1a1b20] bg-[#0c0d10]/85 p-2">
                  <div className="mb-3 text-center text-[10px] font-semibold uppercase tracking-[0.12em] text-[#62666d]">
                    DOWNSTREAM
                  </div>
                  <div className="my-auto space-y-5">{downNodes.map(renderNodeCard)}</div>
                  <div />
                </div>
              </div>
            </div>
          </div>

          {selectedService && (
            <aside className="atlas-detail" aria-label="Service details">
              <header>
                <strong>{selectedService}</strong>
                <button aria-label="Close service details" onClick={() => onService('')}>
                  <X size={16} />
                </button>
              </header>
              <button className="atlas-toggle" aria-pressed={impact} onClick={() => showImpact(!impact)}>
                {impact ? 'Show direct links' : 'Trace impact'} · {focus.callers.size} monitored callers
              </button>
              <div className="atlas-deps">
                <p>{impact ? 'Potentially affected callers' : 'Calls directly'}</p>
                {(impact ? [...focus.callers] : focus.dependencies).map((n) => (
                  <button key={n} onClick={() => onService(n)}>
                    {n} ↗
                  </button>
                ))}
                {!(impact ? focus.callers.size : focus.dependencies.length) && (
                  <small>No matching traffic links</small>
                )}
              </div>
              {inspector(snap, selectedService) ?? (
                <p className="text-xs text-amber-300">
                  No matching service for {service} in Online Boutique.
                </p>
              )}
              {snap.events
                ?.filter((e) => serviceId(e.service) === selectedService)
                .slice(-3)
                .map((e) => (
                  <div key={e.id} className="atlas-log">
                    {sandbox() ? 'Sample · ' : ''}
                    {e.source} · {e.level} · {e.message}
                  </div>
                ))}
            </aside>
          )}
        </div>
        <footer className="atlas-key">
          <span>Healthy</span>
          <span>Degraded</span>
          <span>Down / errors</span>
          <small>Arrows show call direction · Labels show req/s or error %</small>
        </footer>
      </section>

      {/* 2. ERROR RATIO HEATMAP — 9 Online Boutique Services */}
      <section className="rounded-[12px] border border-[#23252a] bg-[#0b0c0e] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.08em] text-[#8a8f98]">
            <Activity className="h-4 w-4 text-[#828fff]" />
            ERROR RATIO HEATMAP
          </div>
          <span className="text-xs text-[#62666d]">
            Latest 10 intervals · {sandbox() ? 'Sample telemetry' : 'Workbench telemetry'}
          </span>
        </div>

        <div className="relative mt-4 space-y-2 overflow-x-auto">
          <div className="flex items-center gap-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#62666d]">
            <div className="w-28 shrink-0" />
            <div className="flex-1" />
            <div className="w-28 shrink-0 text-left">PEAK</div>
          </div>

          {heatmapServices.map((svc) => {
            const cells = svc.buckets?.length
              ? svc.buckets
              : Array.from({ length: 10 }, () => ({
                  ts: new Date().toISOString(),
                  rps: 0,
                  error_pct: svc.error_pct,
                  p95_ms: svc.p95_ms,
                  requests: 0,
                  errors: 0,
                }));
            const peakPct = Math.max(
              svc.peak_error_pct || 0,
              svc.error_pct,
              ...cells.map((c) => c.error_pct),
            );

            return (
              <div key={svc.name} className="flex items-center gap-3">
                <button
                  onClick={() => setSelectedService(svc.name)}
                  className="w-28 shrink-0 truncate text-right text-xs font-semibold text-[#d0d6e0] hover:text-white"
                >
                  {svc.name}
                </button>
                <div className="grid flex-1 grid-cols-10 gap-1.5">
                  {cells.map((cell, idx) => {
                    const failingThen = heatmapServices
                      .filter(
                        (other) => other.name !== svc.name && (other.buckets?.[idx]?.error_pct ?? 0) >= 5,
                      )
                      .map((other) => `${other.name} ${(other.buckets?.[idx]?.error_pct ?? 0).toFixed(0)}%`);

                    return (
                      <div
                        key={idx}
                        onMouseEnter={() =>
                          setHoverHeat({
                            svc: svc.name,
                            ts: cell.ts,
                            error_pct: cell.error_pct,
                            p95_ms: cell.p95_ms,
                            rps: cell.rps,
                            also: failingThen,
                          })
                        }
                        onMouseLeave={() => setHoverHeat(null)}
                        onClick={() => setSelectedService(svc.name)}
                        className="h-7 cursor-pointer rounded-[4px] border border-white/[0.04] transition hover:scale-[1.03] hover:border-white/30"
                        style={{ backgroundColor: heatBg(cell) }}
                      />
                    );
                  })}
                </div>
                <div className="flex w-28 shrink-0 items-center gap-2">
                  <div className="h-3 flex-1 overflow-hidden rounded-[3px] bg-[#18191d]">
                    <div
                      className="h-full rounded-[3px] bg-[#dc382c] transition-all"
                      style={{ width: `${Math.min(100, peakPct)}%` }}
                    />
                  </div>
                  <span className="w-9 text-right font-mono text-xs font-semibold text-[#f7f8f8]">
                    {peakPct >= 1 ? `${Math.round(peakPct)}%` : '0'}
                  </span>
                </div>
              </div>
            );
          })}

          {hoverHeat && (
            <div className="pointer-events-none mt-2 inline-flex flex-wrap items-center gap-3 rounded-[8px] border border-[#2c2f37] bg-[#141519]/95 px-3.5 py-2 text-xs shadow-lg">
              <span className="font-semibold text-[#f7f8f8]">{hoverHeat.svc}</span>
              <span className="font-mono text-[#8a8f98]">{fmtClockTime(hoverHeat.ts)}</span>
              <span className="font-mono text-rose-300">Error ratio: {hoverHeat.error_pct.toFixed(1)}%</span>
              <span className="font-mono text-[#d0d6e0]">p95: {Math.round(hoverHeat.p95_ms)}ms</span>
              <span className="font-mono text-[#8a8f98]">{hoverHeat.rps.toFixed(2)} req/s</span>
              {hoverHeat.also.length > 0 && (
                <span className="text-[#8a8f98]">also failing then: {hoverHeat.also.join(', ')}</span>
              )}
            </div>
          )}

          <div className="flex items-center gap-3 pt-1">
            <div className="w-28 shrink-0" />
            <div className="flex flex-1 justify-between font-mono text-[11px] text-[#62666d]">
              <span>{tsStart}</span>
              <span>{tsMid}</span>
              <span>{tsEnd}</span>
            </div>
            <div className="w-28 shrink-0" />
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2 text-[11px] text-[#8a8f98]">
            <span>Error ratio</span>
            <div className="flex items-center gap-1">
              {['#222429', '#fcd5c5', '#f6aa85', '#ef7d57', '#d95736', '#b93822', '#7f1d1d'].map((c) => (
                <span key={c} className="inline-block h-3 w-6 rounded-[2px]" style={{ backgroundColor: c }} />
              ))}
            </div>
            <span className="font-mono text-[#d0d6e0]">0% → 100%</span>
            <span className="text-[#62666d]">grey = 0% error · click a cell or service name for detail</span>
          </div>
        </div>
      </section>

      {/* 3. SERVICES — Full-width 2-column grid of large telemetry charts */}
      <section className="rounded-[12px] border border-[#23252a] bg-[#0b0c0e] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.08em] text-[#8a8f98]">
            <AlertTriangle className="h-4 w-4 text-[#828fff]" />
            SERVICES
          </div>
          <span className="text-xs text-[#62666d]">
            sorted by severity · dashed = SLO / baseline · ● peak · hover syncs all three charts
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-2">
          {sortedBySeverity.map((svc) => (
            <ServiceTelemetryCard
              key={svc.name}
              svc={svc}
              highlighted={selectedService === svc.name}
              onSelect={() => setSelectedService(selectedService === svc.name ? null : svc.name)}
              onInvestigate={onInvestigate ? (prompt) => research(prompt, svc.name) : undefined}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
