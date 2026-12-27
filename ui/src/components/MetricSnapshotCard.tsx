import { useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, ExternalLink, Maximize2 } from 'lucide-react';
import type { MetricSnapshot } from '../types';

const SERIES_COLORS = ['#7aa2ff', '#34d399', '#f5a623', '#f87171', '#38bdf8', '#c084fc'];

export function parseMetricSnapshot(raw: string | undefined): MetricSnapshot | null {
  if (!raw || !raw.includes('"metric_snapshot"')) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<MetricSnapshot>;
    if (parsed?.kind === 'metric_snapshot' && Array.isArray(parsed.series) && typeof parsed.query === 'string') {
      return parsed as MetricSnapshot;
    }
  } catch {
    /* truncated or malformed JSON falls back to raw output */
  }
  return null;
}

function formatAxisNum(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
  if (abs === 0) return '0';
  if (abs < 1) return v.toFixed(2).replace(/\.?0+$/, '');
  if (Math.abs(v - Math.round(v)) < 0.05) return String(Math.round(v));
  return v.toFixed(1);
}

function formatUnit(v: number, unit?: string): string {
  const num = formatAxisNum(v);
  if (!unit) return num;
  if (unit === '%') return `${num}%`;
  return `${num} ${unit}`;
}

function formatShortTime(tsSec: number): string {
  const d = new Date(tsSec * 1000);
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit' });
}

function formatFullTime(tsSec: number): string {
  const d = new Date(tsSec * 1000);
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatRange(startSec: number, endSec: number): string {
  const s = new Date(startSec * 1000);
  const e = new Date(endSec * 1000);
  const sameDay = s.toDateString() === e.toDateString();
  const datePart = s.toLocaleDateString([], { month: '2-digit', day: '2-digit', year: '2-digit' });
  const endDate = e.toLocaleDateString([], { month: '2-digit', day: '2-digit', year: '2-digit' });
  if (sameDay) {
    return `${datePart}  ${formatFullTime(startSec)}  →  ${formatFullTime(endSec)}`;
  }
  return `${datePart} ${formatShortTime(startSec)}  →  ${endDate} ${formatShortTime(endSec)}`;
}

interface Props {
  snapshot: MetricSnapshot;
  evidenceId?: string;
  compact?: boolean;
  onExpand?: () => void;
}

export function MetricSnapshotCard({ snapshot, evidenceId, compact = false, onExpand }: Props) {
  const [queryOpen, setQueryOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const gradId = useMemo(
    () => `ms-grad-${Math.abs(hashText(snapshot.query + snapshot.start + (evidenceId ?? '')))}`,
    [snapshot.query, snapshot.start, evidenceId],
  );

  const copyQuery = async () => {
    try {
      await navigator.clipboard.writeText(snapshot.query);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard may be blocked in insecure contexts */
    }
  };

  const chartW = compact ? 368 : 560;
  const chartH = compact ? 128 : 168;
  const padL = 40;
  const padR = 12;
  const padT = 14;
  const padB = 24;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const series = snapshot.series ?? [];
  const start = snapshot.start || series[0]?.points?.[0]?.ts || Math.floor(Date.now() / 1000) - 3600;
  const end = snapshot.end || series[0]?.points?.at(-1)?.ts || start + 60;
  const span = Math.max(1, end - start);

  const isCountUnit = /^(replicas?|restarts?|pods?|containers?|alerts?|count)$/i.test((snapshot.unit ?? '').trim());
  const { minVal, maxVal, isFlat } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) {
      for (const p of s.points) {
        if (p.value < lo) lo = p.value;
        if (p.value > hi) hi = p.value;
      }
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { minVal: 0, maxVal: 2, isFlat: true };
    const flat = Math.abs(hi - lo) < 1e-9;
    const baseLo = lo >= 0 ? 0 : lo * 1.1;
    let baseHi = hi <= baseLo ? baseLo + 1 : hi * 1.12;
    if (isCountUnit && baseLo === 0) {
      const top = Math.max(2, Math.ceil(hi));
      baseHi = top % 2 === 0 ? top : top + 1;
    }
    return { minVal: baseLo, maxVal: baseHi, isFlat: flat };
  }, [series, isCountUnit]);

  const toX = (ts: number) => Math.max(padL, Math.min(chartW - padR, padL + ((ts - start) / span) * plotW));
  const toY = (val: number) => padT + plotH - ((val - minVal) / (maxVal - minVal || 1)) * plotH;

  const primary = series[activeIdx ?? 0];
  const peakPoint = primary
    ? { x: toX(primary.peak_ts), y: toY(primary.peak), value: primary.peak, ts: primary.peak_ts }
    : null;
  const spikeBadge = useMemo(() => {
    if (!primary || primary.peak <= 0) return null;
    if (primary.baseline > 0) {
      const pct = ((primary.peak - primary.baseline) / primary.baseline) * 100;
      if (pct >= 15) return pct >= 200 ? `${(primary.peak / primary.baseline).toFixed(1)}× spike` : `+${Math.round(pct)}% peak`;
      return null;
    }
    return `0 → ${formatUnit(primary.peak, snapshot.unit)} spike`;
  }, [primary, snapshot.unit]);
  const panelMatch = snapshot.grafana_url?.match(/[?&]viewPanel=(\d+)/);
  const grafanaLabel = panelMatch ? `Panel #${panelMatch[1]}` : 'Explore';

  const hoverData = useMemo(() => {
    if (hoverX === null || !series.length) return null;
    const targetTS = start + ((hoverX - padL) / plotW) * span;
    const entries = series
      .map((s, idx) => {
        if (!s.points.length) return null;
        let best = s.points[0];
        let bestDist = Math.abs(best.ts - targetTS);
        for (const p of s.points) {
          const d = Math.abs(p.ts - targetTS);
          if (d < bestDist) {
            best = p;
            bestDist = d;
          }
        }
        return { name: s.name, color: SERIES_COLORS[idx % SERIES_COLORS.length], point: best, idx };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (!entries.length) return null;
    const snapTS = entries[0].point.ts;
    return { ts: snapTS, x: toX(snapTS), entries };
  }, [hoverX, series, start, span, plotW]);

  const handleMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const relX = ((e.clientX - rect.left) / rect.width) * chartW;
    if (relX < padL || relX > chartW - padR) {
      setHoverX(null);
      return;
    }
    setHoverX(relX);
  };

  const yTicks = [minVal, minVal + (maxVal - minVal) / 2, maxVal];
  const xTicks = [start, Math.round(start + span / 2), end];

  return (
    <div
      className={`overflow-hidden rounded-[12px] border border-[#2a2d35] bg-[#0f1116] text-[#e6e9ef] ${
        compact ? 'text-[12px]' : 'text-[13px]'
      }`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-[#1f2229] px-3.5 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate font-semibold text-[#f7f8f8]" title={snapshot.title}>
              {snapshot.title}
            </span>
            {evidenceId && (
              <span className="shrink-0 rounded-[4px] border border-[#5e6ad2]/40 bg-[#5e6ad2]/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#9cb0ff]">
                {evidenceId}
              </span>
            )}
            {spikeBadge && (
              <span className="shrink-0 rounded-full border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-300">
                {spikeBadge}
              </span>
            )}
          </div>
          {snapshot.description && (
            <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#9aa3b2]">
              {snapshot.description}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void copyQuery()}
            title="Copy PromQL query"
            aria-label="Copy PromQL query"
            className="rounded-[6px] p-1.5 text-[#8a8f98] transition hover:bg-[#1e2128] hover:text-[#f7f8f8]"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[#34d399]" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
          {onExpand && (
            <button
              type="button"
              onClick={onExpand}
              title="Open snapshot in side panel"
              aria-label="Expand snapshot"
              className="rounded-[6px] p-1.5 text-[#8a8f98] transition hover:bg-[#1e2128] hover:text-[#f7f8f8]"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          )}
          {snapshot.grafana_url && (
            <a
              href={snapshot.grafana_url}
              target="_blank"
              rel="noreferrer"
              title="Open exact query & window in Grafana Explore"
              aria-label="Open in Grafana Explore"
              className="inline-flex items-center gap-1 rounded-[6px] border border-[#2a2d35] bg-[#161922] px-2 py-1 text-[10px] font-medium text-[#d0d6e0] transition hover:border-[#f5a623]/50 hover:text-[#ffd27d]"
            >
              <ExternalLink className="h-3 w-3" />
              {!compact && <span>{grafanaLabel}</span>}
            </a>
          )}
        </div>
      </div>

      {/* Query + Time Range metadata (ResolveAI-inspired) */}
      <div className="space-y-1.5 px-3.5 pt-2.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <button
            type="button"
            onClick={() => setQueryOpen((o) => !o)}
            className="inline-flex items-center gap-1 text-[#8a8f98] transition hover:text-[#f7f8f8]"
          >
            <span className="w-[68px] text-left font-medium text-[#7b818c]">Query</span>
            {queryOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            <span className="font-mono text-[#c6cedd]">{snapshot.source || 'prometheus'}</span>
          </button>
          {snapshot.summary && (
            <span className="ml-auto rounded-full border border-[#262a33] bg-[#14171f] px-2 py-0.5 font-mono text-[10px] text-[#aeb7c9]">
              {snapshot.summary}
            </span>
          )}
        </div>
        {queryOpen && (
          <pre className="overflow-x-auto rounded-[6px] border border-[#23262f] bg-[#080a0e] px-2.5 py-2 font-mono text-[10px] leading-relaxed text-[#a8c0ff]">
            {snapshot.query}
          </pre>
        )}
        <div className="flex items-center gap-1 text-[#8a8f98]">
          <span className="w-[68px] shrink-0 font-medium text-[#7b818c]">Time Range</span>
          <span className="truncate font-mono text-[10px] text-[#d8dee9]">{formatRange(start, end)}</span>
        </div>
      </div>

      {/* Chart */}
      <div className="relative px-2 pb-2 pt-2">
        {series.length === 0 ? (
          <div className="rounded-[8px] border border-[#1f2229] bg-[#090b10] px-3 py-6 text-center text-[11px] text-[#7b818c]">
            No samples returned for this query and time window.
          </div>
        ) : (
          <>
            <svg
              ref={svgRef}
              viewBox={`0 0 ${chartW} ${chartH}`}
              role="img"
              aria-label={snapshot.title}
              className="h-auto w-full select-none"
              onMouseMove={handleMove}
              onMouseLeave={() => setHoverX(null)}
            >
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={SERIES_COLORS[(activeIdx ?? 0) % SERIES_COLORS.length]}
                    stopOpacity="0.28"
                  />
                  <stop
                    offset="100%"
                    stopColor={SERIES_COLORS[(activeIdx ?? 0) % SERIES_COLORS.length]}
                    stopOpacity="0.02"
                  />
                </linearGradient>
              </defs>

              {/* Gridlines & Y ticks */}
              {yTicks.map((t, i) => {
                const y = toY(t);
                return (
                  <g key={i}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={chartW - padR}
                      y2={y}
                      stroke="#20242d"
                      strokeWidth="1"
                    />
                    <text
                      x={padL - 6}
                      y={y + 3}
                      textAnchor="end"
                      fill="#767d8a"
                      fontSize="9"
                      fontFamily="ui-monospace, monospace"
                    >
                      {formatAxisNum(t)}
                    </text>
                  </g>
                );
              })}

              {/* X ticks */}
              {xTicks.map((t, i) => (
                <text
                  key={i}
                  x={i === 0 ? padL : i === xTicks.length - 1 ? chartW - padR : toX(t)}
                  y={chartH - 6}
                  textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}
                  fill="#767d8a"
                  fontSize="9"
                  fontFamily="ui-monospace, monospace"
                >
                  {formatShortTime(t)}
                </text>
              ))}

              {/* Area fill for primary/active series */}
              {primary && primary.points.length > 1 && (
                <path
                  d={
                    primary.points
                      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${toX(p.ts).toFixed(1)},${toY(p.value).toFixed(1)}`)
                      .join(' ') +
                    ` L${toX(primary.points.at(-1)!.ts).toFixed(1)},${(padT + plotH).toFixed(1)}` +
                    ` L${toX(primary.points[0].ts).toFixed(1)},${(padT + plotH).toFixed(1)} Z`
                  }
                  fill={`url(#${gradId})`}
                />
              )}

              {/* Lines */}
              {series.map((s, idx) => {
                if (!s.points.length) return null;
                const color = SERIES_COLORS[idx % SERIES_COLORS.length];
                const dimmed = activeIdx !== null && activeIdx !== idx;
                const d = s.points
                  .map((p, pi) => `${pi === 0 ? 'M' : 'L'}${toX(p.ts).toFixed(1)},${toY(p.value).toFixed(1)}`)
                  .join(' ');
                return (
                  <path
                    key={`${s.name}-${idx}`}
                    d={d}
                    fill="none"
                    stroke={color}
                    strokeWidth={dimmed ? 1.2 : 2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    opacity={dimmed ? 0.25 : 1}
                  />
                );
              })}

              {/* Peak marker (dashed vertical line + dot) — omitted on flat series so t=0 doesn't look like a fake spike */}
              {peakPoint && !isFlat && (
                <g>
                  <line
                    x1={peakPoint.x}
                    y1={peakPoint.y}
                    x2={peakPoint.x}
                    y2={padT + plotH}
                    stroke={SERIES_COLORS[(activeIdx ?? 0) % SERIES_COLORS.length]}
                    strokeWidth="1"
                    strokeDasharray="3 3"
                    opacity="0.7"
                  />
                  <circle
                    cx={peakPoint.x}
                    cy={peakPoint.y}
                    r="6"
                    fill={SERIES_COLORS[(activeIdx ?? 0) % SERIES_COLORS.length]}
                    opacity="0.25"
                  />
                  <circle
                    cx={peakPoint.x}
                    cy={peakPoint.y}
                    r="3.2"
                    fill={SERIES_COLORS[(activeIdx ?? 0) % SERIES_COLORS.length]}
                    stroke="#0f1116"
                    strokeWidth="1.2"
                  />
                </g>
              )}

              {/* Hover crosshair */}
              {hoverData && (
                <g>
                  <line
                    x1={hoverData.x}
                    y1={padT}
                    x2={hoverData.x}
                    y2={padT + plotH}
                    stroke="#525866"
                    strokeWidth="1"
                    strokeDasharray="2 2"
                  />
                  {hoverData.entries.map((entry) => (
                    <circle
                      key={entry.idx}
                      cx={toX(entry.point.ts)}
                      cy={toY(entry.point.value)}
                      r="3"
                      fill={entry.color}
                      stroke="#0f1116"
                      strokeWidth="1"
                    />
                  ))}
                </g>
              )}
            </svg>

            {/* Hover tooltip */}
            {hoverData && (
              <div
                className="pointer-events-none absolute top-3 z-10 rounded-[7px] border border-[#2f3440] bg-[#0a0c10]/95 px-2.5 py-1.5 font-mono text-[10px] shadow-lg"
                style={{
                  left: hoverData.x > chartW * 0.6 ? undefined : `calc(${(hoverData.x / chartW) * 100}% + 10px)`,
                  right: hoverData.x > chartW * 0.6 ? `calc(${((chartW - hoverData.x) / chartW) * 100}% + 10px)` : undefined,
                }}
              >
                <div className="mb-1 text-[#8a8f98]">{formatFullTime(hoverData.ts)}</div>
                {hoverData.entries.slice(0, 4).map((entry) => (
                  <div key={entry.idx} className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-1.5 text-[#c8d0de]">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: entry.color }} />
                      <span className="max-w-[120px] truncate">{entry.name}</span>
                    </span>
                    <span className="font-semibold text-[#f7f8f8]">
                      {formatUnit(entry.point.value, snapshot.unit)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Series Legend */}
            {series.length > 1 && (
              <div className="mt-1 flex flex-wrap gap-1.5 px-2">
                {series.map((s, idx) => {
                  const color = SERIES_COLORS[idx % SERIES_COLORS.length];
                  const selected = activeIdx === idx;
                  return (
                    <button
                      key={`${s.name}-${idx}`}
                      type="button"
                      onClick={() => setActiveIdx((cur) => (cur === idx ? null : idx))}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] transition ${
                        selected
                          ? 'border-[#5e6ad2]/60 bg-[#5e6ad2]/15 text-[#f7f8f8]'
                          : 'border-[#23262f] bg-[#14171f] text-[#9aa3b2] hover:text-[#f7f8f8]'
                      }`}
                    >
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
                      <span className="max-w-[140px] truncate">{s.name}</span>
                      <span className="text-[#6f7787]">pk {formatUnit(s.peak, snapshot.unit)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function hashText(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) | 0;
  }
  return h;
}
