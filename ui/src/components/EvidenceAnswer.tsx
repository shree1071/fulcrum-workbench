import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Copy, Download, FileText, Maximize2, Minimize2, Pencil, X } from 'lucide-react';
import type { ToolEvent } from '../types';
import { Markdown } from './Markdown';
import { EvidenceView } from './EvidenceView';
import { FulcrumMascotIcon } from './FulcrumMascot';
import { MetricSnapshotCard, parseMetricSnapshot } from './MetricSnapshotCard';
import { StructuredTheory, parseWorkingTheory } from './StructuredTheory';
import './research.css';

type Artifact = {
  id: string;
  name: string;
  title: string;
  date?: string;
  body: string;
  steps: ToolEvent[];
  source?: ToolEvent;
};
const Open = createContext<(file: Artifact) => void>(() => {});

function heading(text: string, fallback: string) {
  return text.match(/^#\s+(.+)$/m)?.[1].trim() || fallback;
}

export function ResearchWorkspace({
  children,
  onDocument,
  onAsk,
  onEdit,
  empty,
}: {
  children: ReactNode;
  onDocument: (text: string) => void;
  onAsk: () => void;
  onEdit: (id: string, body: string) => void;
  empty: boolean;
}) {
  const [file, open] = useState<Artifact>();
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [feedback, setFeedback] = useState('');
  function show(next?: Artifact) {
    onDocument(next?.body ?? '');
    open(next);
    setMinimized(false);
    setEditing(false);
    setFeedback('');
    if (!next) setExpanded(false);
  }
  useEffect(() => {
    if (empty && file) show();
  }, [empty]);
  useEffect(() => {
    if (!file) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (editing) setEditing(false);
      else if (expanded) setExpanded(false);
      else show();
    }
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [!!file, editing, expanded]);
  function download() {
    if (!file) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([file.body], { type: 'text/markdown;charset=utf-8' }));
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  function ask() {
    setExpanded(false);
    if (window.matchMedia('(max-width: 900px)').matches) setMinimized(true);
    requestAnimationFrame(onAsk);
  }
  const date = file?.date ? new Date(file.date) : null;
  const title = file ? heading(file.body, file.title) : '';
  const body = file?.body.replace(/^# [^\n]+\n+(?:\d{4}-\d\d-\d\dT[^\n]+\n+)?/, '') ?? '';
  return (
    <Open.Provider value={show}>
      <div className={'research' + (expanded ? ' expanded' : '')}>
        <div className="lory-column flex flex-col">
          {file && minimized && (
            <div className="flex items-center gap-2 bg-[#1c2433] px-4 py-2 text-xs text-blue-300">
              <FileText size={16} />
              <button className="flex-1 truncate text-left underline" onClick={() => setMinimized(false)}>
                {title}
              </button>
              <button aria-label="Detach report" onClick={() => show()}><X size={16} /></button>
            </div>
          )}
          {children}
        </div>
        {file && !minimized && (
          <aside className={'artifact' + (file.source ? ' source-mode' : '')} aria-label="Research viewer">
            <header>
              <button
                className="doc-tab"
                title={file.name}
                onClick={() => show({ ...file, source: undefined })}
              >
                <FileText size={17} />
                <span>{title}</span>
              </button>
              <button
                className="expand-doc"
                aria-label={expanded ? 'Restore split view' : 'Expand document'}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </button>
              <button aria-label="Close viewer" onClick={() => show()}>
                <X size={18} />
              </button>
            </header>
            <div className="doc-toolbar">
              {file.source ? (
                <button onClick={() => show({ ...file, source: undefined })}>Report</button>
              ) : (
                <button onClick={() => setEditing(!editing)}>
                  {editing ? <FileText size={15} /> : <Pencil size={15} />}
                  {editing ? 'Preview' : 'Edit Markdown'}
                </button>
              )}
              {file.steps.length > 0 && (
                <select
                  aria-label="View evidence"
                  value={file.source?.evidence_id ?? ''}
                  onChange={(e) =>
                    show({ ...file, source: file.steps.find((s) => s.evidence_id === e.target.value) })
                  }
                >
                  <option value="">Sources ({file.steps.length})</option>
                  {file.steps.map((s) => (
                    <option key={s.evidence_id} value={s.evidence_id}>
                      {s.evidence_id} · {s.tool.replaceAll('_', ' ')}
                    </option>
                  ))}
                </select>
              )}
              <button
                className="doc-copy"
                title="Copy Markdown"
                aria-label="Copy Markdown"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(file.body);
                    setFeedback('Copied');
                  } catch {
                    setFeedback('Copy unavailable');
                  }
                }}
              >
                <Copy size={15} />
              </button>
              <button onClick={download} aria-label="Download">
                <Download size={15} />
                <span>Download</span>
              </button>
            </div>
            <article key={file.id + (file.source?.evidence_id ?? '') + editing}>
              {file.source ? (
                <EvidenceView step={file.source} />
              ) : editing ? (
                <textarea
                  aria-label="Report Markdown"
                  autoFocus
                  value={file.body}
                  onChange={(e) => {
                    const body = e.target.value;
                    open({ ...file, body });
                    onEdit(file.id, body);
                    onDocument(body);
                    setFeedback('');
                  }}
                />
              ) : (
                <div className="paper">
                  <h1>{title}</h1>
                  <div className="doc-byline">
                    Fulcrum SRE
                    {date && !isNaN(date.getTime())
                      ? ' · ' +
                        date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
                      : ''}
                  </div>
                  <Markdown
                    text={body}
                    sourceIds={file.steps.map((s) => s.evidence_id)}
                    onSource={(id) => show({ ...file, source: file.steps.find((s) => s.evidence_id === id) })}
                  />
                </div>
              )}
            </article>
            <footer>
              <span role="status">
                {feedback ||
                  (editing
                    ? 'Edits saved in this tab'
                    : file.source
                      ? 'Recorded evidence'
                      : 'Markdown document')}
              </span>
              <button aria-label="Ask Lory about this report" onClick={ask}>
                <FulcrumMascotIcon size={19} trackMouse />
                Ask Lory
              </button>
            </footer>
          </aside>
        )}
      </div>
    </Open.Provider>
  );
}

export function EvidenceAnswer({
  answer,
  date,
  steps,
  question,
  id,
  workload,
  report,
}: {
  date?: string;
  workload?: string;
  report?: string;
  answer: string;
  steps: ToolEvent[];
  question: string;
  id: string;
}) {
  const open = useContext(Open);
  const [hover, setHover] = useState<{ step: ToolEvent; x: number; y: number }>();
  const hideTimer = useRef<number | null>(null);
  const cancelHide = () => {
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  };
  const scheduleHide = () => {
    cancelHide();
    hideTimer.current = window.setTimeout(() => setHover(undefined), 180);
  };
  useEffect(() => () => cancelHide(), []);

  const metricSnapshots = steps
    .map((step) => ({ step, snapshot: parseMetricSnapshot(step.output) }))
    .filter((item): item is { step: ToolEvent; snapshot: NonNullable<ReturnType<typeof parseMetricSnapshot>> } => item.snapshot !== null);
  const workingTheory = parseWorkingTheory(answer);

  const fallback =
    '# ' +
    question +
    '\n\n' +
    answer +
    (steps.length
      ? '\n\n## Sources\n' +
        steps.map((s) => '- [' + s.evidence_id + '] ' + s.tool + ' · ' + s.timestamp).join('\n')
      : '');
  const file: Artifact = {
    id,
    date,
    title: heading(report ?? '', workload ? workload + ' investigation' : question),
    name: (workload || 'research').replace(/[^a-z0-9.-]/gi, '-') + '-report-' + id.slice(-6) + '.md',
    body: report ?? fallback,
    steps,
  };
  function preview(id: string, el: HTMLElement) {
    cancelHide();
    const step = steps.find((s) => s.evidence_id === id);
    if (!step) return;
    const r = el.getBoundingClientRect();
    const popW = Math.min(440, window.innerWidth - 16);
    const popH = 415;
    setHover({
      step,
      x: Math.max(8, Math.min(r.left, window.innerWidth - popW - 8)),
      y: r.top > popH ? Math.max(8, r.top - popH) : Math.max(8, Math.min(r.bottom + 8, window.innerHeight - popH - 8)),
    });
  }
  function inspect(id: string) {
    cancelHide();
    setHover(undefined);
    open({ ...file, source: steps.find((s) => s.evidence_id === id) });
  }
  return (
    <div
      onKeyDown={(e) => {
        if (e.key === 'Escape') setHover(undefined);
      }}
    >
      {report !== undefined && (
        <button className="doc-link" onClick={() => open(file)} title={file.name}>
          <span className="doc-icon">
            <FileText size={22} />
          </span>
          <span className="doc-caption">
            <strong>{file.title}</strong>
            <small>Fulcrum Docs · {file.name}</small>
          </span>
          <ArrowUpRight size={17} />
        </button>
      )}
      {workingTheory ? (
        <StructuredTheory
          data={workingTheory}
          snapshots={metricSnapshots}
          steps={steps}
          sourceIds={steps.map((s) => s.evidence_id)}
          onSource={inspect}
          onPreview={preview}
          onLeave={scheduleHide}
        />
      ) : (
        <>
          <Markdown
            text={answer}
            sourceIds={steps.map((s) => s.evidence_id)}
            onSource={inspect}
            onPreview={preview}
            onLeave={scheduleHide}
          />
          {metricSnapshots.length > 0 && (
            <div className="mt-4 space-y-3" aria-label="Evidence metric snapshots">
              {metricSnapshots.map(({ step, snapshot }) => (
                <MetricSnapshotCard
                  key={step.evidence_id}
                  snapshot={snapshot}
                  evidenceId={step.evidence_id}
                  onExpand={() => inspect(step.evidence_id)}
                />
              ))}
            </div>
          )}
        </>
      )}
      <div className="ev-links">
        {report === undefined && (
          <button className="ev-chip" onClick={() => open(file)}>
            <FileText size={13} />
            Open as document
          </button>
        )}
        {steps.length > 0 && (
          <details className="lory-sources">
            <summary>Sources ({steps.length})</summary>
            <div className="ev-links">
        {steps.map((s) => (
          <button
            className="ev-chip"
            key={s.evidence_id}
            onMouseEnter={(e) => preview(s.evidence_id, e.currentTarget)}
            onMouseLeave={scheduleHide}
            onFocus={(e) => preview(s.evidence_id, e.currentTarget)}
            onBlur={scheduleHide}
            onClick={() => inspect(s.evidence_id)}
          >
            {s.evidence_id} ·{' '}
            {s.tool === 'traverse_service_graph' || s.tool === 'atlas_snapshot'
              ? 'Service graph'
              : s.tool === 'prometheus_query_range'
                ? 'Metric snapshot'
                : s.tool}
          </button>
        ))}
            </div>
          </details>
        )}
      </div>
      {hover &&
        createPortal(
          <div
            className="ev-preview"
            aria-label="Evidence preview"
            style={{ left: hover.x, top: hover.y }}
            onMouseEnter={cancelHide}
            onMouseLeave={scheduleHide}
          >
            <EvidenceView
              key={hover.step.evidence_id}
              step={hover.step}
              compact
              onExpand={() => inspect(hover.step.evidence_id)}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
