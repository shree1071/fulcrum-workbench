import { ArrowRight, Hash } from 'lucide-react';
import type { IncidentRecord } from '../types';
import { sandbox } from '../workspace';

export function deliveryLabel(incident: IncidentRecord) {
  const card = incident.slack_card;
  if (sandbox()) return 'Slack preview · demo only';
  if (card?.alert_status === 'sending') return 'Sending to Slack…';
  if (card?.alert_status === 'failed') return 'Slack alert unconfirmed';
  if (card?.delivered_live) return card.thread_linked ? 'Slack alert sent · ' + card.channel : 'Slack webhook sent';
  return 'Local only · Slack off';
}

export function IncidentDelivery({incident, open}: {incident: IncidentRecord; open: () => void}) {
  const card = incident.slack_card;
  const failed = card?.alert_status === 'failed' || card?.result_status === 'failed';
  const sent = card?.delivered_live;
  return (
    <div role="status" className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#a6abb5]">
      <span>Detected {new Date(incident.started_at).toLocaleTimeString()}</span>
      <ArrowRight size={12} aria-hidden />
      <button onClick={open} className={`inline-flex items-center gap-1 hover:underline ${failed ? 'text-amber-300' : sent ? 'text-emerald-300' : 'text-[#acb7ff]'}`}>
        <Hash size={13} />{deliveryLabel(incident)}
      </button>
      <ArrowRight size={12} aria-hidden />
      <span className={incident.status === 'failed' || card?.result_status === 'failed' ? 'text-amber-300' : ''}>
        {incident.status === 'investigating' ? 'Investigating…' : incident.status === 'failed' ? 'Investigation failed' : 'Findings ready'}
        {card?.result_status === 'failed' ? ' · Slack update incomplete' : card?.result_status === 'sent' ? ' · Update sent' : ''}
      </span>
    </div>
  );
}
