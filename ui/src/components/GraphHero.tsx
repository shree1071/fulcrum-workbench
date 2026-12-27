import { useEffect, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { accounts } from '../workspace';
import { FulcrumMascotIcon } from './FulcrumMascot';
import { PixelIcon } from './PixelIcon';

const stops = {
  browser: [14, 50, 'screen', 'Browser'],
  site: [50, 29, 'storefront', 'Fulcrum'],
  github: [50, 77, 'branch', 'GitHub PR'],
  assets: [85, 18, 'inventory', 'Assets'],
  api: [85, 59, 'shield', accounts ? 'Session' : 'API'],
} as const;
type Service = keyof typeof stops;
const names = Object.keys(stops) as Service[];
const links: [Service, Service][] = [
  ['browser', 'site'],
  ['site', 'assets'],
  ['site', 'api'],
  ['browser', 'github'],
];
const probes = {
  site: ['/', 'text/html'],
  assets: ['/logos/fulcrum-mark.svg', 'image/svg+xml'],
  api: [accounts ? '/account/status' : '/api/state', 'application/json'],
  github: ['https://api.github.com/repos/shree1071/online-boutique-chaos/pulls/6', 'application/json'],
};
type Target = keyof typeof probes;
type Reading = { status: 'up' | 'down' | 'unknown'; text: string; at: number };
async function check(id: Target, signal: AbortSignal): Promise<Reading> {
  const start = performance.now();
  const [url, mime] = probes[id];
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      credentials: id === 'github' ? 'omit' : 'same-origin',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]),
    });
    const http = 'HTTP ' + response.status;
    if (!response.ok)
      return { status: response.status >= 500 ? 'down' : 'unknown', text: http, at: Date.now() };
    if (!response.headers.get('content-type')?.includes(mime)) throw Error();
    let note = '';
    if (mime === 'application/json') {
      const data = await response.json();
      if (id === 'github') {
        if (data.number !== 6) throw Error();
        note = 'PR #6 ' + (data.merged ? 'merged' : data.state) + ' · ';
      }
      if (id === 'api' && accounts && typeof data.signedIn !== 'boolean') throw Error();
    } else await response.arrayBuffer();
    return {
      status: 'up',
      text: note + http + ' · ' + Math.round(performance.now() - start) + ' ms',
      at: Date.now(),
    };
  } catch {
    return { status: 'unknown', text: 'Check unavailable', at: Date.now() };
  }
}

export function GraphHero({ open, chat }: { open: () => void; chat: () => void }) {
  const [selected, select] = useState<Service>('site');
  const [readings, set] = useState<Partial<Record<Target, Reading>>>({});
  const [refresh, request] = useState(0);
  const [busy, working] = useState(false);
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const control = new AbortController();
    const signal = control.signal;
    let checking = false,
      lastGit = 0;
    async function poll() {
      if (document.hidden || checking) return;
      checking = true;
      working(true);
      const targets: Target[] = ['site', 'api', 'assets'];
      if (Date.now() - lastGit >= 300000) {
        targets.push('github');
        lastGit = Date.now();
      }
      await Promise.all(
        targets.map(async (id) => {
          const reading = await check(id, signal);
          if (!signal.aborted) set((prev) => ({ ...prev, [id]: reading }));
        }),
      );
      checking = false;
      if (!signal.aborted) {
        tick(Date.now());
        working(false);
      }
    }
    const start = setTimeout(poll, 0);
    const timer = setInterval(poll, 30000);
    const resume = () => {
      if (!document.hidden) {
        tick(Date.now());
        void poll();
      }
    };
    document.addEventListener('visibilitychange', resume);
    return () => {
      clearTimeout(start);
      clearInterval(timer);
      control.abort();
      document.removeEventListener('visibilitychange', resume);
    };
  }, [refresh]);
  function reading(id: Service) {
    if (id === 'browser') return { status: 'up', text: 'This page is running in your browser.' };
    const r = readings[id];
    if (!r) return { status: 'unknown', text: 'Checking…' };
    if (now - r.at > (id === 'github' ? 330000 : 60000))
      return { status: 'unknown', text: 'Waiting for a fresh reading' };
    return { status: r.status, text: r.text + ' · ' + new Date(r.at).toLocaleTimeString() };
  }
  const current = reading(selected);
  const failed = names.some((id) => reading(id).status === 'down');
  return (
    <section id="service-map" className="night-section">
      <div className="night-intro">
        <span className="night-tag">01 / Live checks</span>
        <h2>
          How is <em>Fulcrum</em> running?
        </h2>
        <p>
          Pick an endpoint to see its response from your browser. This page checks Fulcrum every 30 seconds
          and GitHub every five minutes.
        </p>
      </div>
      <div className="shop-window">
        <div className="shop-toolbar">
          <span>
            <i
              style={{
                background: failed
                  ? '#ff768c'
                  : names.some((id) => reading(id).status === 'unknown')
                    ? '#a8a1c5'
                    : undefined,
              }}
            />
            Endpoint status
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => request((n) => n + 1)}
            className="night-action"
          >
            <RefreshCw size={14} />
            {busy ? 'Checking…' : 'Refresh checks'}
          </button>
        </div>
        <div className="pixel-map">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {links.map(([from, to]) => {
              const [x, y] = stops[from],
                [a, b] = stops[to],
                mid = (x + a) / 2;
              const hot = from === selected || to === selected;
              return (
                <path
                  key={from + to}
                  className={hot ? 'shop-impact' : ''}
                  d={`M${x} ${y} H${mid} V${b} H${a}`}
                  vectorEffect="non-scaling-stroke"
                  fill="none"
                  stroke={reading(to).status === 'down' ? '#ff647b' : hot ? '#ffa875' : '#706797'}
                  strokeWidth={hot ? 3 : 2}
                  strokeDasharray={hot ? '7 4' : '4 5'}
                />
              );
            })}
          </svg>
          {names.map((id) => (
            <button
              key={id}
              className="pixel-stop"
              data-state={reading(id).status}
              aria-pressed={id === selected}
              onClick={() => select(id)}
              title={reading(id).text}
              style={{ left: stops[id][0] + '%', top: stops[id][1] + '%' }}
            >
              <PixelIcon name={stops[id][2]} />
              <span>
                <i />
                {stops[id][3]}
              </span>
            </button>
          ))}
        </div>
        <div className="shop-readout" aria-live="polite">
          <FulcrumMascotIcon size={31} mood={failed ? 'alert' : 'ready'} />
          <div>
            <b>{stops[selected][3]}</b> · {current.text}
          </div>
          {selected === 'github' ? (
            <a href="#github-pr" className="night-link">
              See the diff <ArrowRight size={16} />
            </a>
          ) : (
            <button onClick={open}>
              Map a repository <ArrowRight size={16} />
            </button>
          )}
        </div>
      </div>
      <div className="shop-after">
        Investigate your infrastructure{' '}
        <button onClick={chat}>
          Ask Lory <ArrowRight size={14} />
        </button>
      </div>
    </section>
  );
}
