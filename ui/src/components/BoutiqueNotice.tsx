import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Radio } from 'lucide-react';

import type { BoutiqueSignal } from '../boutique';

const messages = {
  started: 'Currency pod experiment started · Checking storefront',
  outage: 'Storefront returned HTTP 500 · Currency pod failure experiment',
  recovering: 'Removing the fault · Checking storefront availability',
  recovered: 'Storefront recovered · HTTP 200 confirmed',
};

export function useBoutiqueNotice(enabled: boolean) {
  const [notice, setNotice] = useState<BoutiqueSignal>();
  useEffect(() => {
    // Only the local lab serves the operator's status file.
    if (!enabled || !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return;
    const controller = new AbortController();
    let timer: number;
    async function read() {
      try {
        const res = await fetch('/boutique-notice.json', { cache: 'no-store', signal: controller.signal });
        if (!res.ok) throw Error('Notice unavailable');
        const next: BoutiqueSignal = await res.json();
        const age = Date.now() - next.at;
        const ttl = next.phase === 'recovered' ? 30000 : next.phase === 'started' ? 90000 : 300000;
        const valid = Object.prototype.hasOwnProperty.call(messages, next.phase) && age >= 0 && age < ttl;
        if (!controller.signal.aborted) setNotice((prev) => {
          if (!valid) return undefined;
          return prev?.at === next.at && prev.phase === next.phase && prev.incidentId === next.incidentId ? prev : next;
        });
      } catch {
        if (!controller.signal.aborted) setNotice(undefined);
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(read, document.hidden ? 2500 : 500);
      }
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [enabled]);
  return enabled ? notice : undefined;
}

export function BoutiqueNotice({ notice, open }: { notice?: BoutiqueSignal; open: (id: string) => void }) {
  if (!notice) return null;
  const down = notice.phase === 'outage';
  const recovered = notice.phase === 'recovered';
  const Icon = down ? AlertTriangle : recovered ? CheckCircle2 : Radio;
  const tone = down ? 'border-rose-400/30 bg-rose-500/10 text-rose-200'
    : recovered ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
    : 'border-amber-400/30 bg-amber-500/10 text-amber-200';
  return (
    <div role={down ? 'alert' : 'status'} className={`flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 ${tone}`}>
      <Icon size={18} aria-hidden />
      <div className="flex-1">
        <div className="text-sm font-medium">{messages[notice.phase]}</div>
        <div className="mt-1 text-xs opacity-80">
          Chaos Mesh · boutique/currencyservice · {new Date(notice.at).toLocaleTimeString()}
          {down && !notice.incidentId && ' · Waiting for incident link'}
        </div>
      </div>
      {notice.incidentId && (
        <button type="button" onClick={() => open(notice.incidentId!)} className="text-xs font-semibold underline underline-offset-4">
          View incident
        </button>
      )}
    </div>
  );
}
