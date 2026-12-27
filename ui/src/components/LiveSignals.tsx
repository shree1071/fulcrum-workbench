import type { Snapshot } from '../discover';
import { Activity, Boxes, Radio, Timer } from 'lucide-react';

export function LiveSignals({ snapshot, select }: { snapshot: Snapshot; select: (id: string) => void }) {
  const stats = Object.entries(snapshot.runtime ?? {});
  if (!stats.length) return null;
  const counts = stats.reduce(
    (acc, [, s]) => ({
      ready: acc.ready + s.ready,
      desired: acc.desired + s.desired,
      restarts: acc.restarts + s.restarts,
    }),
    { ready: 0, desired: 0, restarts: 0 },
  );
  const scaled = stats.filter(([, s]) => s.desired === 0).length;
  const http = snapshot.http;
  const highest = [...stats].sort(([, a], [, b]) => b.restarts - a.restarts)[0];
  return (
    <div className="sg-signals">
      <div>
        <span>
          <Boxes size={14} />
          Ready replicas
        </span>
        <strong>
          {counts.ready} / {counts.desired}
        </strong>
        <small>{scaled} deployments scaled to zero</small>
      </div>
      <button onClick={() => select(highest[0])}>
        <span>
          <Activity size={14} />
          Pod restarts
        </span>
        <strong>{counts.restarts}</strong>
        <small>
          {highest[0]} · {highest[1].restarts} total
        </small>
      </button>
      <div>
        <span>
          <Radio size={14} />
          Frontend · last 2 min
        </span>
        <strong>{http ? http.requests + ' requests' : 'No samples'}</strong>
        <small>
          {http
            ? http.errors + ' HTTP 5xx · ' + http.probes + ' probes excluded'
            : 'Waiting for HTTP log entries'}
        </small>
      </div>
      <div>
        <span>
          <Timer size={14} />
          Application p95
        </span>
        <strong>{http?.requests ? http.p95 + ' ms' : '—'}</strong>
        <small>{http?.probes ? 'Probe p95 ' + http.probe_p95 + ' ms' : 'No probe samples'}</small>
      </div>
    </div>
  );
}
