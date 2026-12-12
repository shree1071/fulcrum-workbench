import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Play, Plus, Search, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { RunbookEntry } from '../types';
import { Markdown } from './Markdown';

interface Props {
  onTestWithAgent?: (prompt: string) => void;
}

const SERVICE_OPTIONS = [
  'paymentservice',
  'checkoutservice',
  'frontend',
  'cartservice',
  'shippingservice',
  'productcatalogservice',
  'recommendationservice',
  'currencyservice',
  'redis-cart',
  'global',
];

export function RunbooksPage({ onTestWithAgent }: Props) {
  const [runbooks, setRunbooks] = useState<RunbookEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [service, setService] = useState('paymentservice');
  const [faultPattern, setFaultPattern] = useState('');
  const [risk, setRisk] = useState<'Safe' | 'Guarded'>('Guarded');
  const [author, setAuthor] = useState('oncall-sre@team');
  const [content, setContent] = useState(
    '## Triage Steps\n1. Inspect logs & Chaos Mesh CRDs targeting the workload.\n2. Correlate deployment or payment-config.json diffs via `what_changed`.\n3. Propose reversible PR or Chaos recovery — require human approval before executing.',
  );

  const loadRunbooks = useCallback(async () => {
    try {
      const res = await api.listRunbooks();
      const list = res.runbooks ?? [];
      setRunbooks(list);
      setSelectedId((prev) => prev ?? list[0]?.id ?? null);
    } catch {
      /* backend initializing or unreachable */
    }
  }, []);

  useEffect(() => {
    void loadRunbooks();
  }, [loadRunbooks]);

  const filtered = runbooks.filter((r) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      r.title.toLowerCase().includes(q) ||
      r.service.toLowerCase().includes(q) ||
      r.fault_pattern.toLowerCase().includes(q) ||
      r.content.toLowerCase().includes(q)
    );
  });

  const active = filtered.find((r) => r.id === selectedId) ?? filtered[0] ?? null;

  const handleCreate = async () => {
    if (!title.trim() || !content.trim()) return;
    setBusy(true);
    setNote(null);
    try {
      const created = await api.addRunbook({
        title: title.trim(),
        service,
        fault_pattern: faultPattern.trim() || `${service} latency or error spike`,
        risk,
        author: author.trim() || 'oncall-sre@team',
        content: content.trim(),
      });
      await loadRunbooks();
      setSelectedId(created.id);
      setTitle('');
      setFaultPattern('');
      setShowAdd(false);
      setNote(`Saved "${created.title}". Gemini will now consult this SOP via search_runbooks during investigations.`);
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Failed to save runbook');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    setNote(null);
    try {
      await api.deleteRunbook(id);
      setSelectedId(null);
      await loadRunbooks();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
            09 · Team Playbooks (SOPs)
          </div>
          <h1 className="mt-1 text-[28px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#f7f8f8]">
            Team Runbooks
          </h1>
          <p className="mt-1 text-sm text-[#8a8f98]">
            Teams contribute their standard operating procedures in Markdown. Gemini calls{' '}
            <code className="text-[#828fff]">search_runbooks</code> during incident triage and proposes human-approved steps.
          </p>
        </div>

        <button
          onClick={() => setShowAdd(true)}
          className="linear-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
        >
          <Plus className="h-3.5 w-3.5" /> Add Team Runbook
        </button>
      </div>

      {note && (
        <div className="rounded-[10px] border border-[#27a644]/40 bg-[#27a644]/10 px-4 py-2.5 text-xs text-[#8de8a9]">
          {note}
        </div>
      )}

      {/* Split View */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left List */}
        <div className="space-y-3 lg:col-span-5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#62666d]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter runbooks by service, symptom, or title..."
              className="w-full rounded-[8px] border border-[#23252a] bg-[#0f1011] py-2 pl-9 pr-3 text-xs text-[#f7f8f8] placeholder:text-[#62666d] focus:border-[#5e6ad2] focus:outline-none"
            />
          </div>

          <div className="space-y-2.5">
            {filtered.map((rb) => {
              const selected = active?.id === rb.id;
              return (
                <button
                  key={rb.id}
                  type="button"
                  onClick={() => setSelectedId(rb.id)}
                  className={`block w-full rounded-[12px] border p-4 text-left transition ${
                    selected
                      ? 'border-[#5e6ad2] bg-[#141621]'
                      : 'border-[#23252a] bg-[#0e0f12] hover:border-[#343742]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded bg-[#1a1c24] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#828fff]">
                      {rb.service}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        rb.risk === 'Safe' ? 'bg-[#27a644]/15 text-[#7ce39c]' : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {rb.risk}
                    </span>
                  </div>
                  <div className="mt-2 text-sm font-semibold text-[#f7f8f8]">{rb.title}</div>
                  <div className="mt-1 text-xs text-[#8a8f98]">{rb.fault_pattern}</div>
                  <div className="mt-2.5 flex items-center justify-between text-[11px] text-[#62666d]">
                    <span>{rb.steps.length} numbered steps</span>
                    <span className="font-mono">{rb.author}</span>
                  </div>
                </button>
              );
            })}
            {filtered.length === 0 && (
              <div className="linear-panel p-8 text-center text-xs text-[#62666d]">
                No runbooks match that filter. Add a new team playbook above.
              </div>
            )}
          </div>
        </div>

        {/* Right Detail */}
        <div className="lg:col-span-7">
          {active ? (
            <div className="linear-panel p-6">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#23252a] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <BookOpen className="h-4 w-4 text-[#828fff]" />
                    <span className="font-mono text-xs text-[#828fff]">{active.service}</span>
                    <span className="rounded-full border border-[#23252a] bg-[#141519] px-2 py-0.5 text-[10px] text-[#d0d6e0]">
                      {active.risk} Execution
                    </span>
                  </div>
                  <h2 className="mt-1.5 text-lg font-semibold text-[#f7f8f8]">{active.title}</h2>
                  <p className="mt-0.5 text-xs text-[#8a8f98]">
                    Matches: <code className="text-[#d0d6e0]">{active.fault_pattern}</code> · Author:{' '}
                    <span className="font-mono">{active.author}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {onTestWithAgent && (
                    <button
                      onClick={() =>
                        onTestWithAgent(
                          `Investigate ${active.service} incident matching "${active.fault_pattern}". Consult team runbook "${active.title}" (${active.id}) via search_runbooks and propose human-gated steps.`,
                        )
                      }
                      className="linear-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
                    >
                      <Play className="h-3 w-3" /> Use in Gemini RCA
                    </button>
                  )}
                  <button
                    disabled={busy}
                    onClick={() => void handleDelete(active.id)}
                    className="linear-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-rose-300 hover:border-rose-500/40"
                    title="Delete runbook"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {active.steps.length > 0 && (
                <div className="mt-4 rounded-[10px] border border-[#202228] bg-[#0a0b0e] p-4">
                  <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8a8f98]">
                    <ShieldCheck className="h-3.5 w-3.5 text-[#27a644]" /> Parsed Guarded Steps ({active.steps.length})
                  </div>
                  <ol className="space-y-1.5 text-xs text-[#d0d6e0]">
                    {active.steps.map((st, idx) => (
                      <li key={idx} className="rounded bg-[#121318] px-3 py-2 font-mono text-[11px]">
                        {st}
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              <div className="mt-5">
                <Markdown text={active.content} />
              </div>
            </div>
          ) : (
            <div className="linear-panel p-10 text-center text-xs text-[#62666d]">
              Select a team runbook on the left or click Add Team Runbook.
            </div>
          )}
        </div>
      </div>

      {/* Add Runbook Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="linear-panel w-full max-w-2xl p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#828fff]" />
                <h3 className="text-base font-semibold text-[#f7f8f8]">Add Team Incident Runbook</h3>
              </div>
              <button onClick={() => setShowAdd(false)} className="text-[#8a8f98] hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-[#8a8f98]">Runbook Title</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. PaymentService Signing Profile Mismatch Rollback"
                  className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[#8a8f98]">Target Service</label>
                  <select
                    value={service}
                    onChange={(e) => setService(e.target.value)}
                    className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                  >
                    {SERVICE_OPTIONS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[#8a8f98]">Execution Policy</label>
                  <select
                    value={risk}
                    onChange={(e) => setRisk(e.target.value as 'Safe' | 'Guarded')}
                    className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                  >
                    <option value="Guarded">Guarded (Human Approval)</option>
                    <option value="Safe">Safe (Read-Only Triage)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[#8a8f98]">Owner / Team</label>
                  <input
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    placeholder="payments-oncall@team"
                    className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[#8a8f98]">Fault Pattern / Alert Signatures</label>
                <input
                  value={faultPattern}
                  onChange={(e) => setFaultPattern(e.target.value)}
                  placeholder="e.g. PodChaos / gRPC UNAVAILABLE / signingProfile=v9-missing"
                  className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-[#8a8f98]">Runbook Steps (Markdown)</label>
                <textarea
                  rows={6}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  className="w-full rounded-[8px] border border-[#23252a] bg-[#090a0c] p-3 font-mono text-xs text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setShowAdd(false)} className="linear-btn-secondary px-3.5 py-2 text-xs">
                Cancel
              </button>
              <button
                disabled={busy || !title.trim() || !content.trim()}
                onClick={() => void handleCreate()}
                className="linear-btn-primary px-4 py-2 text-xs disabled:opacity-50"
              >
                Save Runbook
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
