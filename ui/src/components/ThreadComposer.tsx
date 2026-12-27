import {sandbox} from '../workspace'
import { useState } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import type { IncidentRecord } from '../types';
import { api } from '../api';

type Props = { incident: IncidentRecord; onSynced: () => Promise<void> };

export function ThreadComposer({ incident, onSynced }: Props) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState('');
  const card = incident.slack_card;
  if (!card||(!card.thread_linked&&!sandbox())) return null;
  return (
    <form
      className="space-y-2 pt-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (sending || !draft.trim()) return;
        setSending(true);
        setStatus('');
        try {
          if(sandbox())await api.slackInteract({incident_id:incident.id,action:'thread_reply',text:draft});else await api.sendThreadReply(incident.id, card.message_ts, draft);
          setDraft('');
          setStatus(sandbox()?'Added to Slack preview':'Delivered to Slack');
          await onSynced();
        } catch (err) {
          setStatus(
            err instanceof Error
              ? err.message
              : 'Delivery unconfirmed. Check the Slack thread before retrying.',
          );
        } finally {
          setSending(false);
        }
      }}
    >
      <div className="flex gap-2">
        <input
          aria-label="Slack thread reply"
          placeholder={'Reply to Slack · ' + card.channel}
          disabled={sending}
          className="min-w-0 flex-1 rounded-lg border border-[#343844] bg-black px-3 py-2 text-xs text-white"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setStatus('');
          }}
        />
        <button
          className="linear-btn-primary flex items-center gap-1 px-3 text-xs disabled:opacity-50"
          disabled={sending || !draft.trim()}
        >
          <Send size={13} />
          {sending ? 'Sending…' : sandbox()?'Add to preview':'Send to Slack'}
        </button>
      </div>
      <div role="status" className="text-xs text-slate-400">
        {status}
      </div>
    </form>
  );
}

export function ChatThread({ incident, onSynced, openThread }: Props & { openThread: () => void }) {
  const card = incident.slack_card;
  if (!card) return null;
  return (
    <details className="mt-2 shrink-0 rounded-lg border border-[#292d36] bg-[#101217] px-3 py-2 text-xs text-slate-300">
      <summary className="cursor-pointer truncate">
        <MessageSquare className="mr-2 inline" size={14} />
        {sandbox()?'Slack preview':card.thread_linked ? 'Slack · ' + card.channel : 'Incident notes'} · {incident.title} ·{' '}
        {card.thread_replies.length} replies
      </summary>
      <div className="max-h-40 space-y-2 overflow-auto py-2">
        {card.thread_replies.slice(-5).map((r) => (
          <p key={r.id} className="whitespace-pre-wrap break-words">
            <strong className="text-indigo-300">{r.author}</strong> ·{' '}
            {new Date(r.timestamp).toLocaleTimeString()} · {r.text}
          </p>
        ))}
      </div>
      <button className="text-indigo-300" onClick={openThread}>
        Open full incident thread →
      </button>
      <ThreadComposer key={card.message_ts} incident={incident} onSynced={onSynced} />
    </details>
  );
}
