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

// Use the incident's own observations. Current telemetry may describe another
// namespace or a storefront that has already recovered.
export function storefrontMap(incident: IncidentRecord) {
  const cart = incident.scenario_id === 'boutique-cart-demo' && incident.namespace === 'boutique-cart-demo' && incident.workload === 'cartservice';
  const currency = incident.scenario_id === 'boutique-currency-demo' && incident.namespace === 'boutique' && incident.workload === 'currencyservice';
  if (!cart && !currency) return;
  const step = (tool: string) => incident.steps.find(s => s.tool === tool && !s.error);
  const ready = step('deployments')?.output;
  function readiness(name: string) {
    const count = ready?.split(', ').find(part => part.startsWith(name + ' ready '))?.match(/(\d+\/\d+)$/)?.[1];
    return count ? count + ' ready' : undefined;
  }
  const probe = step('storefront');
  const reason = cart ? 'could not retrieve cart' : 'could not retrieve currencies';
  const error = step('frontend_logs')?.output.includes('gRPC Unavailable')
    ? 'gRPC Unavailable'
    : probe?.output.includes(reason) ? (cart ? 'Cart lookup failed' : 'Currency lookup failed') : undefined;
  return {
    service: incident.workload,
    method: cart ? 'GetCart' : 'GetSupportedCurrencies',
    port: cart ? 8084 : 8081,
    frontend: readiness('frontend'),
    dependency: readiness(incident.workload),
    http: probe?.output.match(/HTTP \d{3}/)?.[0],
    error,
    injected: step('podchaos')?.output.includes('AllInjected=True') ?? false,
    observed: probe?.timestamp,
  };
}
