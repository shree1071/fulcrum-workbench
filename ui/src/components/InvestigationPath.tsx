import { SourceMap } from './SourceMap';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Box,
  ChevronDown,
  Globe,
  Database,
  CreditCard,
  GitCommitHorizontal,
  Pause,
  Play,
  ShoppingCart,
  Activity,
} from 'lucide-react';
import type { Investigation } from '../investigation';
import { FulcrumMascotIcon } from './FulcrumMascot';
import './investigation.css';

function Icon({ name }: { name: string }) {
  const Glyph = /front|web|gateway|store/i.test(name)
    ? Globe
    : /cart|checkout/i.test(name)
      ? ShoppingCart
      : /pay/i.test(name)
        ? CreditCard
        : /inventory|redis|db|sql/i.test(name)
          ? Database
          : Box;
  return <Glyph size={18} />;
}

export function InvestigationPath({
  trace,
  saved = false,
  onConnect,
  openGuide,
}: {
  trace: Investigation;
  saved?: boolean;
  onConnect?: (id: string) => void;
  openGuide?: () => void;
}) {
  const [index, select] = useState(trace.nodes.length - 1);
  const [playing, play] = useState(false);
  const track = useRef<HTMLDivElement>(null);
  const node = trace.nodes[index] ?? trace.nodes.at(-1)!;
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      if (index >= trace.nodes.length - 1) play(false);
      else select(index + 1);
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [playing, index, trace.nodes.length]);
  useEffect(() => {
    const row = track.current;
    const active = row?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
    if (!row || !active) return;
    if (row.scrollHeight > row.clientHeight)
      row.scrollTop +=
        active.getBoundingClientRect().top -
        row.getBoundingClientRect().top -
        (row.clientHeight - active.clientHeight) / 2;
    row.scrollLeft +=
      active.getBoundingClientRect().left -
      row.getBoundingClientRect().left -
      (row.clientWidth - active.clientWidth) / 2;
  }, [index]);
  const time = Date.parse(trace.checked);
  return (
    <section className="ip" aria-label="Investigation path">
      <div className="ip-top">
        <FulcrumMascotIcon size={21} mood={playing ? 'investigating' : 'ready'} />
        <strong>{saved ? 'Captured path' : 'Investigation path'}</strong>
        <span>
          {trace.source}
          {Number.isFinite(time) ? ' · ' + new Date(time).toLocaleTimeString() : ''}
        </span>
        {playing && (
          <span role="status">
            Hop {index + 1} of {trace.nodes.length}
          </span>
        )}
        {trace.nodes.length > 1 && (
          <button
            type="button"
            className="ip-replay"
            onClick={() => {
              if (!playing) select(0);
              play(!playing);
            }}
          >
            {playing ? <Pause size={13} /> : <Play size={13} />}
            {playing ? 'Pause' : 'Replay path'}
          </button>
        )}
      </div>
      <div className="ip-track" ref={track}>
        {trace.nodes.map((n, i) => (
          <div key={n.name} className="ip-segment">
            {i > 0 && (
              <div className="ip-wire" title={n.reason}>
                <ArrowRight size={15} />
              </div>
            )}
            <button
              className="ip-node"
              aria-label={n.name + ' · ' + n.status}
              data-health={n.status}
              aria-pressed={node === n}
              onClick={() => {
                play(false);
                select(i);
              }}
            >
              <span>
                <Icon name={n.name} />
                <strong title={n.name}>{n.name}</strong>
              </span>
              <span>
                <i />
                {n.status}
                {n.errors && n.errors.length > 1 && (
                  <svg aria-label="Error rate history" viewBox="0 0 64 20">
                    <polyline
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      points={n.errors
                        .map((e, k) =>
                          [
                            (k * 63) / (n.errors!.length - 1),
                            18 - (16 * Math.min(100, Math.max(0, e))) / 100,
                          ].join(','),
                        )
                        .join(' ')}
                    />
                  </svg>
                )}
              </span>
            </button>
          </div>
        ))}
      </div>
      <div className="ip-observation" aria-live="polite">
        <Activity size={15} />
        <strong>{node.name}</strong>
        <span>
          {node.evidence.length
            ? node.evidence.join(' · ')
            : /simulation/i.test(trace.source)
              ? 'Simulated state · no measured traffic'
              : 'No metric samples for this node'}
        </span>
        {node.reason && <span className="ip-reason">{node.reason}</span>}
      </div>
      <SourceMap key={node.name} trace={trace} node={node.name} onConnect={onConnect} />
      {trace.warning && <div className="ip-warning">{trace.warning}</div>}
      <div className="ip-bottom">
        {trace.fault ? (
          <details>
            <summary>
              <ChevronDown size={14} />
              {trace.callers.length} potential upstream {trace.callers.length === 1 ? 'caller' : 'callers'} ·{' '}
              {trace.fault}
            </summary>
            <p>
              {trace.callers.join(', ') || 'No callers found'}. Dependency links show possible impact. Verify
              each caller against its own signals.
            </p>
          </details>
        ) : (
          <span>No failing dependency identified on this path</span>
        )}
        {trace.alert && (
          <details>
            <summary>
              <GitCommitHorizontal size={16} />
              {trace.alert.change ? 'Suspected change' : 'Incident evidence'}
            </summary>
            <p>
              {trace.alert.name} · {new Date(trace.alert.at).toLocaleString()} · {trace.alert.id}
            </p>
            {trace.alert.change && <strong>{trace.alert.change}</strong>}
            {trace.alert.hypothesis && <p>Hypothesis · {trace.alert.hypothesis}</p>}
            {trace.alert.tools.length > 0 && <p>Recorded tools · {trace.alert.tools.join(' · ')}</p>}
            {trace.alert.gaps.map((gap, i) => (
              <p key={i} className="ip-warning">
                Missing evidence · {gap}
              </p>
            ))}
          </details>
        )}
        {trace.guides?.length ? (
          <details>
            <summary>
              <BookOpen size={14} />
              {trace.guides.length} related {trace.guides.length === 1 ? 'runbook' : 'runbooks'}
            </summary>
            {trace.guides.map((g) => (
              <div key={g.title + g.service}>
                <strong>{g.title}</strong>
                <ol>
                  {g.steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              </div>
            ))}
            {openGuide && (
              <button onClick={openGuide}>
                Open runbook <ArrowRight size={14} />
              </button>
            )}
          </details>
        ) : null}
      </div>
    </section>
  );
}
