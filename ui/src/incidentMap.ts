import type { Investigation } from './investigation';
import type { IncidentRecord } from './types';

export function incidentRoute(incident: IncidentRecord, trace?: Investigation): Investigation['nodes'] {
  const end = trace?.nodes.findIndex((n) => n.name === (trace.fault || trace.target)) ?? -1;
  if (!trace || end < 0 || !trace.nodes.some((n) => n.name === trace.target))
    return [{ name: incident.workload, status: 'unknown', evidence: [] }];
  const path = trace.nodes.slice(0, end + 1).reverse();
  // A traffic generator with no measurements isn't a measured impact.
  while (path.length > 1 && path.at(-1)?.status === 'unknown' && !path.at(-1)?.evidence.length) path.pop();
  return path;
}
