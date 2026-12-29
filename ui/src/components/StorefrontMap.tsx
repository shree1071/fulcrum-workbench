import { ArrowRight, Database, Globe, Network, Server } from 'lucide-react';
import type { storefrontMap } from '../incidentMap';

type Observations = NonNullable<ReturnType<typeof storefrontMap>>;

export function StorefrontMap({ map }: { map: Observations }) {
  const nodes = [
    { name: 'Storefront', icon: Globe, detail: 'GET /', value: map.http, failed: map.http?.startsWith('HTTP 5') },
    { name: 'frontend', icon: Server, detail: map.method, value: map.frontend, failed: map.frontend?.startsWith('0/') },
    { name: map.service, icon: Database, detail: map.error || 'Dependency', value: map.dependency, failed: map.dependency?.startsWith('0/') },
  ];
  return (
    <section aria-label="Incident map" className="rounded-xl border border-white/10 bg-[#101113] p-4">
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm font-medium">
        <Network size={16} className="text-indigo-300" /> Incident map
        {map.observed && <time className="ml-auto text-xs font-normal text-zinc-400" dateTime={map.observed}>
          Recorded {new Date(map.observed).toLocaleString()}
        </time>}
      </div>
      <div className="flex flex-col items-stretch md:flex-row">
        {nodes.map(({ name, icon: Icon, value, detail, failed }, i) => (
          <div key={name} className="contents">
            {i > 0 && <ArrowRight className="mx-auto my-1 rotate-90 self-center text-zinc-500 md:mx-3 md:rotate-0" size={18} />}
            <div className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#17181c] px-4 py-3">
              <div className="flex items-center gap-2 text-sm font-medium text-zinc-100">
                <Icon size={15} className="text-zinc-400" /> {name}
              </div>
              <div className={'mt-2 font-mono text-lg ' + (failed ? 'text-rose-300' : 'text-zinc-100')}>
                {value ?? 'Awaiting data'}
              </div>
              <div className="mt-1 break-words text-xs text-zinc-400">{detail}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
        <span>{map.injected ? 'Chaos Mesh · Pod failure confirmed' : 'Pod failure unconfirmed'}</span>
        <a className="text-indigo-300 hover:underline" href={'http://127.0.0.1:' + map.port + '/'} target="_blank" rel="noreferrer">Open storefront ↗</a>
      </div>
    </section>
  );
}
