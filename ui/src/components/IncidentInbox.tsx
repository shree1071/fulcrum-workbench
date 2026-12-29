import { isCartDemo } from '../storefrontDemo';
import { ChevronRight, Search } from 'lucide-react';
import type { IncidentRecord } from '../types';

type Props = {
  rows: IncidentRecord[];
  query: string;
  search: (q: string) => void;
  open: (id: string) => void;
};

export function IncidentInbox({ rows, query, search, open }: Props) {
  return (
    <section aria-label="Detected incidents" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-zinc-300">
          Detected incidents <span className="ml-1 text-zinc-500">{rows.length}</span>
        </h2>
        <label className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-2.5 text-zinc-500" size={15} />
          <input
            aria-label="Search incidents"
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="Search service, alert or incident"
            className="w-full rounded-lg border border-white/10 bg-[#101113] py-2 pl-9 pr-3 text-sm text-white"
          />
        </label>
      </div>
      <div className="divide-y divide-white/10 overflow-hidden rounded-xl border border-white/10 bg-[#0e0f11]">
        {rows.length === 0 && (
          <p className="p-10 text-center text-sm text-zinc-400">
            {query.trim() ? 'No matching incidents.' : 'No incidents detected yet.'}
          </p>
        )}
        {rows.map((inc) => {
          const hot = /critical|high|sev[- ]?1/i.test(inc.severity);
          const cause = inc.root_causes[0]?.summary;
          return (
            <button
              type="button"
              key={inc.id}
              onClick={() => open(inc.id)}
              className="group flex w-full items-center gap-3 px-4 py-5 text-left hover:bg-white/[.04] sm:px-6"
            >
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                  <span
                    className={
                      'flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide ' +
                      (hot ? 'text-rose-300' : 'text-amber-300')
                    }
                  >
                    <span className="size-1.5 rounded-full bg-current" />
                    {inc.severity}
                  </span>
                  <span className="break-all font-mono">
                    {isCartDemo(inc) ? inc.workload : inc.namespace + '/' + inc.workload}
                  </span>
                  <time className="sm:ml-auto" dateTime={inc.started_at}>
                    {new Date(inc.started_at).toLocaleString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    })}
                  </time>
                </span>
                <span className="mt-2 block break-words text-[15px] font-medium text-white">
                  {inc.title || inc.alert_name}
                </span>
                <span className="mt-1 line-clamp-2 break-words text-[13px] leading-5 text-zinc-400">
                  {inc.status === 'investigating'
                    ? 'Lory is collecting evidence.'
                    : cause && cause !== inc.title
                      ? 'Suspected cause · ' + cause
                      : inc.alert_name +
                        ' · ' +
                        (inc.status === 'completed' ? 'Findings ready' : 'Investigation incomplete')}
                </span>
              </span>
              <ChevronRight size={17} className="shrink-0 text-zinc-500 group-hover:text-indigo-300" />
            </button>
          );
        })}
      </div>
    </section>
  );
}
