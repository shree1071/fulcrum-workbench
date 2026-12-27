import type { TelemetrySnapshot, ToolEvent } from './types';

export function atlasEvidence(snapshot: TelemetrySnapshot, target: string, demo = true): ToolEvent {
  const services = snapshot.services ?? [];
  const health = Object.fromEntries(
    services.map((s) => [
      s.name,
      s.status === 'healthy' ? 'up' : s.status === 'offline' ? 'unknown' : s.status,
    ]),
  );
  const edges = (snapshot.edges ?? [])
    .filter((e) => health[e.from] && health[e.to])
    .map((e) => [e.from, e.to]);
  const output = JSON.stringify({
    source: demo ? 'Online Boutique demo' : 'Online Boutique workbench',
    checked: snapshot.checked_at,
    target,
    health,
    edges,
    services,
    evidence: Object.fromEntries(
      services.map((s) => [
        s.name,
        [s.error_pct + '% errors · ' + s.p95_ms + ' ms p95 · ' + s.rps + ' req/s'],
      ]),
    ),
  });
  return {
    step: 0,
    tool: 'atlas_snapshot',
    args: JSON.stringify({ target }),
    evidence_id: 'EV-000',
    output,
    timestamp: snapshot.checked_at,
    duration_ms: 0,
  };
}
