import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, CircleAlert, CircleCheck, ExternalLink, GitBranch, GitPullRequest, Loader2, Send, Terminal, Trash2 } from 'lucide-react';
import type { ChatAgentResult, ToolEvent } from '../types';
import { FulcrumMark } from './FulcrumMark';
import { Markdown } from './Markdown';
import { TraceInspectorModal, toolEventsToTraceItems } from './TraceInspectorModal';

export type ChatTurn = {
  id: string;
  q: string;
  status: 'pending' | 'completed' | 'failed';
  result?: ChatAgentResult;
  error?: string;
};

const STARTERS = [
  'Why is checkoutservice crash-looping after the last rollout?',
  'Show me the error logs for paymentservice in the last 30 minutes',
  'What changed in the boutique namespace recently?',
  'Check pod status and recent Kubernetes events for redis-cart',
];

interface Props {
  turns: ChatTurn[];
  busy: boolean;
  model: string;
  geminiConfigured: boolean;
  onSend: (message: string) => Promise<unknown>;
  onClear: () => void;
}

export function ChatPage({ turns, busy, model, geminiConfigured, onSend, onClear }: Props) {
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const atBottomRef = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (atBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [turns]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [input]);

  const submit = async () => {
    const clean = input.trim();
    if (!clean || busy) return;
    setInput('');
    await onSend(clean);
  };

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-[#23252a] pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-[#23252a] bg-[#0f1011]">
            <FulcrumMark size={22} title="Fulcrum" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-[-0.01em] text-[#f7f8f8]">Lory</div>
            <div className="text-[11px] text-[#62666d]">
              {geminiConfigured ? `Live · ${model}` : 'Offline replay · set GEMINI_API_KEY for live answers'}
            </div>
          </div>
        </div>
        {turns.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#23252a] bg-[#0f1011] px-2.5 py-1.5 text-[11px] text-[#8a8f98] transition hover:border-[#34343a] hover:text-[#f7f8f8]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear chat
          </button>
        )}
      </div>

      {/* Messages */}
      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto py-6">
        {turns.length === 0 ? (
          <EmptyState onPick={(q) => setInput(q)} />
        ) : (
          <div className="mx-auto max-w-3xl space-y-6">
            {turns.map((turn) => (
              <Turn key={turn.id} turn={turn} />
            ))}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-[#23252a] pt-3">
        <div className="mx-auto max-w-3xl">
          <div className="rounded-[14px] border border-[#23252a] bg-[#0f1011] p-3 transition focus-within:border-[#5e6ad2]">
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void submit();
                }
              }}
              placeholder="Ask Lory about your infrastructure…"
              className="max-h-[220px] w-full resize-none bg-transparent px-1 py-1 text-sm leading-relaxed text-[#f7f8f8] placeholder:text-[#62666d] focus:outline-none"
            />
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[10px] text-[#62666d]">Enter to send · Shift+Enter for a new line</span>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={busy || !input.trim()}
                className="linear-btn-primary inline-flex h-8 w-8 items-center justify-center disabled:opacity-40"
                title="Send"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function EmptyState({ onPick }: { onPick: (q: string) => void }) {
  return (
    <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-[12px] border border-[#23252a] bg-[#0f1011]">
        <FulcrumMark size={34} title="Fulcrum" />
      </div>
      <h1 className="mt-4 text-[26px] font-semibold tracking-[-0.02em] text-[#f7f8f8]">Ask Lory anything</h1>
      <p className="mt-2 max-w-md text-sm text-[#8a8f98]">
        Lory investigates your infrastructure by calling tools — logs, metrics, pod status, Kubernetes events, GitOps
        diffs, and your knowledge base.
      </p>
      <div className="mt-6 grid w-full gap-2 sm:grid-cols-2">
        {STARTERS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => onPick(q)}
            className="flex items-start gap-2 rounded-[10px] border border-[#23252a] bg-[#0f1011] px-3.5 py-3 text-left text-xs text-[#8a8f98] transition hover:border-[#34343a] hover:text-[#f7f8f8]"
          >
            <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5e6ad2]" />
            <span>{q}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Turn({ turn }: { turn: ChatTurn }) {
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-[14px] rounded-br-[4px] border border-[#5e6ad2]/35 bg-[#5e6ad2]/15 px-4 py-2.5 text-[13px] leading-relaxed text-[#e8eaf2]">
          {turn.q}
        </div>
      </div>
      <AssistantTurn turn={turn} />
    </div>
  );
}

function AssistantTurn({ turn }: { turn: ChatTurn }) {
  const [openStep, setOpenStep] = useState<number | null>(null);
  const [showTrace, setShowTrace] = useState(false);
  const pending = turn.status === 'pending';
  const failed = turn.status === 'failed';
  const result = turn.result;
  const steps = result?.steps ?? [];

  return (
    <div className="flex justify-start gap-3">
      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-[#23252a] bg-[#0f1011]">
        <FulcrumMark size={20} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="font-medium text-[#f7f8f8]">Lory</span>
          {pending ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#5e6ad2]/15 px-2 py-0.5 text-[#828fff]">
              <Loader2 className="h-3 w-3 animate-spin" /> working
            </span>
          ) : failed ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#e5484d]/15 px-2 py-0.5 text-[#e5484d]">
              <CircleAlert className="h-3 w-3" /> failed
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#27a644]/15 px-2 py-0.5 text-[#27a644]">
              <CircleCheck className="h-3 w-3" /> answered
            </span>
          )}
          {result?.model && <span className="font-mono text-[#62666d]">{result.model}</span>}
          {!pending && steps.length > 0 && (
            <button
              type="button"
              onClick={() => setShowTrace(true)}
              className="ml-auto inline-flex items-center gap-1 rounded-[6px] border border-[#23252a] bg-[#0f1011] px-2 py-0.5 text-[10px] font-medium text-[#d0d6e0] hover:border-[#5e6ad2]"
            >
              <GitBranch className="h-3 w-3 text-[#828fff]" /> View trace
            </button>
          )}
          {result?.duration_ms != null && (
            <span className={`${!pending && steps.length > 0 ? '' : 'ml-auto'} text-[#62666d]`}>
              {(result.duration_ms / 1000).toFixed(1)}s
            </span>
          )}
        </div>

        <div className="mt-2 rounded-[12px] rounded-tl-[4px] border border-[#23252a] bg-[#0f1011] p-4">
          {pending && (
            <div className="flex items-center gap-2 text-xs text-[#8a8f98]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#5e6ad2]" />
              Calling tools and reading logs…
            </div>
          )}

          {failed && (
            <div className="space-y-2">
              <p className="text-[13px] leading-relaxed text-[#e5484d]">
                {turn.error || result?.error || 'The agent could not complete this turn.'}
              </p>
              <p className="text-[11px] text-[#8a8f98]">
                Check that the workbench has a valid GEMINI_API_KEY in its .env and restart it.
              </p>
            </div>
          )}

          {!pending && !failed && result && <Markdown text={result.answer} />}

          {!pending && !failed && result && (() => {
            const m = result.answer.match(/https:\/\/github\.com\/[^\s)\]]+\/pull\/\d+/);
            if (!m) return null;
            return (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-[8px] border border-[#27a644]/40 bg-[#0d1912] px-3 py-2">
                <GitPullRequest className="h-3.5 w-3.5 text-[#7ce39c]" />
                <span className="text-xs text-[#d0d6e0]">GitHub Fix PR Ready:</span>
                <a
                  href={m[0]}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs text-[#8be9a8] underline"
                >
                  {m[0]} <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            );
          })()}

          {steps.length > 0 && (
            <div className="mt-4 border-t border-[#23252a] pt-3">
              <div className="flex items-center gap-2 text-[11px] text-[#8a8f98]">
                <Terminal className="h-3.5 w-3.5 text-[#5e6ad2]" />
                <span>Tool calls</span>
                <span className="font-mono text-[#d0d6e0]">{steps.length}</span>
              </div>
              <ol className="mt-2 space-y-1">
                {steps.map((st: ToolEvent) => (
                  <ToolStep
                    key={st.step}
                    step={st}
                    open={openStep === st.step}
                    onToggle={() => setOpenStep(openStep === st.step ? null : st.step)}
                  />
                ))}
              </ol>
            </div>
          )}

          {!pending && !failed && result && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
              <span className="rounded-full border border-[#5e6ad2]/40 bg-[#5e6ad2]/15 px-2 py-0.5 text-[#828fff]">
                {steps.length} tool call{steps.length === 1 ? '' : 's'}
              </span>
              {result.mode && <span className="text-[#62666d]">{result.mode} mode</span>}
            </div>
          )}
        </div>
      </div>

      <TraceInspectorModal
        open={showTrace}
        title={turn.q}
        model={result?.model}
        statusLabel={turn.status}
        items={toolEventsToTraceItems(steps, result?.model || 'gemini-4-hydrogen', {
          totalMs: result?.duration_ms,
        })}
        onClose={() => setShowTrace(false)}
      />
    </div>
  );
}

function ToolStep({ step, open, onToggle }: { step: ToolEvent; open: boolean; onToggle: () => void }) {
  const isWrite = /apply|revert|exec|restart|delete|chaos|inject/i.test(step.tool);
  return (
    <li className="overflow-hidden rounded-[8px] border border-[#23252a] bg-[#040407]">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] transition hover:bg-[#141516]"
      >
        <span className="font-mono text-[#62666d]">#{step.step}</span>
        <span className="font-medium text-[#f7f8f8]">Executing {step.tool}</span>
        <span
          className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
            isWrite ? 'bg-amber-500/15 text-amber-300' : 'bg-emerald-500/15 text-emerald-300'
          }`}
        >
          {isWrite ? 'Medium risk' : 'Safe'}
        </span>
        {step.error ? (
          <span className="rounded-full bg-[#e5484d]/15 px-1.5 py-0.5 text-[10px] text-[#e5484d]">error</span>
        ) : (
          <span className="rounded-full bg-[#27a644]/15 px-1.5 py-0.5 text-[10px] text-[#27a644]">ok</span>
        )}
        <span className="ml-auto font-mono text-[#62666d]">{step.duration_ms}ms</span>
        <ChevronDown className={`h-3 w-3 text-[#62666d] transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-2 border-t border-[#23252a] px-2.5 py-2">
          <div>
            <div className="text-[10px] uppercase tracking-[0.04em] text-[#62666d]">args</div>
            <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] text-[#8a8f98]">
              {step.args || '—'}
            </pre>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-[0.04em] text-[#62666d]">
              output{step.truncated ? ' (truncated)' : ''}
            </div>
            <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] text-[#a0a6b0]">
              {step.output || '—'}
            </pre>
          </div>
          {step.error && <div className="text-[10px] text-[#e5484d]">{step.error}</div>}
        </div>
      )}
    </li>
  );
}