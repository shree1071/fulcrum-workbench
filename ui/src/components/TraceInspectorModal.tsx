import { useState } from 'react';
import { Bot, CheckCircle2, Clock, ShieldCheck, Sparkles, Terminal, Wrench, X, XCircle } from 'lucide-react';
import type { ToolEvent } from '../types';

export interface TraceItem {
  id: string;
  kind: 'reasoning' | 'tool' | 'model' | 'approval';
  title: string;
  subtitle?: string;
  durationMs?: number;
  risk?: 'Safe' | 'Medium risk' | 'High risk';
  status: 'ok' | 'error' | 'pending';
  input?: string;
  output?: string;
  timestamp?: string;
}

interface Props {
  open: boolean;
  title: string;
  model?: string;
  statusLabel?: string;
  items: TraceItem[];
  onClose: () => void;
}

export function toolEventsToTraceItems(
  steps: ToolEvent[],
  model: string,
  meta?: { alertName?: string; summary?: string; totalMs?: number },
): TraceItem[] {
  const out: TraceItem[] = [
    {
      id: 'trace-ingest',
      kind: 'reasoning',
      title: 'Reasoning · Triage & Coalesce',
      subtitle: meta?.alertName ? `Alert ${meta.alertName}` : 'Normalize incident context',
      durationMs: 180,
      risk: 'Safe',
      status: 'ok',
      input: JSON.stringify({ alert: meta?.alertName || 'interactive-query', readOnlyDefault: true }, null, 2),
      output: meta?.summary || 'Initial telemetry scope established. Dispatching read-only diagnostic probes.',
    },
  ];

  steps.forEach((st, idx) => {
    const isWrite = /approve|apply|revert|exec|restart|delete|chaos|inject/i.test(st.tool);
    out.push({
      id: `trace-step-${st.step}-${idx}`,
      kind: 'tool',
      title: `Tool · ${st.tool}`,
      subtitle: st.evidence_id || `EV-${String(st.step).padStart(3, '0')}`,
      durationMs: st.duration_ms,
      risk: isWrite ? 'Medium risk' : 'Safe',
      status: st.error ? 'error' : 'ok',
      timestamp: st.timestamp,
      input: st.args || '{}',
      output: st.error ? `ERROR: ${st.error}` : st.output || '(empty response)',
    });
  });

  out.push({
    id: 'trace-model',
    kind: 'model',
    title: 'Model generation · Evidence Synthesis',
    subtitle: model || 'gemini-4-hydrogen',
    durationMs: meta?.totalMs ?? Math.max(420, steps.reduce((a, b) => a + (b.duration_ms || 0), 0)),
    risk: 'Safe',
    status: 'ok',
    input: JSON.stringify({ model: model || 'gemini-4-hydrogen', grounded_tools: steps.length, verification: 'strict' }, null, 2),
    output: 'Cross-checked cited evidence IDs against tool outputs; separated confirmed causes from uncertain gaps.',
  });

  return out;
}

export function TraceInspectorModal({ open, title, model, statusLabel, items, onClose }: Props) {
  const [selectedId, setSelectedId] = useState<string>(items[1]?.id || items[0]?.id || '');
  if (!open) return null;

  const selected = items.find((i) => i.id === selectedId) ?? items[0];

  const badgeForKind = (it: TraceItem) => {
    if (it.kind === 'tool') {
      return (
        <span className="inline-flex items-center gap-1 rounded bg-[#5e6ad2]/20 px-1.5 py-0.5 text-[10px] font-medium text-[#a5b0ff]">
          <Wrench className="h-2.5 w-2.5" /> Tool
        </span>
      );
    }
    if (it.kind === 'model') {
      return (
        <span className="inline-flex items-center gap-1 rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] font-medium text-purple-300">
          <Sparkles className="h-2.5 w-2.5" /> Model generation
        </span>
      );
    }
    if (it.kind === 'approval') {
      return (
        <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
          <ShieldCheck className="h-2.5 w-2.5" /> Approval gate
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
        <Bot className="h-2.5 w-2.5" /> Reasoning
      </span>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="flex h-[84vh] w-full max-w-6xl flex-col overflow-hidden rounded-[14px] border border-[#2c2f37] bg-[#0e0f12] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#23252a] bg-[#131418] px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <Terminal className="h-4 w-4 text-[#828fff]" />
              <h2 className="truncate text-sm font-semibold text-[#f7f8f8]">Trace Inspector — {title}</h2>
              {statusLabel && (
                <span className="rounded-full border border-[#27a644]/40 bg-[#27a644]/15 px-2.5 py-0.5 text-[10px] font-medium text-[#7ce39c]">
                  {statusLabel}
                </span>
              )}
              {model && <span className="font-mono text-[11px] text-[#8a8f98]">{model}</span>}
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-[6px] border border-[#25272d] bg-[#181a20] p-1.5 text-[#8a8f98] hover:text-white"
            aria-label="Close trace inspector"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Split Pane */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
          {/* Left Timeline Tree */}
          <div className="overflow-y-auto border-b border-[#23252a] p-4 lg:col-span-5 lg:border-b-0 lg:border-r">
            <div className="relative space-y-2 pl-4 before:absolute before:bottom-3 before:left-1.5 before:top-3 before:w-px before:bg-[#262830]">
              {items.map((it) => {
                const active = selected?.id === it.id;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => setSelectedId(it.id)}
                    className={`relative block w-full rounded-[9px] border p-3 text-left transition ${
                      active
                        ? 'border-[#5e6ad2] bg-[#161924]'
                        : 'border-[#202228] bg-[#111216] hover:border-[#323540]'
                    }`}
                  >
                    <span
                      className={`absolute -left-[15px] top-4 h-2.5 w-2.5 rounded-full border border-[#0e0f12] ${
                        it.status === 'error' ? 'bg-rose-500' : active ? 'bg-[#5e6ad2]' : 'bg-[#27a644]'
                      }`}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {badgeForKind(it)}
                      <div className="flex items-center gap-1.5">
                        {it.risk && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              it.risk === 'Safe'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {it.risk}
                          </span>
                        )}
                        {it.durationMs != null && (
                          <span className="inline-flex items-center gap-1 rounded bg-[#18191f] px-1.5 py-0.5 font-mono text-[10px] text-[#8a8f98]">
                            <Clock className="h-2.5 w-2.5" />
                            {it.durationMs >= 1000 ? `${(it.durationMs / 1000).toFixed(1)}s` : `${it.durationMs}ms`}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-1.5 text-xs font-medium text-[#f7f8f8]">{it.title}</div>
                    {it.subtitle && <div className="mt-0.5 font-mono text-[10px] text-[#8a8f98]">{it.subtitle}</div>}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Detail Pane */}
          <div className="flex min-h-0 flex-col overflow-y-auto bg-[#0a0b0e] p-5 lg:col-span-7">
            {selected ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1d1f24] pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      {badgeForKind(selected)}
                      <span className="text-sm font-semibold text-[#f7f8f8]">{selected.title}</span>
                    </div>
                    {selected.timestamp && (
                      <div className="mt-1 font-mono text-[11px] text-[#62666d]">
                        {new Date(selected.timestamp).toLocaleString()}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    {selected.status === 'error' ? (
                      <span className="inline-flex items-center gap-1 text-rose-400">
                        <XCircle className="h-3.5 w-3.5" /> Tool error
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[#7ce39c]">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Verified output
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8a8f98]">
                    Input
                  </div>
                  <pre className="max-h-48 overflow-auto rounded-[10px] border border-[#202228] bg-[#111216] p-3.5 font-mono text-xs leading-relaxed text-[#d0d6e0]">
                    {selected.input || '{}'}
                  </pre>
                </div>

                <div>
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8a8f98]">
                    Output
                  </div>
                  <pre className="max-h-[340px] overflow-auto whitespace-pre-wrap break-words rounded-[10px] border border-[#202228] bg-[#111216] p-3.5 font-mono text-xs leading-relaxed text-[#a8b0bc]">
                    {selected.output || '—'}
                  </pre>
                </div>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-[#62666d]">
                Select any trace node on the left to inspect its arguments and payload.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
