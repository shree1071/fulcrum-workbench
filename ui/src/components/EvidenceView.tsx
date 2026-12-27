import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { ToolEvent, ServiceTelemetry } from '../types';
import type { Graph, Snapshot } from '../discover';
import { GraphCanvas } from './GraphCanvas';
import { previewOutage } from '../discover';
import { MetricSnapshotCard, parseMetricSnapshot } from './MetricSnapshotCard';

type Trace = Snapshot & {
  target: string;
  edges: Graph['edges'];
  samples?: Record<string, [number, number][]>;
  services?: ServiceTelemetry[];
};

function Series({ label, values, unit }: { label: string; values: [number, number][]; unit: string }) {
  const peak = Math.max(1, ...values.map(([, v]) => v));
  const start = values[0][0],
    span = values[values.length - 1][0] - start || 1;
  const time = (ts: number) => new Date(ts * 1000).toLocaleTimeString();
  const coords = values.map(([ts, v]) => [5 + (310 * (ts - start)) / span, 65 - (58 * v) / peak]);
  return (
    <div className="ev-series">
      <strong>{label}</strong> · {values[values.length - 1][1]}
      {unit}
      <svg viewBox="0 0 320 72" role="img" aria-label={label}>
        <path d="M5 7H315 M5 36H315 M5 65H315" stroke="#303644" strokeDasharray="3 3" />
        <polyline
          points={coords.map((p) => p.join(',')).join(' ')}
          fill="none"
          stroke="#9caaff"
          strokeWidth={2}
        />
        {coords.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="3" fill="#adbaff">
            <title>
              {time(values[i][0])} · {values[i][1]}
              {unit}
            </title>
          </circle>
        ))}
      </svg>
      <div className="flex justify-between">
        <span>{time(start)}</span>
        <span>{time(values[values.length - 1][0])}</span>
      </div>
    </div>
  );
}

function Topology({ trace }: { trace: Trace }) {
  const [selected, select] = useState(trace.target);
  const graph: Graph = { nodes: Object.keys(trace.health), edges: trace.edges, project: '' };
  const impact: Snapshot['impact'] = {};
  for (const [id, state] of Object.entries(trace.health)) {
    if (state === 'down' || state === 'degraded') {
      const activeEdges = graph.edges.filter(([from]) => trace.health[from] !== 'scaled');
      impact[id] = previewOutage({ ...graph, edges: activeEdges }, id).impact[id];
    }
  }
  const svc = trace.services?.find((s) => s.name === selected);
  const labels = { error_pct: 'Error ratio', p95_ms: 'p95 latency', rps: 'Requests per second' };
  return (
    <>
      <p>
        {trace.source} · {selected} · {trace.health[selected]}
      </p>
      {trace.warning && <p className="text-amber-300">{trace.warning}</p>}
      <div className="sg">
        <GraphCanvas
          graph={graph}
          snapshot={{ ...trace, impact }}
          selected={selected}
          focus={graph.nodes.length > 8}
          select={select}
        />
      </div>
      {trace.evidence?.[selected]?.map((s, i) => (
        <p key={i}>{s}</p>
      ))}
      {Object.entries(trace.samples ?? {})
        .filter(([, v]) => v.length)
        .map(([id, v]) => (
          <Series key={id} label={id + ' · Prometheus up'} values={v} unit="" />
        ))}
      {svc?.buckets?.length
        ? (Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
            <Series
              key={k}
              label={labels[k]}
              unit={k === 'p95_ms' ? ' ms' : k === 'error_pct' ? '%' : ' /s'}
              values={svc.buckets.map((b) => [Date.parse(b.ts) / 1000, b[k]])}
            />
          ))
        : null}
    </>
  );
}

export function EvidenceView({
  step,
  compact = false,
  onExpand,
}: {
  step: ToolEvent;
  compact?: boolean;
  onExpand?: () => void;
}) {
  const snapshot = parseMetricSnapshot(step.output);
  if (snapshot) {
    return (
      <div className="ev-detail space-y-2">
        <MetricSnapshotCard
          snapshot={snapshot}
          evidenceId={step.evidence_id}
          compact={compact}
          onExpand={onExpand}
        />
        {!compact && (
          <details>
            <summary>Raw JSON snapshot</summary>
            <pre>{step.output}</pre>
          </details>
        )}
      </div>
    );
  }

  let parsedAlerts: {
    kind?: string;
    rules?: { name: string; state: string; health: string; query: string; for?: string; annotations?: Record<string, string>; grafana_url?: string }[];
  } | null = null;
  let parsedDashboards: {
    kind?: string;
    dashboards?: { uid: string; title: string; folder?: string; url: string }[];
  } | null = null;
  if (step.tool === 'prometheus_alerts' || step.tool === 'grafana_dashboards') {
    try {
      const obj = JSON.parse(step.output);
      if (obj?.kind === 'prometheus_alerts' && Array.isArray(obj.rules)) parsedAlerts = obj;
      if (obj?.kind === 'grafana_dashboards' && Array.isArray(obj.dashboards)) parsedDashboards = obj;
    } catch {
      /* keep raw output fallback */
    }
  }

  let trace: Trace | undefined;
  if (step.tool === 'traverse_service_graph' || step.tool === 'atlas_snapshot') {
    try {
      const data = JSON.parse(step.output);
      if (data?.health && Array.isArray(data.edges)) trace = data;
    } catch {
      /* Truncated evidence stays readable. */
    }
  }
  const metrics = Array.from(
    step.output.matchAll(/^- ([^ ]+) .*?rps=([\d.]+) error_pct=([\d.]+)% p95=(\d+)ms/gm),
  );
  return (
    <div className="ev-detail">
      <strong>
        {step.evidence_id} · {step.tool}
      </strong>
      <p>
        {new Date(step.timestamp).toLocaleString()} · {step.duration_ms} ms{' '}
        {step.truncated ? '· truncated' : ''}
      </p>
      {step.error && <p className="text-rose-300">{step.error}</p>}
      {parsedAlerts && (
        <div className="my-2 space-y-2">
          {parsedAlerts.rules?.length === 0 ? (
            <p className="text-[#8a8f98]">No alerting rules matched.</p>
          ) : (
            parsedAlerts.rules?.slice(0, compact ? 4 : 30).map((r) => (
              <div key={r.name} className="rounded-[8px] border border-[#252831] bg-[#0b0d12] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[#f7f8f8]">{r.name}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      r.state === 'firing'
                        ? 'bg-rose-500/20 text-rose-300'
                        : r.state === 'pending'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-[#1c1f26] text-[#8a8f98]'
                    }`}
                  >
                    {r.state || r.health}
                  </span>
                </div>
                <pre className="mt-1 overflow-x-auto text-[10px] text-[#9cb0ff]">{r.query}</pre>
                {r.annotations?.summary && <p className="mt-1 text-[11px] text-[#9aa3b2]">{r.annotations.summary}</p>}
                {r.grafana_url && (
                  <a
                    href={r.grafana_url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-flex items-center gap-1 text-[10px] text-[#ffd27d] hover:underline"
                  >
                    Open in Grafana <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            ))
          )}
        </div>
      )}
      {parsedDashboards && (
        <div className="my-2 space-y-1.5">
          {parsedDashboards.dashboards?.map((d) => (
            <a
              key={d.uid}
              href={d.url}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-between gap-2 rounded-[8px] border border-[#252831] bg-[#0b0d12] px-3 py-2 text-[#e6e9ef] hover:border-[#5e6ad2]/60"
            >
              <span className="truncate font-medium">
                {d.title}
                {d.folder ? <small className="ml-2 text-[#7b818c]">{d.folder}</small> : null}
              </span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#8a8f98]" />
            </a>
          ))}
        </div>
      )}
      {trace && <Topology trace={trace} />}
      {metrics.length > 0 && (
        <section>
          <h4>Error ratio · latency · throughput</h4>
          {metrics.map(([, name, rps, error, p95]) => (
            <div key={name}>
              <p>
                {name} · {error}% · {p95} ms · {rps} req/s
              </p>
              <div className="h-1 rounded bg-slate-800">
                <div
                  className="h-1 rounded bg-rose-400"
                  style={{ width: Math.min(100, Number(error)) + '%' }}
                />
              </div>
            </div>
          ))}
        </section>
      )}
      <details open={!trace && !metrics.length && !parsedAlerts && !parsedDashboards}>
        <summary>Recorded output</summary>
        <pre>{step.output || 'No output recorded.'}</pre>
      </details>
    </div>
  );
}
