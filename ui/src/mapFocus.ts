import type { ServiceEdge } from './types';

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
