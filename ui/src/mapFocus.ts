import type { ServiceEdge, ServiceTelemetry } from './types';

// Dependency reachability indicates risk until the caller's own telemetry changes.
export function callersAtRisk(services: ServiceTelemetry[], edges: ServiceEdge[], origin: string) {
  const atRisk = new Set<string>();
  if (!origin) return atRisk;
  const callers = new Set(edges.filter((edge) => edge.to === origin).map((edge) => edge.from));
  for (const service of services) {
    if (service.status === 'healthy' && callers.has(service.name)) atRisk.add(service.name);
  }
  return atRisk;
}

export function mapFocus(edges: Pick<ServiceEdge, 'from' | 'to'>[], target: string) {
  const callers = new Set([target]);
  const links = new Set<string>();
  const dependencies = edges.filter((e) => e.from === target).map((e) => e.to);
  for (const service of callers) {
    for (const { from, to } of edges) {
      if (to !== service) continue;
      callers.add(from);
      links.add(from + '>' + to);
    }
  }
  callers.delete(target);
  return { callers, links, dependencies };
}
