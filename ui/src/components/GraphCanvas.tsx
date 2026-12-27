import dagre from '@dagrejs/dagre';
import { useEffect, useMemo, useState, useId, useRef } from 'react';
import {
  Minus,
  Plus,
  Maximize,
  Expand,
  Shrink,
  Database,
  Globe,
  Box,
  CreditCard,
  ShoppingCart,
  Mail,
  Package,
  Truck,
  Activity,
} from 'lucide-react';
import type { Graph, Snapshot } from '../discover';

const colors: Record<string, string> = {
  down: '#fb7185',
  degraded: '#fbbf24',
  up: '#34d399',
  unknown: '#94a3b8',
  scaled: '#a6a0c9',
};

function iconFor(id: string) {
  if (/redis|database|postgres|mysql|cache/i.test(id)) return Database;
  if (/front|web|gateway|store/i.test(id)) return Globe;
  if (/pay|currency/i.test(id)) return CreditCard;
  if (/cart|checkout/i.test(id)) return ShoppingCart;
  if (/mail/i.test(id)) return Mail;
  if (/product|catalog/i.test(id)) return Package;
  if (/shipping/i.test(id)) return Truck;
  if (/loadgen/i.test(id)) return Activity;
  return Box;
}

type Point = { x: number; y: number };
function route(points: Point[]) {
  const [first, ...rest] = points;
  return (
    'M' +
    first.x +
    ',' +
    first.y +
    rest
      .map(({ x, y }, i) => {
        const prev = points[i];
        const mid = (prev.x + x) / 2;
        return ' C' + mid + ',' + prev.y + ' ' + mid + ',' + y + ' ' + x + ',' + y;
      })
      .join('')
  );
}

function arrange(graph: Graph, focus: string, lanes: boolean) {
  const edges = graph.edges.filter((e) => !focus || e.includes(focus));
  const visible = new Set([focus, ...edges.flat()]);
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: 22, ranksep: 64, marginx: 26, marginy: 28 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const id of graph.nodes)
    if (!focus || visible.has(id)) g.setNode(id, { width: 204, height: lanes ? 98 : 68 });
  for (const [a, b] of edges) g.setEdge(a, b);
  dagre.layout(g);
  return g;
}

export function GraphCanvas({
  graph,
  snapshot,
  selected,
  focus,
  select,
  lanes = false,
}: {
  lanes?: boolean;
  graph: Graph;
  snapshot?: Snapshot;
  selected: string;
  focus: boolean;
  select: (id: string) => void;
}) {
  const [zoom, setZoom] = useState(1);
  const panel = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const change = () =>
      setExpanded(
        !!document.fullscreenElement && document.fullscreenElement === panel.current?.parentElement,
      );
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  const uid = useId().replace(/:/g, '');
  const [hover, highlight] = useState('');
  // Dagre layout depends only on topology. Polling changes health independently.
  const structure = JSON.stringify([graph.nodes, graph.edges]);
  const center = focus ? selected : '';
  const g = useMemo(() => arrange(graph, center, !!lanes), [structure, center, lanes]);
  const { width, height } = g.graph();
  const columns = lanes ? [...new Set(g.nodes().map((id) => g.node(id).x))].sort((a, b) => a - b) : [];
  const risks = new Set(Object.values(snapshot?.impact ?? {}).flat());
  return (
    <div className="sg-map" ref={panel}>
      <div className="sg-tools">
        <button aria-label="Zoom out" onClick={() => setZoom(Math.max(0.5, zoom - 0.25))}>
          <Minus size={14} />
        </button>
        <button aria-label="Fit graph" onClick={() => setZoom(1)}>
          <Maximize size={14} />
        </button>
        <button aria-label="Zoom in" onClick={() => setZoom(Math.min(5, zoom + 0.25))}>
          <Plus size={14} />
        </button>
        {lanes && document.fullscreenEnabled && (
          <button
            aria-label={expanded ? 'Exit full screen' : 'Full screen'}
            onClick={() => {
              const grid = panel.current?.parentElement;
              if (grid)
                void (expanded ? document.exitFullscreen() : grid.requestFullscreen()).catch(() => {});
            }}
          >
            {expanded ? <Shrink size={14} /> : <Expand size={14} />}
          </button>
        )}
      </div>
      <div className="sg-scroll" key={focus ? selected : 'all'}>
        <svg
          aria-label="Service dependency graph"
          style={{
            display: 'block',
            width: zoom * 100 + '%',
            height: zoom * 100 + '%',
          }}
          viewBox={lanes ? '0 -40 ' + width + ' ' + (height + 50) : '0 0 ' + width + ' ' + height}
        >
          <defs>
            {['#596272', '#a5b4fc', '#fb7185'].map((color, i) => (
              <marker
                key={color}
                id={uid + '-arrow' + i}
                markerWidth="7"
                markerHeight="7"
                refX="7"
                refY="3.5"
                orient="auto"
              >
                <path d="M0 0 L7 3.5 L0 7 Z" fill={color} />
              </marker>
            ))}
          </defs>
          {columns.map((x, i) => (
            <g key={x} aria-hidden="true">
              <rect
                x={x - 115}
                width="230"
                y="-30"
                height={height + 30}
                fill="#12151c"
                fillOpacity=".62"
                stroke="#22252d"
                rx="11"
              />
              <text
                x={x}
                y="-3"
                textAnchor="middle"
                fill="#969cac"
                fontSize="10"
                fontWeight="600"
                letterSpacing="1.2"
              >
                {columns.length === 1
                  ? 'SERVICES'
                  : i === 0
                    ? 'ENTRY'
                    : i === columns.length - 1
                      ? 'DOWNSTREAM'
                      : 'SERVICES · L' + i}
              </text>
            </g>
          ))}
          {g.edges().map((e) => {
            const fail = Object.entries(snapshot?.impact ?? {}).some(
              ([fault, affected]) => affected.includes(e.v) && (fault === e.w || affected.includes(e.w)),
            );
            const level = fail ? 2 : e.v === (hover || selected) || e.w === (hover || selected) ? 1 : 0;
            const scaled = snapshot?.health[e.v] === 'scaled' || snapshot?.health[e.w] === 'scaled';
            return (
              <path
                className={fail ? 'sg-path' : level ? 'sg-direction' : ''}
                opacity={level ? 1 : hover?.length ? 0.23 : scaled ? 0.56 : 0.92}
                strokeDasharray={scaled ? '4 5' : undefined}
                key={JSON.stringify(e)}
                fill="none"
                stroke={['#596272', '#a5b4fc', '#fb7185'][level]}
                strokeWidth={level ? 2 : 1.3}
                strokeLinejoin="round"
                markerEnd={'url(#' + uid + '-arrow' + level + ')'}
                d={route(g.edge(e).points)}
              >
                <title>
                  {e.v} → {e.w} · {graph.reasons?.[e.v + '/' + e.w] ?? 'Configured dependency'}
                </title>
              </path>
            );
          })}
          {g.nodes().map((id) => {
            const { x, y } = g.node(id);
            const state = snapshot?.health[id] ?? 'unknown';
            const risk = risks.has(id);
            const Icon = iconFor(id);
            const hints = graph.instruments?.[id];
            const runtime = snapshot?.runtime?.[id];
            const evidence = snapshot?.evidence[id] ?? [];
            const metrics = evidence.filter((m) => /^(?:p95 |[0-9.]+(?:% errors| req\/s)$)/.test(m));
            const detail = metrics.length
              ? metrics.join(' · ')
              : runtime
                ? runtime.restarts + ' restarts'
                : graph.manifests?.[id]?.[0]?.split('/').at(-1) || 'Configured service';
            const status = state === 'scaled' ? 'Scaled to zero' : state === 'up' ? 'Up' : state;
            return (
              <g
                key={id}
                role="button"
                tabIndex={0}
                aria-label={id + ' ' + state}
                onClick={() => select(id)}
                onMouseEnter={() => highlight(id)}
                onMouseLeave={() => highlight('')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    select(id);
                  }
                }}
                transform={'translate(' + (x - 102) + ' ' + (y - (lanes ? 49 : 34)) + ')'}
                style={{ cursor: 'pointer' }}
              >
                <title>
                  {id}
                  {Array.isArray(hints) ? ' · Declared: ' + hints.join(', ') : ''}
                </title>
                <rect
                  width="204"
                  height={lanes ? 98 : 68}
                  strokeDasharray={state === 'scaled' ? '5 3' : undefined}
                  rx="10"
                  fill={id === selected ? '#242843' : state === 'down' ? '#351922' : '#16191f'}
                  stroke={
                    state === 'down'
                      ? colors.down
                      : id === selected
                        ? '#a5b4fc'
                        : risk
                          ? '#fbbf24'
                          : colors[state]
                  }
                  strokeWidth={id === selected ? 2.5 : 1}
                />
                {state === 'down' && (
                  <rect
                    className="sg-alarm"
                    x="-4"
                    y="-4"
                    width="212"
                    height={lanes ? 106 : 76}
                    rx="14"
                    fill="none"
                    stroke="#fb7185"
                    strokeWidth="2"
                  />
                )}
                <rect x="10" y="14" width="36" height="40" rx="10" fill={colors[state]} opacity=".11" />
                <Icon x={18} y={24} size={20} color={colors[state]} strokeWidth={1.7} />
                <text x="55" y="27" fill="#f1f5f9" fontSize={id.length > 17 ? 11 : 13} fontWeight="600">
                  {id.length > 22 ? id.slice(0, 21) + '…' : id}
                </text>
                {Array.isArray(hints) && hints.length > 0 && !risk && !runtime && (
                  <g>
                    <Activity x={163} y={38} size={14} color="#a5b4fc" />
                    <text x="181" y="49" fontSize="11" fill="#a5b4fc">
                      {hints.length}
                    </text>
                  </g>
                )}
                <circle cx="59" cy="45" r="4" fill={colors[state]} />
                <text x="69" y="49" fontSize="11" fill={risk ? '#fbbf24' : colors[state]}>
                  {status}
                  {runtime && state !== 'scaled' ? ' · ' + runtime.ready + '/' + runtime.desired : ''}
                  {risk ? ' · at risk' : ''}
                </text>
                {lanes && (
                  <g>
                    <path d="M12 63 H192" stroke="#303540" />
                    <text x="12" y="84" fontSize={detail.length > 29 ? 10 : 11} fill="#c1c9d7">
                      {detail.length > 34 ? detail.slice(0, 33) + '…' : detail}
                      <title>{detail}</title>
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
