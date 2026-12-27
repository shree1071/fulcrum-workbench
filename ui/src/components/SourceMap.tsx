import { useState } from 'react';
import {
  Activity,
  BookOpen,
  ChevronDown,
  Folder,
  GitBranch,
  Github,
  Logs,
  Network,
  Slack,
  ExternalLink,
  Plug,
} from 'lucide-react';
import type { Investigation } from '../investigation';
import type { Source } from '../sources';

function Badge({ name }: { name: string }) {
  const Icon = /github/i.test(name)
    ? Github
    : /git|pull request/i.test(name)
      ? GitBranch
      : /slack/i.test(name)
        ? Slack
        : /folder/i.test(name)
          ? Folder
          : /knowledge/i.test(name)
            ? BookOpen
            : /log/i.test(name)
              ? Logs
              : /runtime|kubernetes|docker/i.test(name)
                ? Network
                : Activity;
  return <Icon size={15} />;
}

export function SourceMap({
  trace,
  node,
  onConnect,
}: {
  trace: Investigation;
  node: string;
  onConnect?: (id: string) => void;
}) {
  const [active, choose] = useState('');
  const groups = new Map<string, Source[]>();
  for (const s of trace.sources ?? []) {
    if (s.node && s.node !== node) continue;
    const key = (s.node ? 'Service' : 'Investigation') + ' · ' + s.name;
    const list = groups.get(key) ?? [];
    list.push(s);
    groups.set(key, list);
  }
  const selected = groups.get(active);
  const connections = trace.connections ?? [];
  if (!groups.size && !connections.length) return null;
  return (
    <section className="ip-sources" aria-label="Source map">
      {['Service', 'Investigation'].map((scope) => {
        const entries = [...groups].filter(([key]) => key.startsWith(scope + ' · '));
        if (!entries.length) return null;
        return (
          <div key={scope} className="ip-branch">
            <span>{scope === 'Service' ? node : scope}</span>
            {entries.map(([key, items]) => {
              const primary = items.find((s) => s.status === 'Failed') ?? items[0];
              return (
                <button
                  type="button"
                  key={key}
                  aria-expanded={active === key}
                  onClick={() => choose(active === key ? '' : key)}
                >
                  <Badge name={primary.name} />
                  {primary.name} <small data-state={primary.status}>{primary.status}</small>
                  {items.length > 1 && <b>×{items.length}</b>}
                </button>
              );
            })}
          </div>
        );
      })}
      {selected && (
        <div className="ip-readings">
          <strong>{active}</strong>
          {selected.map((s, i) => (
            <div key={i}>
              <small data-state={s.status}>{s.status}</small> {s.detail}
              {s.at && Number.isFinite(Date.parse(s.at)) && <time> · {new Date(s.at).toLocaleString()}</time>}
              {s.url && /^https:\/\/github\.com\//.test(s.url) && (
                <a href={s.url} target="_blank" rel="noreferrer">
                  Open GitHub <ExternalLink size={12} />
                </a>
              )}
            </div>
          ))}
        </div>
      )}
      <details>
        <summary>
          <Plug size={14} /> Workspace connections ({connections.length}) <ChevronDown size={12} />
        </summary>
        <p>Connection status alone doesn’t show which tools ran or what permissions they have.</p>
        {connections.map((s, i) => (
          <div key={i} className="ip-link">
            <Badge name={s.name} />
            <strong>{s.name}</strong>
            <small data-state={s.status}>{s.status}</small>
            {s.detail}
            {onConnect && s.connector && (
              <button type="button" onClick={() => onConnect(s.connector!)}>
                Inspect
              </button>
            )}
          </div>
        ))}
        {onConnect && (
          <button type="button" onClick={() => onConnect('')}>
            Manage connectors
          </button>
        )}
      </details>
    </section>
  );
}
