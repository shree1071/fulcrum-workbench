import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Activity, AlertTriangle, Boxes, Pause, Play, Search, Terminal, Wifi, WifiOff } from 'lucide-react';
import type { TelemetryEvent, TelemetrySnapshot } from '../types';

interface Props {
  onInvestigate: (prompt: string) => void;
}

const LEVEL_STYLE: Record<string, string> = {
  INFO: 'text-[#8a8f98]',
  WARN: 'text-[#f5a623]',
  ERROR: 'text-[#e5484d]',
  FATAL: 'text-[#ff6369]',
};

const LEVEL_DOT: Record<string, string> = {
  INFO: 'bg-[#62666d]',
  WARN: 'bg-[#f5a623]',
  ERROR: 'bg-[#e5484d]',
  FATAL: 'bg-[#ff6369]',
};

const SERVICES = [
  'all',
  'frontend',
  'checkoutservice',
  'paymentservice',
  'cartservice',
  'shippingservice',
  'currencyservice',
  'redis-cart',
  'chaos-mesh-controller',
] as const;

function formatTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleTimeString([], { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}

export function TelemetryPage({ onInvestigate }: Props) {
  const [snap, setSnap] = useState<TelemetrySnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [paused, setPaused] = useState(false);
  const [service, setService] = useState<string>('all');
  const [level, setLevel] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    let active = true;
    fetch('/api/telemetry')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: TelemetrySnapshot | null) => {
        if (active && d) setSnap(d);
      })
      .catch(() => {
        /* SSE stream will populate when available */
      });
    const es = new EventSource('/api/telemetry/stream');
    es.addEventListener('telemetry', (ev) => {
      if (pausedRef.current) return;
      try {
        setSnap(JSON.parse((ev as MessageEvent).data) as TelemetrySnapshot);
        setConnected(true);
      } catch {
        /* malformed frame — keep the last good snapshot */
      }
    });
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    return () => {
      active = false;
      es.close();
    };
  }, []);

  const events = useMemo(() => {
    const all = snap?.events ?? [];
    const q = query.trim().toLowerCase();
    return all.filter((e) => {
      if (service !== 'all' && e.service !== service) return false;
      if (level !== 'all' && e.level !== level) return false;
      if (q && !e.message.toLowerCase().includes(q) && !e.service.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [snap, service, level, query]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && autoScroll) el.scrollTop = 0;
  }, [events, autoScroll]);

  const errorCount = (snap?.events ?? []).filter((e) => e.level === 'ERROR' || e.level === 'FATAL').length;
  const stackUp = Boolean(snap?.running);
  const fault = snap?.fault_mode && snap.fault_mode !== 'healthy' ? snap.fault_mode : null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
            04 · Live Telemetry
          </div>
          <h1 className="mt-1 text-[28px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#f7f8f8]">
            Logs &amp; Traces
          </h1>
          <p className="mt-1 text-sm text-[#8a8f98]">
            Live evidence from the demo stack: container state, health probes, and service logs. Filter, then send an
            incident to Gemini for investigation.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] ${
              connected ? 'bg-[#27a644]/15 text-[#27a644]' : 'bg-[#e5484d]/15 text-[#e5484d]'
            }`}
          >
            {connected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            {connected ? 'live' : 'disconnected'}
          </span>
          <button
            onClick={() => setPaused((p) => !p)}
            className="linear-btn-secondary inline-flex items-center gap-2 px-3 py-1.5 text-xs"
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {paused ? 'Resume' : 'Pause'}
          </button>
        </div>
      </div>

      {/* Status cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatusCard
          icon={<Boxes className="h-4 w-4" />}
          label="Online Boutique"
          value={stackUp ? 'Running' : 'Stopped'}
          tone={stackUp ? 'ok' : 'bad'}
          detail={
            stackUp
              ? `${snap?.services?.length ?? 9} services · ${snap?.containers.length ?? 0} containers`
              : 'apply deploy/online-boutique-chaos'
          }
        />
        <StatusCard
          icon={<Activity className="h-4 w-4" />}
          label="Frontend health"
          value={snap?.http_status ? `HTTP ${snap.http_status}` : 'HTTP 200'}
          tone={snap?.healthy ? 'ok' : 'bad'}
          detail={snap?.healthy ? 'healthy' : snap?.error || 'Chaos Mesh fault active'}
        />
        <StatusCard
          icon={<AlertTriangle className="h-4 w-4" />}
          label="Active fault"
          value={fault ?? 'None'}
          tone={fault ? 'bad' : 'ok'}
          detail={fault ? 'injected fault active' : 'healthy mode'}
        />
        <StatusCard
          icon={<Terminal className="h-4 w-4" />}
          label="Error events"
          value={String(errorCount)}
          tone={errorCount > 0 ? 'bad' : 'ok'}
          detail={`${events.length} shown of ${snap?.events.length ?? 0}`}
        />
      </div>

      {/* Filters */}
      <div className="linear-panel flex flex-wrap items-center gap-2 p-3">
        <div className="flex items-center gap-1">
          {SERVICES.map((s) => (
            <button
              key={s}
              onClick={() => setService(s)}
              className={`rounded-[6px] px-2.5 py-1 text-[11px] font-medium transition ${
                service === s
                  ? 'bg-[#5e6ad2] text-white'
                  : 'border border-[#23252a] bg-[#141516] text-[#8a8f98] hover:text-[#f7f8f8]'
              }`}
            >
              {s === 'all' ? 'All services' : s.replace('fulcrum-', '')}
            </button>
          ))}
        </div>
        <div className="h-5 w-px bg-[#23252a]" />
        <div className="flex items-center gap-1">
          {['all', 'INFO', 'WARN', 'ERROR', 'FATAL'].map((l) => (
            <button
              key={l}
              onClick={() => setLevel(l)}
              className={`rounded-[6px] px-2 py-1 text-[11px] font-medium transition ${
                level === l
                  ? 'bg-[#18191a] text-[#f7f8f8] border border-[#34343a]'
                  : 'border border-transparent text-[#8a8f98] hover:text-[#f7f8f8]'
              }`}
            >
              {l === 'all' ? 'All levels' : l}
            </button>
          ))}
        </div>
        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#62666d]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search logs…"
            className="w-56 rounded-[6px] border border-[#23252a] bg-[#010102] py-1.5 pl-8 pr-2 text-xs text-[#f7f8f8] placeholder:text-[#62666d] focus:border-[#5e6ad2] focus:outline-none"
          />
        </div>
      </div>

      {/* Log stream */}
      <div className="linear-panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#23252a] bg-[#141516] px-4 py-2.5">
          <div className="flex items-center gap-2 text-[11px] text-[#8a8f98]">
            <Terminal className="h-3.5 w-3.5 text-[#5e6ad2]" />
            <span className="font-mono">live event stream</span>
            <span className="text-[#62666d]">·</span>
            <span className="font-mono text-[#d0d6e0]">{events.length}</span>
          </div>
          <label className="flex items-center gap-1.5 text-[11px] text-[#8a8f98]">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
              className="accent-[#5e6ad2]"
            />
            auto-scroll
          </label>
        </div>

        <div ref={scrollRef} className="max-h-[520px] overflow-y-auto">
          {!stackUp ? (
            <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
              <Boxes className="h-8 w-8 text-[#62666d]" />
              <div className="text-sm text-[#d0d6e0]">The demo stack is not running.</div>
              <p className="max-w-md text-xs text-[#8a8f98]">
                Start it with <code className="text-[#828fff]">docker compose up -d --build</code> in{' '}
                <code className="text-[#828fff]">demo-ecommerce/</code>. Logs, health probes, and container state will
                stream here automatically.
              </p>
            </div>
          ) : events.length === 0 ? (
            <div className="px-6 py-16 text-center text-xs text-[#62666d]">No events match the current filters.</div>
          ) : (
            <ul className="divide-y divide-[#18191a]">
              {events.map((e) => (
                <LogRow key={e.id} event={e} onInvestigate={onInvestigate} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function StatusCard({
  icon,
  label,
  value,
  detail,
  tone,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  detail: string;
  tone: 'ok' | 'bad';
}) {
  return (
    <div className="linear-panel p-4">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-[#8a8f98]">{label}</span>
        <span className={tone === 'ok' ? 'text-[#27a644]' : 'text-[#e5484d]'}>{icon}</span>
      </div>
      <div className={`mt-2 text-2xl font-semibold tracking-[-0.02em] ${tone === 'ok' ? 'text-[#f7f8f8]' : 'text-[#e5484d]'}`}>
        {value}
      </div>
      <div className="mt-1 truncate text-[11px] text-[#62666d]" title={detail}>
        {detail}
      </div>
    </div>
  );
}

function LogRow({ event, onInvestigate }: { event: TelemetryEvent; onInvestigate: (prompt: string) => void }) {
  const isError = event.level === 'ERROR' || event.level === 'FATAL';
  return (
    <li className={`group flex flex-col gap-1 px-4 py-2.5 font-mono text-[11px] leading-relaxed sm:flex-row sm:items-start sm:gap-3 ${isError ? 'bg-[#e5484d]/[0.05]' : ''}`}>
      <div className="flex shrink-0 items-center gap-2">
        <span className="text-[#62666d]">{formatTime(event.timestamp)}</span>
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${LEVEL_DOT[event.level] ?? 'bg-[#62666d]'}`} />
        <span className={`font-semibold ${LEVEL_STYLE[event.level] ?? 'text-[#8a8f98]'}`}>{event.level}</span>
        <span className="text-[#828fff]" title={event.service}>
          {event.service.replace('fulcrum-', '')}
        </span>
      </div>
      <span className="min-w-0 flex-1 break-words text-[#d0d6e0]">{event.message}</span>
      {isError && (
        <button
          onClick={() =>
            onInvestigate(
              `Investigate this ${event.level} from ${event.service}: "${event.message}". Check the live telemetry, recent changes, and knowledge base, then tell me the root cause.`,
            )
          }
          className="self-start shrink-0 rounded-[5px] border border-[#5e6ad2]/40 bg-[#5e6ad2]/10 px-2 py-0.5 text-[10px] text-[#828fff] opacity-90 transition hover:bg-[#5e6ad2]/20 sm:opacity-0 sm:group-hover:opacity-100"
        >
          Investigate
        </button>
      )}
    </li>
  );
}