import { useState } from 'react';
import { ChevronDown, ChevronRight, ShieldCheck } from 'lucide-react';
import type { MetricSnapshot, ToolEvent } from '../types';
import { MetricSnapshotCard } from './MetricSnapshotCard';

export interface WorkingTheoryData {
  confidence: string;
  headline: string;
  explanation: string;
  evidence: string[];
  impact: string;
  nextSteps: string[];
}

export function parseWorkingTheory(answer: string): WorkingTheoryData | null {
  if (!answer || !/^#{2,3}\s*(?:\d+[.)]?\s*)?Working Theory/im.test(answer)) return null;
  const sections: Record<string, string> = {};
  const parts = answer.split(/^#{2,3}\s+/m);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    if (nl < 0) continue;
    const title = part
      .slice(0, nl)
      .replace(/^\d+[.)]?\s*/, '')
      .trim()
      .toLowerCase();
    sections[title] = part.slice(nl + 1).trim();
  }

  const wtRaw = sections['working theory'];
  if (!wtRaw) return null;

  let confidence = 'Medium';
  const confMatch = wtRaw.match(/\*\*Confidence:\*\*\s*([A-Za-z]+)/i);
  if (confMatch) confidence = confMatch[1];

  const lines = wtRaw
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^\*\*Confidence:\*\*/i.test(l));

  let headline = '';
  const bodyLines: string[] = [];
  for (const line of lines) {
    const boldLine = line.match(/^\*\*(.+)\*\*$/);
    if (!headline && boldLine) {
      headline = boldLine[1].trim();
    } else if (!headline) {
      headline = line.replace(/\*\*/g, '');
    } else {
      bodyLines.push(line);
    }
  }

  const evidence = (sections['supporting evidence'] ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[-*]\s+/.test(l))
    .map((l) => l.replace(/^[-*]\s+/, '').trim());

  const impactRaw = sections['impact assessment'] ?? '';
  const impact = impactRaw.replace(/^\*\*Problem:\*\*\s*/i, '').trim();

  const nextSteps = (sections['suggested next steps'] ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^\d+[.)]\s+|^[-*]\s+/.test(l))
    .map((l) => l.replace(/^\d+[.)]\s+|^[-*]\s+/, '').trim());

  return {
    confidence,
    headline,
    explanation: bodyLines.join(' '),
    evidence,
    impact,
    nextSteps,
  };
}

function renderInlineWithCitations(
  text: string,
  sourceIds: string[],
  onSource: (id: string) => void,
  onPreview: (id: string, el: HTMLElement) => void,
  onLeave: () => void,
) {
  const tokens = text.split(/(\[EV-\d+(?:\s*,\s*EV-\d+)*\]|`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((tok, idx) => {
    const evList = tok.match(/^\[(EV-\d+(?:\s*,\s*EV-\d+)*)\]$/);
    if (evList) {
      const ids = evList[1].split(',').map((s) => s.trim()).filter((id) => sourceIds.includes(id));
      if (ids.length > 0) {
        return (
          <span key={idx} className="inline-flex flex-wrap items-center gap-1 align-middle">
            {ids.map((id) => (
              <button
                key={id}
                type="button"
                className="ml-1 inline-flex items-center rounded-[5px] border border-[#5e6ad2]/40 bg-[#5e6ad2]/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#9cb0ff] transition hover:border-[#828fff] hover:bg-[#5e6ad2]/25 hover:text-white"
                onMouseEnter={(e) => onPreview(id, e.currentTarget)}
                onMouseLeave={onLeave}
                onFocus={(e) => onPreview(id, e.currentTarget)}
                onBlur={onLeave}
                onClick={() => onSource(id)}
              >
                {id}
              </button>
            ))}
          </span>
        );
      }
    }
    if (tok.startsWith('`') && tok.endsWith('`')) {
      return (
        <code key={idx} className="rounded bg-[#1b1e26] px-1 py-0.5 font-mono text-[11px] text-[#dbe2f0]">
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith('**') && tok.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-[#f7f8f8]">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    return <span key={idx}>{tok}</span>;
  });
}

function extractEvidenceLogs(steps: ToolEvent[]): { evId: string; level: 'ERROR' | 'WARN' | 'INFO'; source: string; line: string }[] {
  const rows: { evId: string; level: 'ERROR' | 'WARN' | 'INFO'; source: string; line: string }[] = [];
  for (const st of steps) {
    if (!st.output || st.output.includes('"metric_snapshot"')) continue;
    if (!/log|k8s_cluster_status|kube_events|prometheus_alerts/i.test(st.tool)) continue;
    for (const raw of st.output.split('\n')) {
      const line = raw.trim();
      if (!line || line.length < 12) continue;
      if (!/(error|fail|timeout|refused|unavailable|backoff|unready|restart|firing|warning|rpc error|status=5\d\d)/i.test(line)) {
        continue;
      }
      const level: 'ERROR' | 'WARN' | 'INFO' = /(error|fail|refused|unavailable|firing|rpc error|status=5\d\d)/i.test(line)
        ? 'ERROR'
        : /(warn|timeout|backoff|unready|restart)/i.test(line)
          ? 'WARN'
          : 'INFO';
      rows.push({ evId: st.evidence_id, level, source: st.tool, line: line.slice(0, 180) });
      if (rows.length >= 8) return rows;
    }
  }
  return rows;
}

export function StructuredTheory({
  data,
  snapshots,
  steps = [],
  sourceIds,
  onSource,
  onPreview,
  onLeave,
}: {
  data: WorkingTheoryData;
  snapshots: { step: ToolEvent; snapshot: MetricSnapshot }[];
  steps?: ToolEvent[];
  sourceIds: string[];
  onSource: (id: string) => void;
  onPreview: (id: string, el: HTMLElement) => void;
  onLeave: () => void;
}) {
  const [stepsOpen, setStepsOpen] = useState(false);
  const logLines = extractEvidenceLogs(steps);
  const confLower = data.confidence.toLowerCase();
  const confClass =
    confLower === 'high'
      ? 'border-[#27a644]/35 bg-[#27a644]/15 text-[#6ee79a]'
      : confLower === 'low'
        ? 'border-[#3a3f4a] bg-[#1b1e24] text-[#9aa3b2]'
        : 'border-amber-500/35 bg-amber-500/15 text-amber-300';

  return (
    <div className="space-y-4">
      {/* 1. Working Theory card (ResolveAI-inspired) */}
      <section className="overflow-hidden rounded-[14px] border border-[#272a33] bg-[#121419]">
        <div className="border-b border-[#1f222a] px-4 py-2.5 text-[13px] font-semibold text-[#f7f8f8]">
          1 &nbsp;Working Theory
        </div>
        <div className="space-y-3 p-4">
          <div className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${confClass}`}>
            <ShieldCheck className="h-3.5 w-3.5" />
            {data.confidence} Confidence
          </div>

          <div className="space-y-1.5">
            <h3 className="text-[15px] font-semibold leading-snug text-[#f7f8f8]">
              {data.headline}
            </h3>
            {data.explanation && (
              <p className="text-[13px] leading-relaxed text-[#b5bece]">
                {renderInlineWithCitations(data.explanation, sourceIds, onSource, onPreview, onLeave)}
              </p>
            )}
          </div>

          {data.evidence.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#8a93a6]">
                Supporting Evidence
              </div>
              <ul className="space-y-1.5 pl-4 text-[13px] leading-relaxed text-[#d0d6e2] list-disc marker:text-[#5e6ad2]">
                {data.evidence.map((ev, i) => (
                  <li key={i}>
                    {renderInlineWithCitations(ev, sourceIds, onSource, onPreview, onLeave)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {data.nextSteps.length > 0 && (
            <div className="border-t border-[#1f222a] pt-2.5">
              <button
                type="button"
                onClick={() => setStepsOpen((o) => !o)}
                className="flex w-full items-center justify-between text-left text-[12px] font-medium text-[#d0d6e2] hover:text-white"
              >
                <span>Suggested Next Steps ({data.nextSteps.length})</span>
                {stepsOpen ? <ChevronDown className="h-4 w-4 text-[#7b818c]" /> : <ChevronRight className="h-4 w-4 text-[#7b818c]" />}
              </button>
              {stepsOpen && (
                <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[12px] leading-relaxed text-[#b5bece]">
                  {data.nextSteps.map((s, i) => (
                    <li key={i}>
                      {renderInlineWithCitations(s, sourceIds, onSource, onPreview, onLeave)}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 2. Impact Assessment + embedded live metric snapshots */}
      {(data.impact || snapshots.length > 0 || logLines.length > 0) && (
        <section className="overflow-hidden rounded-[14px] border border-[#272a33] bg-[#121419]">
          <div className="border-b border-[#1f222a] px-4 py-2.5 text-[13px] font-semibold text-[#f7f8f8]">
            Impact Assessment
          </div>
          <div className="space-y-3 p-4">
            {data.impact && (
              <p className="text-[13px] leading-relaxed text-[#c6cedd]">
                <strong
                  className={`font-semibold ${
                    /^none\b/i.test(data.impact) ? 'text-[#6ee79a]' : 'text-amber-300'
                  }`}
                >
                  {/^none\b/i.test(data.impact) ? 'Status:' : 'Problem:'}
                </strong>{' '}
                {renderInlineWithCitations(data.impact, sourceIds, onSource, onPreview, onLeave)}
              </p>
            )}
            {snapshots.length > 0 && (
              <div className={snapshots.length > 1 ? 'grid gap-3 md:grid-cols-2' : 'space-y-3'}>
                {snapshots.map(({ step, snapshot }) => (
                  <MetricSnapshotCard
                    key={step.evidence_id}
                    snapshot={snapshot}
                    evidenceId={step.evidence_id}
                    compact={snapshots.length > 1}
                    onExpand={() => onSource(step.evidence_id)}
                  />
                ))}
              </div>
            )}
            {logLines.length > 0 && (
              <div className="overflow-hidden rounded-[10px] border border-[#23262f] bg-[#090b10]">
                <div className="flex items-center justify-between border-b border-[#1c1f27] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#8a93a6]">
                  <span>Live Evidence Logs</span>
                  <span className="font-mono text-[#62666d]">{logLines.length} lines</span>
                </div>
                <div className="max-h-[180px] divide-y divide-[#151821] overflow-y-auto font-mono text-[10px] leading-relaxed">
                  {logLines.map((row, idx) => (
                    <button
                      key={`${row.evId}-${idx}`}
                      type="button"
                      onClick={() => onSource(row.evId)}
                      className="flex w-full items-start gap-2 px-3 py-1.5 text-left transition hover:bg-[#12151e]"
                    >
                      <span
                        className={`mt-0.5 shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold ${
                          row.level === 'ERROR'
                            ? 'bg-rose-500/15 text-rose-300'
                            : row.level === 'WARN'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-[#5e6ad2]/15 text-[#9cb0ff]'
                        }`}
                      >
                        {row.level}
                      </span>
                      <span className="min-w-0 flex-1 break-words text-[#cfd6e4]">{row.line}</span>
                      <span className="shrink-0 text-[#6e7b94]">{row.evId}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
