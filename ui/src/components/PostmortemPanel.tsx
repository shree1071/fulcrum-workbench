import { demoCheck, isCartDemo } from '../storefrontDemo'
import { useState } from 'react';
import {
  AlertTriangle,
  BookCheck,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  GitCommit,
  GitPullRequest,
  Quote,
  ShieldX,
  XCircle,
  Zap,
} from 'lucide-react';
import type { IncidentRecord, MetricSnapshot } from '../types';
import type * as React from 'react';
import { exportReportPdf } from '../pdfExport';
import { MetricSnapshotCard, parseMetricSnapshot } from './MetricSnapshotCard';

interface ParsedSnapshotEntry {
  step: number;
  evidenceId: string;
  snapshot: MetricSnapshot;
}

function extractMetricSnapshots(steps: IncidentRecord['steps']): ParsedSnapshotEntry[] {
  const result: ParsedSnapshotEntry[] = [];
  for (const st of steps) {
    const snapshot = parseMetricSnapshot(st.output);
    if (snapshot) {
      result.push({ step: st.step, evidenceId: st.evidence_id, snapshot });
    }
  }
  return result;
}

/**
 * PostmortemPanel — deterministic, client-side postmortem generation modeled on
 * Aurora's PostmortemPanel (client/src/app/incidents/components/PostmortemPanel.tsx).
 *
 * The markdown is assembled from data the backend already produced (verdict,
 * root causes with provenance links, ruled-out hypotheses, data gaps, cost
 * footer). No model call is needed, so it works identically in offline replay
 * and live mode, and the export is byte-stable.
 */
interface Props {
  incident: IncidentRecord;
  defaultOpen?: boolean;
}

function buildPostmortemMarkdown(inc: IncidentRecord): string {
  const lines: string[] = [];
  lines.push(`# Postmortem: ${inc.title}`);
  lines.push('');
  lines.push('| | |');
  lines.push('|---|---|');
  lines.push(`| **Alert** | ${inc.alert_name} |`);
  lines.push(`| **Workload** | ${inc.namespace}/${inc.workload} |`);
  lines.push(`| **Severity / Environment** | ${inc.severity} / ${inc.environment} |`);
  lines.push(`| **Outcome** | ${inc.recalled ? 'Instant recall from knowledge base' : 'Full investigation'} · verified: ${inc.verified ? 'yes' : 'no'} |`);
  if (demoCheck(inc)) lines.push(`| **Dependency check** | ${demoCheck(inc)} |`);
  else lines.push(`| **Confidence** | ${Math.round(inc.confidence * 100)}%${inc.recalled ? '' : ` (pre-verify ${Math.round(inc.pre_verify_confidence * 100)}%)`} |`);
  lines.push(`| **Investigation cost** | ${inc.usage.model_calls} model calls · ${inc.usage.input_tokens.toLocaleString()} in / ${inc.usage.output_tokens.toLocaleString()} out tokens |`);
  lines.push(`| **Duration** | ${(inc.duration_ms / 1000).toFixed(1)}s |`);
  lines.push('');

  lines.push('## Verdict');
  lines.push('');
  lines.push(
    inc.verdict ||
      inc.root_causes[0]?.summary ||
      '_No verdict recorded._',
  );
  lines.push('');

  if (inc.root_causes.length > 0) {
    lines.push('## Root cause');
    lines.push('');
    for (const rc of inc.root_causes) {
      if (demoCheck(inc)) lines.push(`- **${rc.summary}**`);
      else lines.push(`- **${rc.summary}** (confidence ${Math.round(rc.confidence * 100)}%)`);
      if (rc.change_ref) lines.push(`  - Change: \`${rc.change_ref}\``);
      for (const ev of rc.evidence) {
        lines.push(`  - Evidence: ${ev}`);
      }
      for (const p of rc.provenance ?? []) {
        lines.push(`  - [${p.label}](${p.url})`);
      }
      if (rc.suggested_action) {
        lines.push(`  - Suggested action (human-gated): ${rc.suggested_action}`);
      }
    }
    lines.push('');
  }

  if (inc.ruled_out.length > 0) {
    lines.push('## Hypotheses ruled out');
    lines.push('');
    for (const r of inc.ruled_out) lines.push(`- ${r}`);
    lines.push('');
  }

  if (inc.data_gaps.length > 0) {
    lines.push('## Data gaps');
    lines.push('');
    for (const g of inc.data_gaps) lines.push(`- ${g}`);
    lines.push('');
  }

  const snapshots = extractMetricSnapshots(inc.steps);
  if (snapshots.length > 0) {
    lines.push('## Metric snapshots');
    lines.push('');
    for (const { evidenceId, snapshot } of snapshots) {
      const evTag = evidenceId ? ` (\`${evidenceId}\`)` : '';
      const summaryPart = snapshot.summary ? ` — ${snapshot.summary}` : '';
      const grafanaPart = snapshot.grafana_url ? ` · [Open in Grafana](${snapshot.grafana_url})` : '';
      lines.push(`- **${snapshot.title}**${evTag}${summaryPart} · Query: \`${snapshot.query}\`${grafanaPart}`);
    }
    lines.push('');
  }

  if (inc.steps.length > 0) {
    lines.push('## Evidence trail');
    lines.push('');
    lines.push('| # | Tool | Duration | Error | Output (first line) |');
    lines.push('|---|------|----------|-------|---------------------|');
    inc.steps.forEach((st, i) => {
      const snap = parseMetricSnapshot(st.output);
      const rawFirst = snap
        ? `${snap.title}${snap.summary ? ` — ${snap.summary}` : ''}`
        : (st.output || '').split('\n')[0];
      const firstLine = rawFirst.slice(0, 80).replace(/\|/g, '\\|');
      lines.push(`| ${i + 1} | ${st.tool} | ${st.duration_ms}ms | ${st.error || '—'} | ${firstLine} |`);
    });
    lines.push('');
  }

  lines.push('---');
  lines.push(
    `_Generated from Fulcrum incident data ${inc.id} at ${new Date().toISOString()}. ` +
      `Every claim above traces to a tool observation recorded during the investigation._`,
  );
  return lines.join('\n');
}

export function postmortemPdfSpec(incident: IncidentRecord) {
  const findings = incident.root_causes.flatMap((cause) => [
    cause.summary,
    ...(cause.change_ref ? ['Change reference: ' + cause.change_ref] : []),
    ...cause.evidence.map((item) => '- ' + item),
    ...(cause.provenance ?? []).map((source) => source.label + ' | ' + source.url),
  ]);
  const steps = incident.steps.map((step, index) => {
    const metric = parseMetricSnapshot(step.output);
    const detail = metric ? [metric.title, metric.summary, metric.query, metric.grafana_url].filter(Boolean).join(' | ')
      : (step.error || step.output || '').split('\n')[0].slice(0, 180);
    return [index + 1 + '. ' + step.tool, step.evidence_id, step.duration_ms + ' ms', detail].filter(Boolean).join(' | ');
  });
  return {
    filename: `postmortem-${incident.id}.pdf`,
    title: `Incident Postmortem: ${incident.title || incident.alert_name}`,
    subtitle: `${incident.namespace}/${incident.workload} | Severity: ${incident.severity || 'unknown'} | ${(incident.mode || 'unknown mode').replace(/_/g, ' ')}`,
    meta: [
      `Incident ID: ${incident.id}`,
        demoCheck(incident) ?? `Investigation: ${incident.status} | Verified: ${incident.verified ? 'yes' : 'no'} | Model confidence: ${Math.round(incident.confidence * 100)}%`,
      `Started: ${incident.started_at || 'N/A'} | Completed: ${incident.completed_at || 'N/A'}`,
      `Tokens: ${(incident.usage?.input_tokens || 0) + (incident.usage?.output_tokens || 0)} | Cost: $${(incident.usage?.cost_usd || 0).toFixed(4)}`,
    ],
    sections: [
      { heading: 'Investigation findings', lines: findings.length ? findings : [incident.verdict || 'No cause recorded yet.'] },
      { heading: 'Recommended actions', lines: incident.root_causes.flatMap((cause) => cause.suggested_action ? [cause.suggested_action] : []) },
      { heading: 'Ruled out', lines: incident.ruled_out },
      { heading: 'Open questions', lines: [...incident.data_gaps, ...incident.unresolved] },
      { heading: 'Evidence trail', lines: steps },
    ].filter((section) => section.lines.length),
  };
}

export function PostmortemPanel({ incident, defaultOpen = false }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const [copied, setCopied] = useState(false);
  const markdown = buildPostmortemMarkdown(incident);
  const snapshots = extractMetricSnapshots(incident.steps);
  const selfImprovementBadge = incident.recalled
    ? {
        label: 'Instant Recall',
        className: 'border-[#5e6ad2]/40 bg-[#5e6ad2]/15 text-[#9cb0ff]',
        icon: <Zap className="h-2.5 w-2.5" />,
      }
    : incident.pull_request?.state === 'merged'
      ? {
          label: 'Added to KB',
          className: 'border-[#27a644]/35 bg-[#27a644]/15 text-[#7ce39c]',
          icon: <BookCheck className="h-2.5 w-2.5" />,
        }
      : null;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleDownloadPdf = () => {
    exportReportPdf(postmortemPdfSpec(incident));
  };

  return (
    <div className="linear-panel overflow-hidden">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between p-4 text-left transition hover:bg-[#141516]"
      >
        <div className="flex items-center gap-2.5">
          <FileText className="h-4 w-4 text-[#828fff]" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#f7f8f8]">Incident Report &amp; Postmortem</span>
              {selfImprovementBadge && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${selfImprovementBadge.className}`}
                >
                  {selfImprovementBadge.icon}
                  {selfImprovementBadge.label}
                </span>
              )}
            </div>
            <div className="text-[11px] text-[#8a8f98]">
              Assembled from the verified investigation record — timeline, cause, ruled-out, gaps, cost
            </div>
          </div>
        </div>
        {open ? <ChevronDown className="h-4 w-4 text-[#62666d]" /> : <ChevronRight className="h-4 w-4 text-[#62666d]" />}
      </button>

      {open && (
        <div className="space-y-4 border-t border-[#23252a] p-5">
          {/* Header actions */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.04em] ${
                  incident.severity === 'critical'
                    ? 'bg-rose-500/15 text-rose-300'
                    : 'bg-amber-500/15 text-amber-300'
                }`}
              >
                {incident.severity || 'incident'}
              </span>
              <span className="font-mono text-[11px] text-[#8a8f98]">
                {isCartDemo(incident) ? incident.workload : incident.namespace + '/' + incident.workload}
              </span>
              {incident.pull_request?.url && (
                <a
                  href={incident.pull_request.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-[#27a644]/35 bg-[#27a644]/10 px-2.5 py-0.5 text-[10px] font-medium text-[#7ce39c] hover:bg-[#27a644]/20"
                >
                  <GitPullRequest className="h-3 w-3" /> PR #{incident.pull_request.number} · {incident.pull_request.state}
                </a>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleCopy}
                className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-[#27a644]" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy markdown'}
              </button>
              <button
                onClick={handleDownloadPdf}
                className="linear-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
              >
                <FileText className="h-3.5 w-3.5" />
                Export PDF
              </button>
            </div>
          </div>

          {/* Executive KPI Strip */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-[10px] border border-[#23252a] bg-[#0a0b0e] p-3.5">
              <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#62666d]">Duration</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[#f7f8f8]">
                {(incident.duration_ms / 1000).toFixed(1)}s
              </div>
              <div className="mt-0.5 text-[10px] text-[#8a8f98]">{incident.usage?.model_calls ?? 0} model calls</div>
            </div>
            <div className="rounded-[10px] border border-[#23252a] bg-[#0a0b0e] p-3.5">
              <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#62666d]">{demoCheck(incident) ? 'Dependency check' : 'Confidence'}</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[#f7f8f8]">
                {demoCheck(incident) ?? (Math.round(incident.confidence * 100) + '%')}
              </div>
              <div className="mt-0.5 text-[10px] text-[#8a8f98]">
                {demoCheck(incident) ? 'No adversarial review' : incident.verified ? 'Adversarially verified' : 'Pending verification'}
              </div>
            </div>
            <div className="rounded-[10px] border border-[#23252a] bg-[#0a0b0e] p-3.5">
              <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#62666d]">Evidence</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[#f7f8f8]">
                {incident.steps.length}
              </div>
              <div className="mt-0.5 text-[10px] text-[#8a8f98]">
                {snapshots.length} metric graph{snapshots.length === 1 ? '' : 's'} captured
              </div>
            </div>
            <div className="rounded-[10px] border border-[#23252a] bg-[#0a0b0e] p-3.5">
              <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#62666d]">Review</div>
              <div className="mt-1 text-lg font-semibold capitalize text-[#f7f8f8]">
                {incident.diagnosis_review.status}
              </div>
              <div className="mt-0.5 text-[10px] text-[#8a8f98]">
                {incident.recalled ? 'Instant Recall hit' : 'Fresh investigation'}
              </div>
            </div>
          </div>

          {/* Incident Timeline Rail */}
          <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-[#23252a] bg-[#0a0b0e] px-4 py-2.5 text-[11px]">
            {[
              { label: 'Detected', done: Boolean(incident.started_at), sub: incident.started_at ? new Date(incident.started_at).toLocaleTimeString() : '—' },
              { label: 'Evidence Gathered', done: incident.steps.length > 0, sub: `${incident.steps.length} tool steps` },
              { label: 'Root Cause', done: incident.root_causes.length > 0, sub: incident.verdict || '—' },
              { label: 'Slack Alert', done: Boolean(incident.slack_card?.delivered_live), sub: incident.slack_card?.delivered_live ? 'Sent live' : 'Local' },
              { label: 'Fix PR', done: Boolean(incident.pull_request), sub: incident.pull_request ? `#${incident.pull_request.number} ${incident.pull_request.state}` : 'Open in Lory' },
            ].map((stage, idx, arr) => (
              <div key={stage.label} className="flex items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${stage.done ? 'bg-[#27a644]' : 'bg-[#343742]'}`} />
                  <span className={stage.done ? 'font-medium text-[#f7f8f8]' : 'text-[#62666d]'}>{stage.label}</span>
                  <span className="font-mono text-[10px] text-[#62666d]">{stage.sub}</span>
                </div>
                {idx < arr.length - 1 && <span className="text-[#343742]">→</span>}
              </div>
            ))}
          </div>

          {/* Root Cause & Impact Cards */}
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-[10px] border border-[#5e6ad2]/35 bg-[#0f111a] p-4">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#828fff]">
                <AlertTriangle className="h-3.5 w-3.5" /> Root Cause
              </div>
              {incident.root_causes.length > 0 ? (
                <div className="space-y-2 text-xs text-[#e6e9ef]">
                  {incident.root_causes.map((rc, i) => (
                    <div key={i}>
                      <div className="font-medium text-[#f7f8f8]">{rc.summary}</div>
                      {rc.change_ref && (
                        <div className="mt-1 inline-flex items-center gap-1 font-mono text-[10px] text-[#828fff]">
                          <GitCommit className="h-3 w-3" /> {rc.change_ref}
                        </div>
                      )}
                      {rc.suggested_action && (
                        <div className="mt-1.5 rounded bg-[#141724] px-2.5 py-1.5 text-[11px] text-[#c5cbff]">
                          Suggested: {rc.suggested_action}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#8a8f98]">
                  {incident.title || 'No confirmed root cause recorded yet.'}
                </p>
              )}
            </div>

            <div className="rounded-[10px] border border-[#23252a] bg-[#0a0b0e] p-4">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8a8f98]">
                <Quote className="h-3.5 w-3.5 text-[#5e6ad2]" /> Evidence Highlights
              </div>
              {incident.root_causes[0]?.evidence?.length ? (
                <ul className="space-y-1.5 text-xs text-[#d0d6e0]">
                  {incident.root_causes[0].evidence.slice(0, 4).map((ev, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#5e6ad2]" />
                      <span className="break-words">{ev}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[#8a8f98]">
                  {incident.steps.length} tool observations recorded in the investigation trail below.
                </p>
              )}
            </div>
          </div>

          {/* Live Metric Snapshots Grid */}
          {snapshots.length > 0 && (
            <div className={snapshots.length > 1 ? 'grid gap-3 md:grid-cols-2' : ''}>
              {snapshots.map(({ step, evidenceId, snapshot }, idx) => (
                <MetricSnapshotCard
                  key={`${evidenceId || step}-${idx}`}
                  snapshot={snapshot}
                  evidenceId={evidenceId}
                  compact
                />
              ))}
            </div>
          )}

          {/* Ruled-Out & Data Gaps */}
          {(incident.ruled_out.length > 0 || incident.data_gaps.length > 0) && (
            <div className="grid gap-3 md:grid-cols-2">
              {incident.ruled_out.length > 0 && (
                <div className="rounded-[10px] border border-[#23252a] bg-[#0a0b0e] p-4">
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8a8f98]">
                    <XCircle className="h-3.5 w-3.5 text-[#62666d]" /> Ruled Out ({incident.ruled_out.length})
                  </div>
                  <ul className="space-y-1 text-xs text-[#9b9ea8]">
                    {incident.ruled_out.map((r, i) => (
                      <li key={i}>• {r}</li>
                    ))}
                  </ul>
                </div>
              )}
              {incident.data_gaps.length > 0 && (
                <div className="rounded-[10px] border border-amber-500/25 bg-amber-500/[0.04] p-4">
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-amber-300">
                    <ShieldX className="h-3.5 w-3.5" /> Data Gaps ({incident.data_gaps.length})
                  </div>
                  <ul className="space-y-1 text-xs text-amber-100/80">
                    {incident.data_gaps.map((g, i) => (
                      <li key={i}>• {g}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Collapsible Full Markdown Export View */}
          <details className="rounded-[10px] border border-[#23252a] bg-[#010102]">
            <summary className="cursor-pointer px-4 py-2.5 text-[11px] font-medium text-[#8a8f98] hover:text-[#f7f8f8]">
              View full Markdown postmortem ({markdown.split('\n').length} lines)
            </summary>
            <div className="max-h-[420px] overflow-auto border-t border-[#23252a] p-4">
              <Markdownish source={markdown} />
            </div>
          </details>
        </div>
      )}
    </div>
  );
}

/** Minimal markdown renderer for the postmortem subset: h1/h2, lists, tables-as-lines, links, bold, code. */
function Markdownish({ source }: { source: string }) {
  const blocks = source.split('\n');
  return (
    <div className="space-y-1.5 text-xs leading-relaxed text-[#d0d6e0]">
      {blocks.map((line, i) => {
        if (line.startsWith('# ')) {
          return (
            <h1 key={i} className="text-sm font-semibold text-[#f7f8f8]">
              {line.slice(2)}
            </h1>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h2 key={i} className="mt-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#828fff]">
              {line.slice(3)}
            </h2>
          );
        }
        if (line.startsWith('|')) {
          return (
            <pre key={i} className="overflow-x-auto font-mono text-[10px] text-[#8a8f98]">
              {line}
            </pre>
          );
        }
        if (line.startsWith('- ')) {
          return (
            <div key={i} className="flex items-start gap-1.5">
              <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-[#5e6ad2]" />
              <span>{renderInline(line.slice(2))}</span>
            </div>
          );
        }
        if (line.startsWith('  - ')) {
          return (
            <div key={i} className="flex items-start gap-1.5 pl-4">
              <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-[#34343a]" />
              <span>{renderInline(line.slice(4))}</span>
            </div>
          );
        }
        if (line.startsWith('---')) return <hr key={i} className="border-[#23252a]" />;
        if (line.trim() === '') return <div key={i} className="h-1" />;
        return <p key={i}>{renderInline(line)}</p>;
      })}
    </div>
  );
}

function renderInline(text: string): React.ReactNode[] {
  // links: [label](url)
  const linkRe = /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g;
  const parts: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = linkRe.exec(text)) !== null) {
    if (m.index > last) parts.push(renderBold(text.slice(last, m.index), k++));
    parts.push(
      <a key={k++} href={m[2]} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-[#828fff] hover:underline">
        <ExternalLink className="h-2.5 w-2.5" />
        {m[1]}
      </a>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(renderBold(text.slice(last), k++));
  return parts;
}

function renderBold(text: string, key: number): React.ReactNode[] {
  const segs = text.split(/(\*\*[^*]+\*\*|`[^`]+`|_[^_]+_)/g);
  return segs.map((s, i) => {
    if (s.startsWith('**') && s.endsWith('**')) {
      return (
        <strong key={`${key}-${i}`} className="text-[#f7f8f8]">
          {s.slice(2, -2)}
        </strong>
      );
    }
    if (s.startsWith('`') && s.endsWith('`')) {
      return (
        <code key={`${key}-${i}`} className="rounded bg-[#18191a] px-1 py-0.5 font-mono text-[10px] text-amber-300">
          {s.slice(1, -1)}
        </code>
      );
    }
    if (s.startsWith('_') && s.endsWith('_')) return <em key={`${key}-${i}`}>{s.slice(1, -1)}</em>;
    return <span key={`${key}-${i}`}>{s}</span>;
  });
}
