import { BookOpen, ChevronRight, Check, Copy } from 'lucide-react';
import { useRef, useState } from 'react';
import { catalog, queryText } from '../querySkills';
import type { ChatAgentResult } from '../types';

export function SkillPicker({ pick }: { pick: (message: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  function choose(message: string) {
    dialog.current?.close();
    pick(message);
  }
  return (
    <>
      <button
        type="button"
        className="flex items-center gap-1 rounded-lg px-2 py-2 text-indigo-200 hover:bg-white/10"
        onClick={() => dialog.current?.showModal()}
        aria-label="Query skills"
      >
        <BookOpen size={15} />
        <span className="hidden sm:inline">Skills</span>
      </button>
      <dialog
        ref={dialog}
        aria-label="Query skills"
        className="m-auto w-[min(92vw,480px)] rounded-2xl border border-white/10 bg-[#19191b] p-5 text-zinc-100 backdrop:bg-black/60"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Query skills</h2>
          <button aria-label="Close skills" onClick={() => dialog.current?.close()} className="px-2 text-xl">
            ×
          </button>
        </div>
        <p className="my-3 text-sm text-zinc-400">
          Lory selects guidance from your question. Read a guide locally or try a question in chat.
        </p>
        {catalog.map((s) => (
          <div key={s.id} className="flex items-center gap-3 border-t border-white/10 py-4">
            <button
              className="flex-1 text-left hover:text-indigo-200"
              onClick={() => choose('/skill ' + s.id)}
            >
              <b className="text-sm">{s.name}</b>
              <span className="mt-1 block text-zinc-400">{s.title}</span>
            </button>
            <button
              className="rounded-lg bg-indigo-400/15 px-3 py-2 text-indigo-200"
              onClick={() => choose(s.prompt)}
            >
              Try prompt
            </button>
          </div>
        ))}
      </dialog>
    </>
  );
}

function Query({ value }: { value: string }) {
  const [state, set] = useState('');
  return (
    <div className="my-2 flex items-start gap-2 rounded-lg bg-black/35 p-3">
      <code className="min-w-0 flex-1 whitespace-pre-wrap break-all text-emerald-200">{value}</code>
      <button
        aria-label="Copy query"
        title="Copy query"
        className="text-zinc-300"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            set('Copied');
          } catch {
            set('Select text to copy');
          }
        }}
      >
        {state === 'Copied' ? <Check size={14} /> : state || <Copy size={14} />}
      </button>
    </div>
  );
}

export function QuerySkills({ result }: { result: ChatAgentResult }) {
  const skills = catalog.filter((s) => result.skills?.includes(s.id));
  if (!skills.length) return null;
  const reference = result.mode === 'reference';
  return (
    <div className="mb-3 space-y-1 text-xs leading-5 text-zinc-300">
      {skills.map((skill) => {
        const calls = result.steps.filter((t) => skill.tools.includes(t.tool));
        return (
          <details
            key={skill.id}
            open={reference || undefined}
            className="group rounded-xl border border-white/10 bg-white/[.025]"
          >
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2 hover:text-white">
              <BookOpen size={14} className="text-indigo-300" />
              <span>
                {reference ? 'Read skill' : 'Loaded skill'} · <b>{skill.name}</b>
              </span>
              <span className="ml-auto text-zinc-400">
                {calls.length
                  ? calls.length + ' evidence ' + (calls.length === 1 ? 'entry' : 'entries')
                  : reference
                    ? 'Local guide'
                    : result.mode === 'sandbox'
                      ? 'Sample context'
                      : 'Guidance only'}
              </span>
              <ChevronRight size={14} className="group-open:rotate-90" />
            </summary>
            <div className="border-t border-white/10 px-4 py-3">
              <strong className="text-sm text-zinc-100">{skill.title}</strong>
              <ol className="my-2 list-decimal space-y-1 pl-4 marker:text-indigo-300">
                {skill.rules.map((rule) => (
                  <li key={rule}>{rule}</li>
                ))}
              </ol>
              {calls.map((step) => (
                <div key={step.step} className="mb-2 text-indigo-200">
                  {step.evidence_id} · {step.tool} · {step.error ? 'Failed' : 'Recorded'}
                  {queryText(step) && <Query value={queryText(step)} />}
                </div>
              ))}
              {!calls.some(queryText) && (
                <>
                  <span className="text-zinc-400">
                    Example only · verify labels and data source before use
                  </span>
                  <Query value={skill.example} />
                </>
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
}
