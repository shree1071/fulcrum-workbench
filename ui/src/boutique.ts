import type { TelemetrySnapshot } from './types';
import type { Snapshot } from './discover';
import type { Graph } from './discover';

const aliases = new Map(
  Object.entries({
    'redis-cart': 'inventory',
    productcatalogservice: 'catalog',
    checkoutservice: 'checkout',
    paymentservice: 'payment',
    recommendationservice: 'recommendation',
    cartservice: 'cart',
    shippingservice: 'shipping',
    currencyservice: 'currency',
  }),
);
export const serviceId = (name: string) => aliases.get(name) ?? name;

export type BoutiqueSignal = {
  phase: 'started' | 'outage' | 'recovering' | 'recovered';
  at: number;
  incidentId?: string;
};

// The script confirms HTTP 500 before publishing. Bridge the Workbench's 5s health
// cache and one 2s stream tick, without inventing traffic, latency or error rates.
export function storefrontFrame(frame: TelemetrySnapshot | null, notice?: BoutiqueSignal): TelemetrySnapshot | null {
  if (!frame || notice?.phase !== 'outage') return frame;
  // A later 500 can arrive before Kubernetes reports the affected deployment.
  if (frame.http_status !== 500 && Date.parse(frame.checked_at) > notice.at + 7000) return frame;
  return {
    ...frame,
    healthy: false,
    http_status: 500,
    fault_mode: 'currency-pod-failure',
    services: frame.services?.map((service) => {
      if (service.name === 'currency') return { ...service, status: 'down', is_origin: true };
      if (service.name === 'frontend') return { ...service, status: 'down' };
      return service;
    }),
    edges: frame.edges?.map((edge) => edge.to === 'currency' ? { ...edge, healthy: false } : edge),
  };
}

// Only join the configured workspace's default branch. Other projects stay isolated.
export function bindProject(project: { graph: Graph; label: string } | undefined, repository?: string) {
  if (
    !project ||
    !repository ||
    project.label
      .replace(/\/$/, '')
      .replace(/\.git$/, '')
      .toLowerCase() !==
      'https://github.com/' + repository.toLowerCase()
  )
    return;
  const source = project.graph;
  const nodes = source.nodes.map(serviceId);
  if (new Set(nodes).size !== nodes.length) return;
  const remap = (items?: Record<string, string[]>) =>
    Object.fromEntries(Object.entries(items ?? {}).map(([id, list]) => [serviceId(id), list]));
  const edges = source.edges.map(([a, b]): [string, string] => [serviceId(a), serviceId(b)]);
  const reasons = Object.fromEntries(
    source.edges.map(([a, b], i) => [
      edges[i].join('/'),
      source.reasons?.[a + '/' + b] ?? 'Repository dependency',
    ]),
  );
  return {
    label: project.label,
    graph: {
      ...source,
      nodes,
      edges,
      reasons,
      manifests: remap(source.manifests),
      instruments: remap(source.instruments),
    },
  };
}

// Caller must verify the workspace repository using bindProject first.
export function projectHealth(graph: Graph, frame: TelemetrySnapshot): Snapshot {
  const result: Snapshot = {
    source: 'Sample telemetry',
    checked: frame.checked_at,
    health: Object.create(null),
    impact: Object.create(null),
    evidence: Object.create(null),
  };
  const services = new Map(frame.services?.map((s) => [s.name, s]));
  const parents = new Map<string, string[]>();
  for (const [from, to] of graph.edges) {
    const list = parents.get(to) ?? [];
    list.push(from);
    parents.set(to, list);
  }
  for (const id of graph.nodes) {
    const s = services.get(serviceId(id));
    result.health[id] = 'unknown';
    if (!s || s.status === 'offline') continue;
    const health = s.status === 'healthy' ? 'up' : s.status;
    if (!['up', 'down', 'degraded'].includes(health)) continue;
    result.health[id] = health;
    result.evidence[id] = [s.error_pct + '% errors', 'p95 ' + s.p95_ms + ' ms', s.rps + ' req/s'];
    if (health === 'up') continue;
    const seen = new Set([id]);
    for (const child of seen) for (const parent of parents.get(child) ?? []) seen.add(parent);
    seen.delete(id);
    result.impact[id] = [...seen];
  }
  return result;
}
