import { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  BookOpen,
  ChevronDown,
  ExternalLink,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AuditEntry,
  CatalogEntryView,
  IncidentRecord,
  ObservabilityStatus,
  RunbookEntry,
} from '../types';
import { Markdown } from './Markdown';
import { SelfImprovingLoop } from './SelfImprovingLoop';

interface Props {
  entries: CatalogEntryView[];
  auditLog: AuditEntry[];
  incidents?: IncidentRecord[];
  runbooks?: RunbookEntry[];
  obsStatus?: ObservabilityStatus | null;
  onAskLory?: (prompt: string, workload?: string) => void;
  onNavigate?: (tab: 'investigations' | 'runbooks' | 'faults' | 'slack_prs') => void;
}

type CatalogSort = 'trust_desc' | 'recalls_desc' | 'trust_asc' | 'recalls_asc';
type AuditFilter = 'all' | 'executed_merged' | 'blocked_denied' | 'saved_reviewed';

const EXECUTED_DECISIONS = new Set(['executed', 'merged', 'confirmed', 'approved']);
const BLOCKED_DECISIONS = new Set(['blocked', 'denied', 'rejected']);

function classifyDecision(decision: string): Exclude<AuditFilter, 'all'> {
  const d = (decision || '').toLowerCase();
  if (EXECUTED_DECISIONS.has(d)) return 'executed_merged';
  if (BLOCKED_DECISIONS.has(d)) return 'blocked_denied';
  return 'saved_reviewed';
}

function decisionBadgeClass(decision: string): string {
  const bucket = classifyDecision(decision);
  if (bucket === 'executed_merged') return 'bg-[#27a644]/15 text-[#27a644]';
  if (bucket === 'blocked_denied') return 'bg-rose-500/15 text-rose-300';
  return 'bg-[#18191a] text-[#d0d6e0]';
}

function formatTimestamp(ts: string): string {
  if (!ts) return '—';
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return ts;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function trustPct(factor: number): number {
  if (!Number.isFinite(factor)) return 0;
  return Math.max(0, Math.min(100, Math.round(factor * 100)));
}

function trustBarColor(pct: number): string {
  if (pct >= 75) return 'bg-[#27a644]';
  if (pct >= 45) return 'bg-[#5e6ad2]';
  return 'bg-amber-400';
}

export function CatalogAndAudit({
  entries,
  auditLog,
  incidents = [],
  runbooks,
  obsStatus = null,
  onAskLory,
  onNavigate,
}: Props) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<CatalogSort>('trust_desc');
  const [expandedPaths, setExpandedPaths] = useState<Record<string, boolean>>({});
  const [auditFilter, setAuditFilter] = useState<AuditFilter>('all');

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? entries.filter((e) =>
          [e.title, e.path, e.resource, e.type, e.description, e.body]
            .join(' ')
            .toLowerCase()
            .includes(q),
        )
      : [...entries];

    list.sort((a, b) => {
      switch (sortBy) {
        case 'trust_desc':
          return b.trust_factor - a.trust_factor || b.recalls - a.recalls;
        case 'trust_asc':
          return a.trust_factor - b.trust_factor || a.recalls - b.recalls;
        case 'recalls_desc':
          return b.recalls - a.recalls || b.trust_factor - a.trust_factor;
        case 'recalls_asc':
          return a.recalls - b.recalls || a.trust_factor - b.trust_factor;
      }
    });
    return list;
  }, [entries, searchQuery, sortBy]);

  const auditCounts = useMemo(() => {
    const counts = { all: auditLog.length, executed_merged: 0, blocked_denied: 0, saved_reviewed: 0 };
    for (const entry of auditLog) {
      counts[classifyDecision(entry.decision)] += 1;
    }
    return counts;
  }, [auditLog]);

  const filteredAudit = useMemo(() => {
    if (auditFilter === 'all') return auditLog;
    return auditLog.filter((a) => classifyDecision(a.decision) === auditFilter);
  }, [auditLog, auditFilter]);

  const toggleExpand = (path: string) => {
    setExpandedPaths((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const filterPills: Array<{ id: AuditFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: auditCounts.all },
    { id: 'executed_merged', label: 'Executed/Merged', count: auditCounts.executed_merged },
    { id: 'blocked_denied', label: 'Blocked/Denied', count: auditCounts.blocked_denied },
    { id: 'saved_reviewed', label: 'Saved/Reviewed', count: auditCounts.saved_reviewed },
  ];

  return (
    <div className="space-y-5">
      {/* Closed-loop overview grounded in real runtime data */}
      <SelfImprovingLoop
        entries={entries}
        incidents={incidents}
        auditLog={auditLog}
        runbooks={runbooks}
        obsStatus={obsStatus}
        onAskLory={onAskLory}
        onNavigate={onNavigate}
      />

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Live OKF Knowledge Catalog */}
        <div className="linear-panel flex flex-col p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[#5e6ad2]" />
              <h3 className="text-sm font-medium text-[#f7f8f8]">
                OKF Knowledge Catalog ({entries.length})
              </h3>
            </div>
            <span className="text-xs text-[#8a8f98]">Merged PRs power Instant Recall</span>
          </div>

          {entries.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="relative min-w-[180px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#62666d]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter by title, path, resource, or type…"
                  aria-label="Filter OKF catalog entries"
                  className="w-full rounded-[8px] border border-[#23252a] bg-[#010102] py-1.5 pl-8 pr-7 text-xs text-[#f7f8f8] placeholder-[#62666d] focus:border-[#5e6ad2] focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#62666d] hover:text-[#f7f8f8]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <label className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#23252a] bg-[#010102] px-2.5 py-1.5 text-[11px] text-[#8a8f98]">
                <ArrowUpDown className="h-3 w-3 text-[#62666d]" />
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as CatalogSort)}
                  aria-label="Sort catalog entries"
                  className="bg-transparent text-xs text-[#f7f8f8] focus:outline-none"
                >
                  <option value="trust_desc" className="bg-[#0f1011]">
                    Trust (high → low)
                  </option>
                  <option value="recalls_desc" className="bg-[#0f1011]">
                    Recalls (high → low)
                  </option>
                  <option value="trust_asc" className="bg-[#0f1011]">
                    Trust (low → high)
                  </option>
                  <option value="recalls_asc" className="bg-[#0f1011]">
                    Recalls (low → high)
                  </option>
                </select>
              </label>
            </div>
          )}

          {entries.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-[#23252a] bg-[#010102] p-4 text-xs leading-relaxed text-[#8a8f98]">
              <p>
                No entries merged into the local catalog yet. To activate{' '}
                <strong className="text-[#f7f8f8]">Instant Recall</strong>, complete the merge-to-recall loop:
              </p>
              <ol className="mt-2 list-decimal space-y-1 pl-4 text-[#8a8f98]">
                <li>Run an investigation and verify or correct the diagnosis.</li>
                <li>
                  Open the drafted OKF pull request and click{' '}
                  <strong className="text-[#f7f8f8]">Merge PR into KB Catalog</strong>.
                </li>
                <li>Re-run a matching incident to observe real recall reuse and trust scoring.</li>
              </ol>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="flex items-center justify-between gap-2 rounded-[8px] border border-dashed border-[#23252a] bg-[#010102] p-4 text-xs text-[#8a8f98]">
              <span>No catalog entries match “{searchQuery}”.</span>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-[#828fff] hover:underline"
              >
                Clear filter
              </button>
            </div>
          ) : (
            <div className="max-h-[34rem] space-y-2.5 overflow-auto pr-0.5">
              {filteredEntries.map((e) => {
                const expanded = Boolean(expandedPaths[e.path]);
                const pct = trustPct(e.trust_factor);
                return (
                  <div key={e.path} className="linear-inset overflow-hidden text-xs">
                    <button
                      type="button"
                      onClick={() => toggleExpand(e.path)}
                      aria-expanded={expanded}
                      className="flex w-full items-start justify-between gap-3 p-3.5 text-left transition-colors hover:bg-[#18191a]/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[#5e6ad2]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-[#f7f8f8]">{e.title}</span>
                          {e.type && (
                            <span className="rounded-full border border-[#23252a] bg-[#0f1011] px-2 py-0.5 font-mono text-[10px] text-[#8a8f98]">
                              {e.type}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#8a8f98]">
                          <code className="break-all text-[#828fff]">{e.path}</code>
                          <span>·</span>
                          <span>
                            Resource: <code className="text-[#d0d6e0]">{e.resource || '—'}</code>
                          </span>
                        </div>

                        {/* Trust Bar & Recall Stats */}
                        <div className="mt-2.5 flex flex-wrap items-center gap-3">
                          <div className="flex items-center gap-2">
                            <div
                              className="h-1.5 w-24 overflow-hidden rounded-full bg-[#23252a]"
                              title={`Trust factor: ${e.trust_factor.toFixed(2)} (${pct}%)`}
                            >
                              <div
                                className={`h-full rounded-full ${trustBarColor(pct)}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="font-mono text-[11px] text-[#d0d6e0]">
                              {pct}%{' '}
                              <span className="text-[#62666d]">({e.trust_factor.toFixed(2)})</span>
                            </span>
                          </div>
                          <span className="rounded-full bg-[#27a644]/15 px-2 py-0.5 font-mono text-[10px] font-medium text-[#27a644]">
                            {e.recalls} {e.recalls === 1 ? 'recall' : 'recalls'}
                          </span>
                          <span className="rounded-full bg-[#18191a] px-2 py-0.5 font-mono text-[10px] text-[#d0d6e0]">
                            {e.resolved} resolved
                          </span>
                        </div>
                      </div>

                      <ChevronDown
                        className={`mt-0.5 h-4 w-4 shrink-0 text-[#62666d] transition-transform ${
                          expanded ? 'rotate-180 text-[#828fff]' : ''
                        }`}
                      />
                    </button>

                    {expanded && (
                      <div className="border-t border-[#23252a] bg-[#010102] p-3.5">
                        {e.description && (
                          <p className="mb-3 text-xs leading-relaxed text-[#d0d6e0]">{e.description}</p>
                        )}
                        {e.body ? (
                          <div className="max-h-72 overflow-auto rounded-[8px] border border-[#23252a] bg-[#0f1011] p-3">
                            <Markdown text={e.body} />
                          </div>
                        ) : (
                          <p className="text-[11px] text-[#62666d]">No markdown body recorded for this entry.</p>
                        )}

                        {(onAskLory || obsStatus?.default_dashboard_url) && (
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            {onAskLory && (
                              <button
                                type="button"
                                onClick={() =>
                                  onAskLory(
                                    `Explain this OKF knowledge pattern "${e.title}" (${e.path}) for resource "${e.resource}", how to verify it quickly, and whether it applies to any current cluster symptoms.`,
                                    e.resource || undefined,
                                  )
                                }
                                className="linear-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px]"
                              >
                                <Sparkles className="h-3 w-3 text-[#828fff]" />
                                Ask Lory about this pattern
                              </button>
                            )}
                            {obsStatus?.default_dashboard_url && (
                              <a
                                href={obsStatus.default_dashboard_url}
                                target="_blank"
                                rel="noreferrer"
                                className="linear-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] text-[#828fff]"
                              >
                                Open in Grafana
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Tamper-Evident Audit Chain */}
        <div className="linear-panel flex flex-col p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#5e6ad2]" />
              <h3 className="text-sm font-medium text-[#f7f8f8]">
                Hash-Chained Audit Log ({auditLog.length})
              </h3>
            </div>
            <span className="text-xs text-[#8a8f98]">All approvals, blocks, &amp; reviews</span>
          </div>

          {auditLog.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter audit log">
              {filterPills.map((pill) => {
                const active = auditFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setAuditFilter(pill.id)}
                    aria-pressed={active}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? 'border-[#5e6ad2] bg-[#5e6ad2]/15 text-[#f7f8f8]'
                        : 'border-[#23252a] bg-[#010102] text-[#8a8f98] hover:border-[#34343a] hover:text-[#d0d6e0]'
                    }`}
                  >
                    <span>{pill.label}</span>
                    <span className="font-mono text-[10px] opacity-80">{pill.count}</span>
                  </button>
                );
              })}
            </div>
          )}

          {auditLog.length === 0 ? (
            <p className="rounded-[8px] border border-dashed border-[#23252a] bg-[#010102] p-4 text-xs text-[#8a8f98]">
              No audit events recorded yet.
            </p>
          ) : filteredAudit.length === 0 ? (
            <div className="flex items-center justify-between gap-2 rounded-[8px] border border-dashed border-[#23252a] bg-[#010102] p-4 text-xs text-[#8a8f98]">
              <span>No audit events in this category.</span>
              <button
                type="button"
                onClick={() => setAuditFilter('all')}
                className="text-[#828fff] hover:underline"
              >
                Show all
              </button>
            </div>
          ) : (
            <div className="max-h-[34rem] space-y-2 overflow-auto pr-0.5">
              {filteredAudit.map((a) => (
                <div key={a.seq} className="linear-inset p-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-[11px] text-[#62666d]">#{a.seq}</span>{' '}
                      <span className="font-medium text-[#f7f8f8]">{a.actor}</span>{' '}
                      <span className="text-[#62666d]">→</span>{' '}
                      <code className="text-[#828fff]">{a.op}</code>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium uppercase ${decisionBadgeClass(
                        a.decision,
                      )}`}
                    >
                      {a.decision}
                    </span>
                  </div>

                  <div className="mt-1.5 text-[11px] text-[#8a8f98]">
                    <span className="break-all text-[#d0d6e0]">{a.target}</span>
                    {a.reason ? <span> — {a.reason}</span> : null}
                  </div>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#23252a] pt-1.5 font-mono text-[10px] text-[#62666d]">
                    <span title={a.timestamp}>{formatTimestamp(a.timestamp)}</span>
                    <code className="truncate text-[#8a8f98]" title={`sha256:${a.hash}`}>
                      sha256:{a.hash}
                    </code>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
