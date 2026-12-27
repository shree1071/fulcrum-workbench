import type { Graph, Snapshot } from './discover';

// Allow several missed 5s polls and a Kubernetes request timeout.
export const maxAge = 30000;
type Frame = { checked?: string; checked_at?: string };
const stamp = (frame: Frame) => Date.parse(frame.checked ?? frame.checked_at ?? '');
export function expired(frame: Frame, now: number) {
  const age = now - stamp(frame);
  return !Number.isFinite(age) || Math.abs(age) > maxAge;
}
export function latest<T extends Frame>(previous: T | null, incoming: T, now = Date.now()) {
  const before = previous ? stamp(previous) : NaN;
  const after = stamp(incoming);
  return previous &&
    Number.isFinite(before) &&
    before <= now + maxAge &&
    (!Number.isFinite(after) || after < before || after > now + maxAge)
    ? previous
    : incoming;
}
export function usableSnapshot(snapshot: Snapshot, now: number, offline = false): Snapshot {
  if (
    snapshot.source === 'Repository configuration' ||
    snapshot.source === 'Simulation' ||
    (!offline && !expired(snapshot, now))
  )
    return snapshot;
  return {
    source: snapshot.source,
    checked: snapshot.checked,
    health: Object.fromEntries(Object.keys(snapshot.health).map((id) => [id, 'unknown'])),
    evidence: {},
    impact: {},
    warning: 'Stale telemetry. Waiting for a fresh observation before assessing health.',
  };
}

function facts(graph: Graph) {
  return new Set([
    ...graph.nodes,
    ...graph.edges.map(([a, b]) => a + ' → ' + b),
    ...Object.entries(graph.instruments ?? {}).flatMap(([name, items]) =>
      items.map((item) => name + ' · ' + item),
    ),
  ]);
}
export function reconcile(previous: Graph | undefined, next: Graph, now = Date.now()) {
  const graph = { ...next, source: previous?.source ?? next.source, importedAt: new Date(now).toISOString() };
  const after = facts(graph);
  const before = previous ? facts(previous) : after;
  return {
    graph,
    changes: {
      added: [...after].filter((f) => !before.has(f)),
      removed: [...before].filter((f) => !after.has(f)),
    },
  };
}

export function followupGraph(old?: Graph, current?: Graph, service?: string) {
  if (!old?.importedAt) return old;
  if (!old.origin || old.origin !== current?.origin || !service || !current.nodes.includes(service))
    return undefined;
  return old.importedAt === current.importedAt && old.source === current.source ? old : current;
}
