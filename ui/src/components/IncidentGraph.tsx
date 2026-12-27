import { useState } from 'react';
import {
  Activity,
  Bell,
  GitCommitHorizontal,
  GitPullRequest,
  Network,
  Layers,
  ChevronDown,
} from 'lucide-react';
import type { IncidentRecord } from '../types';
import type { Investigation } from '../investigation';
import { incidentRoute } from '../incidentMap';
import './incidentGraph.css';

const tones: Record<string, string> = {
  healthy: 'healthy',
  up: 'healthy',
  down: 'failed',
  degraded: 'degraded',
  failed: 'failed',
};
const legend = ['Healthy', 'Degraded', 'Failed', 'Investigating', 'Affected', 'Suspected cause'];
type Item = {
  kind: string;
  label: string;
  detail: string;
  tone: string;
  x: number;
  y: number;
  dashed?: boolean;
};
export function IncidentGraph({
  inc,
  trace,
  captured,
}: {
  inc: IncidentRecord;
  trace?: Investigation;
  captured: boolean;
}) {
  const [selected, select] = useState('');
  const cause = inc.root_causes[0],
    pr = inc.pull_request;
  const path = incidentRoute(inc, trace);
  const [target, caller, ...rest] = path;
  const gap = 285;
  const width = Math.max(980, 190 + gap * rest.length + 410);
  const nodes: Item[] = [];
  const lines: { d: string; label: string; x: number; y: number; solid?: boolean }[] = [];
  const service = (node: typeof target, x: number, y: number, dashed = false) =>
    nodes.push({
      kind: 'Service',
      label: node.name,
      detail: [node.status, ...node.evidence, node.reason].filter(Boolean).join(' · '),
      tone: tones[node.status] || 'unknown',
      x,
      y,
      dashed,
    });
  const addLine = (d: string, x: number, y: number, label: string, solid = false) =>
    lines.push({ d, x, y, label, solid });
  const log = inc.steps.find((s) => s.tool === 'query_logs' && !s.error);
  const metric = inc.steps.find((s) => s.tool.startsWith('prometheus_query') && !s.error);
  const evidence = cause?.evidence || [];
  const related = caller ?? target;
  service(target, 155, 42);
  nodes.push({
    kind: cause?.change_ref ? 'Change' : 'Event',
    label: cause?.change_ref || inc.workload,
    detail: [cause?.change_ref, evidence[0], cause?.summary].filter(Boolean).join('\n') || inc.title,
    tone: cause ? 'failed' : 'investigating',
    dashed: true,
    x: 155,
    y: 94,
  });
  nodes.push({
    kind: cause ? 'Suspect' : 'Status',
    label: log?.output?.split(' · ').at(-1)?.replace(/ validation failure$/, ' invalid') || cause?.summary || inc.status,
    detail: [cause?.summary, log?.output, ...inc.data_gaps].filter(Boolean).join('\n') || inc.title,
    tone: cause ? 'cause' : 'investigating',
    x: 155,
    y: 178,
  });
  addLine('M155 115 V157', 155, 136, log ? 'log evidence' : 'investigation', true);
  if (caller) service(caller, 493, 42);
  else
    nodes.push({
      kind: 'Source',
      label: trace?.source || 'Incident record',
      detail: trace?.warning || inc.title,
      x: 493,
      y: 42,
      tone: 'unknown',
    });
  nodes.push({
    kind: related.evidence.length ? 'Metric' : 'Evidence',
    label:
      related.evidence.slice(0, 2).join(' · ') || metric?.tool || inc.steps[0]?.tool || 'Awaiting evidence',
    detail:
      [...related.evidence, metric?.output, ...evidence].filter(Boolean).join('\n') ||
      'No measurements recorded',
    tone: tones[related.status] || 'unknown',
    x: 493,
    y: 94,
    dashed: true,
  });
  addLine('M270 42 H378', 324, 42, caller ? 'called by' : 'source');
  const action = !!(pr || cause?.suggested_action);
  if (action) {
    nodes.push({
      kind: pr ? 'PR' : 'Action',
      label: pr ? '#' + pr.number + ' · ' + pr.state : cause?.suggested_action?.split(' and verify ')[0].replace('Restore the previous ', 'Restore ') || '',
      detail: pr
        ? [pr.title, pr.state, pr.live_forge ? 'GitHub' : 'Sample PR'].join(' · ')
        : cause!.suggested_action!,
      tone: pr?.state === 'merged' ? 'healthy' : pr?.state === 'closed' ? 'unknown' : 'investigating',
      x: width - 155,
      y: 42,
    });
    addLine(
      'M' + (width - 155) + ' 63 V178 H270',
      670,
      178,
      pr?.state === 'merged' ? 'merged change' : pr?.state === 'closed' ? 'closed PR' : 'proposed fix',
      true,
    );
  }
  const sx = caller ? 493 : 155,
    sy = caller ? 115 : 199;
  rest.forEach((node, i) => {
    const x = 345 + i * gap;
    service(node, x, 264, true);
    if (!i) addLine('M493 115 V218 H345 V243', 419, 218, 'called by');
    else addLine('M' + (x - gap + 115) + ' 264 H' + (x - 115), x - gap / 2, 264, 'caller');
  });
  const last = rest.length ? 345 + (rest.length - 1) * gap : sx;
  const alertY = rest.length ? 351 : 284;
  addLine(
    'M' + last + ' ' + (rest.length ? 285 : sy) + ' V' + (alertY - 21),
    last,
    rest.length ? 308 : 234,
    'alert correlation',
  );
  nodes.push({
    kind: 'Alert',
    label: inc.alert_name || inc.title,
    detail: [inc.title, inc.severity, new Date(inc.started_at).toLocaleString()].join(' · '),
    tone: /critical|high|sev1/i.test(inc.severity) ? 'failed' : 'degraded',
    dashed: true,
    x: last,
    y: alertY,
  });
  const active = nodes.find((n) => n.kind + n.x === selected);
  const height = alertY + 47;
  return (
    <details open className="ig-panel">
      <summary>
        <Network size={16} />
        Infrastructure Knowledge Graph
        <span>
          {captured ? 'Captured path' : trace ? 'Current topology' : 'Incident evidence'}
          {trace?.checked ? ' · ' + new Date(trace.checked).toLocaleTimeString() : ''}
        </span>
        <ChevronDown size={16} />
      </summary>
      <div className="ig-window">
        <div className="ig-field" style={{ minWidth: width, height }}>
          <svg
            width="100%"
            height={height}
            viewBox={'0 0 ' + width + ' ' + height}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <marker
                id="ig-arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto"
              >
                <path fill="#85858f" d="M0 0L10 5L0 10Z" />
              </marker>
            </defs>
            {[
              [155, 210],
              [493, 129],
            ].map(([x, h]) => (
              <rect key={x} x={x - 126} y="11" width="252" height={h} rx="9" fill="#19191c" />
            ))}
            {lines.map((l) => (
              <path
                key={l.d}
                d={l.d}
                stroke="#71717c"
                fill="none"
                strokeWidth="1.5"
                strokeDasharray={l.solid ? '' : '4 4'}
                markerEnd="url(#ig-arrow)"
              />
            ))}
          </svg>
          {lines.map((l) => (
            <small key={l.d} style={{ left: (l.x / width) * 100 + '%', top: l.y }}>
              {l.label}
            </small>
          ))}
          {nodes.map((n) => {
            const id = n.kind + n.x;
            const Icon =
              n.kind === 'Service'
                ? Network
                : n.kind === 'Alert'
                  ? Bell
                  : n.kind === 'Change'
                    ? GitCommitHorizontal
                    : n.kind === 'PR'
                      ? GitPullRequest
                      : n.kind === 'Action'
                        ? Layers
                        : Activity;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={id === selected}
                title={n.label}
                onClick={() => select(id === selected ? '' : id)}
                className={'ig-node ' + n.tone + (n.dashed ? ' affected' : '')}
                style={{ left: (n.x / width) * 100 + '%', top: n.y, width: (230 / width) * 100 + '%' }}
              >
                <b>{n.kind}</b>
                <span>{n.label}</span>
                <Icon size={14} />
              </button>
            );
          })}
          <div className="ig-key">
            <strong>Status legend</strong>
            {legend.map((s, i) => (
              <div key={s}>
                <i className={i === 5 ? 'cause' : s.toLowerCase()} />
                {s}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="ig-note" aria-live="polite">
        {active ? (
          <>
            <strong>
              {active.kind} · {active.label}
            </strong>
            <p>{active.detail}</p>
          </>
        ) : (
          <>
            {trace?.warning ||
              (path.length > 1
                ? 'Follow the dashed links from the suspected failure to its callers.'
                : 'No upstream path recorded for this service.')}{' '}
            Select a node to inspect its evidence.
          </>
        )}
      </div>
    </details>
  );
}
