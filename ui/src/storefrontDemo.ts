import type { IncidentRecord } from './types';

export function isCartDemo(incident: IncidentRecord): boolean {
  return incident.scenario_id === 'boutique-cart-demo' && incident.namespace === 'boutique-cart-demo' && incident.workload === 'cartservice';
}

function isDemo(incident: IncidentRecord): boolean {
  return incident.scenario_id === 'boutique-currency-demo' || isCartDemo(incident);
}

export function demoCheck(incident: IncidentRecord): string | undefined {
  if (!isDemo(incident)) return;
  if (incident.status === 'investigating') return 'Checking evidence';
  if (incident.diagnosis_review.status === 'confirmed') return 'Operator confirmed';
  if (incident.diagnosis_review.status === 'rejected') return 'Rejected';
  if (incident.diagnosis_review.status === 'corrected') return 'Corrected';
  if (incident.verdict === 'inconclusive') return 'Needs review';
  return incident.root_causes.length ? 'Gemini agreed' : 'Unconfirmed';
}

export function canSendDemoPR(incident: IncidentRecord): boolean {
  const review = incident.diagnosis_review.status;
  const ref = isCartDemo(incident) ? 'podchaos/fulcrum-cart-pod-failure' : 'podchaos/online-boutique-currency-pod-failure';
  return isDemo(incident) &&
    incident.status === 'completed' && !incident.pull_request &&
    incident.root_causes[0]?.change_ref === ref &&
    review !== 'rejected' && review !== 'corrected' &&
    (review === 'confirmed' || ['action_required', 'resolved'].includes(incident.verdict));
}

export function isDemoCommand(incident: IncidentRecord | null | undefined, message: string): boolean {
  return !!incident && isDemo(incident) && /^(send|open|create) (a )?pr$/i.test(message.trim());
}
