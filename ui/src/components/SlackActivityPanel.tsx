import { useEffect, useState } from 'react';
import { ExternalLink, GitPullRequest, Hash, MessageSquare, RefreshCw } from 'lucide-react';
import { api } from '../api';
import type { SlackActivitySnapshot } from '../types';

interface Props {
  mode: 'slack' | 'pr';
  onSendLatestPR?: () => Promise<void>;
  hasActiveIncident?: boolean;
  busy?: boolean;
}

export function SlackActivityPanel({ mode, onSendLatestPR, hasActiveIncident, busy }: Props) {
  const [activity, setActivity] = useState<SlackActivitySnapshot | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.getSlackActivity();
      setActivity(res);
    } catch {
      // keep existing view on network hiccup
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 10000);
    return () => clearInterval(timer);
  }, []);

  if (mode === 'slack') {
    const msgs = activity?.messages ?? [];
    return (
      <div className="linear-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Hash className="h-4 w-4 text-[#828fff]" />
            <h3 className="text-sm font-semibold text-[#f7f8f8]">
              Live Slack Messages Sent ({activity?.channel || '#sre-incidents'})
            </h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                activity?.slack_live
                  ? 'bg-[#27a644]/15 text-[#27a644]'
                  : 'bg-[#18191a] text-[#8a8f98]'
              }`}
            >
              {activity?.slack_live ? 'Socket Mode Connected' : 'Local Feed'}
            </span>
          </div>
          <button
            onClick={() => void load()}
            disabled={loading}
            className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {msgs.length === 0 ? (
          <div className="linear-inset flex items-center gap-3 p-4 text-xs text-[#8a8f98]">
            <MessageSquare className="h-4 w-4 shrink-0 text-[#62666d]" />
            <span>
              No messages found in {activity?.channel || 'Slack'} yet. Trigger an outage or mention{' '}
              <code className="text-[#828fff]">@fulcrum</code> in Slack to see live cards, PR links, and thread replies
              appear here.
            </span>
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
            {msgs.map((m) => (
              <div
                key={m.ts + m.source}
                className={`rounded-[10px] border p-3.5 text-xs ${
                  m.is_bot
                    ? 'border-[#5e6ad2]/30 bg-[#12131a]'
                    : 'border-[#23252a] bg-[#0d0e10]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8a8f98]">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[#f7f8f8]">{m.author}</span>
                    {m.is_bot && (
                      <span className="rounded bg-[#5e6ad2]/20 px-1.5 py-0.5 text-[10px] font-medium text-[#c5cbff]">
                        APP
                      </span>
                    )}
                    <span className="font-mono text-[#62666d]">#{m.channel}</span>
                  </div>
                  <span className="font-mono text-[#62666d]">
                    {m.timestamp ? new Date(m.timestamp).toLocaleString() : m.ts}
                  </span>
                </div>
                <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-[#d0d6e0]">{m.text}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const prs = activity?.pull_requests ?? [];
  return (
    <div className="linear-panel p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <GitPullRequest className="h-4 w-4 text-[#27a644]" />
          <h3 className="text-sm font-semibold text-[#f7f8f8]">
            Live GitHub Pull Requests {activity?.github_repo ? `(${activity.github_repo})` : ''}
          </h3>
        </div>
        <div className="flex items-center gap-2">
          {hasActiveIncident && onSendLatestPR && (
            <button
              onClick={() => void onSendLatestPR()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#27a644] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2ebf4f] disabled:opacity-50"
            >
              <GitPullRequest className="h-3.5 w-3.5" />
              Send Live PR
            </button>
          )}
          <button
            onClick={() => void load()}
            disabled={loading}
            className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {prs.length === 0 ? (
        <div className="linear-inset p-4 text-xs text-[#8a8f98]">
          No live GitHub Pull Requests loaded yet for {activity?.github_repo || 'configured repository'}.
        </div>
      ) : (
        <div className="space-y-2.5">
          {prs.map((pr) => (
            <div
              key={pr.number}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#23252a] bg-[#0d0e10] p-3.5 text-xs"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      pr.state === 'merged'
                        ? 'bg-[#5e6ad2]/20 text-[#828fff]'
                        : pr.state === 'closed'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-[#27a644]/15 text-[#7ce39c]'
                    }`}
                  >
                    #{pr.number} · {pr.state}
                  </span>
                  <span className="font-medium text-[#f7f8f8]">{pr.title}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#8a8f98]">
                  <span>by {pr.author}</span>
                  <span>·</span>
                  <code className="text-[#828fff]">{pr.branch}</code>
                  {pr.created_at && <span>· {new Date(pr.created_at).toLocaleString()}</span>}
                </div>
              </div>
              <a
                href={pr.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#27a644]/40 bg-[#27a644]/10 px-3 py-1.5 text-xs font-medium text-[#7ce39c] hover:bg-[#27a644]/20"
              >
                Open PR on GitHub <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
