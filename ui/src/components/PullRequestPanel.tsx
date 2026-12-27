import { Check, Circle, ExternalLink, GitMerge, GitPullRequest, LineChart, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import type { IncidentRecord } from '../types';
import { parseMetricSnapshot } from './MetricSnapshotCard';

interface GrafanaEvidenceLink {
  url: string;
  title: string;
  evidenceId?: string;
}

function extractGrafanaEvidenceLinks(steps: IncidentRecord['steps']): GrafanaEvidenceLink[] {
  const seen = new Set<string>();
  const links: GrafanaEvidenceLink[] = [];
  for (const st of steps) {
    const snap = parseMetricSnapshot(st.output);
    if (!snap?.grafana_url || seen.has(snap.grafana_url)) continue;
    seen.add(snap.grafana_url);
    links.push({
      url: snap.grafana_url,
      title: snap.title || 'Grafana snapshot',
      evidenceId: st.evidence_id,
    });
  }
  return links;
}

type LoopStepState = 'done' | 'active' | 'blocked' | 'pending';

interface LoopStep {
  label: string;
  detail: string;
  state: LoopStepState;
}

function buildLearningLoopSteps(incident: IncidentRecord): LoopStep[] {
  const pr = incident.pull_request;
  const reviewStatus = incident.diagnosis_review.status;

  let rootCauseStep: LoopStep;
  if (reviewStatus === 'rejected') {
    rootCauseStep = { label: 'Verified Root Cause', detail: 'Rejected in review', state: 'blocked' };
  } else if (reviewStatus === 'confirmed' || reviewStatus === 'corrected') {
    const verb = reviewStatus === 'confirmed' ? 'Confirmed' : 'Corrected';
    rootCauseStep = {
      label: 'Verified Root Cause',
      detail: incident.verified ? `${verb} · verified` : verb,
      state: 'done',
    };
  } else if (incident.recalled) {
    rootCauseStep = { label: 'Verified Root Cause', detail: 'Recalled from KB', state: 'done' };
  } else if (incident.verified) {
    rootCauseStep = { label: 'Verified Root Cause', detail: 'Verified · pending review', state: 'active' };
  } else {
    rootCauseStep = { label: 'Verified Root Cause', detail: 'Pending review', state: 'pending' };
  }

  let prGateStep: LoopStep;
  if (pr) {
    if (!pr.threatcheck_passed) {
      prGateStep = { label: 'OKF PR Gate', detail: 'Blocked by threatcheck', state: 'blocked' };
    } else if (pr.state === 'closed') {
      prGateStep = { label: 'OKF PR Gate', detail: `PR #${pr.number} closed`, state: 'blocked' };
    } else if (pr.state === 'merged') {
      prGateStep = { label: 'OKF PR Gate', detail: `Passed · PR #${pr.number} merged`, state: 'done' };
    } else {
      prGateStep = { label: 'OKF PR Gate', detail: `Passed · PR #${pr.number} open`, state: 'active' };
    }
  } else if (incident.recalled) {
    prGateStep = { label: 'OKF PR Gate', detail: 'Skipped (already in KB)', state: 'done' };
  } else {
    prGateStep = { label: 'OKF PR Gate', detail: 'No PR drafted', state: 'pending' };
  }

  let recallStep: LoopStep;
  if (incident.recalled) {
    recallStep = { label: 'Instant Recall Ready', detail: 'Served from KB', state: 'done' };
  } else if (pr?.state === 'merged') {
    recallStep = { label: 'Instant Recall Ready', detail: 'Indexed in KB', state: 'done' };
  } else if (pr?.state === 'open') {
    recallStep = { label: 'Instant Recall Ready', detail: 'Merge PR to index', state: 'pending' };
  } else if (pr?.state === 'closed') {
    recallStep = { label: 'Instant Recall Ready', detail: 'Not indexed (closed)', state: 'pending' };
  } else {
    recallStep = { label: 'Instant Recall Ready', detail: 'Awaiting PR merge', state: 'pending' };
  }

  return [rootCauseStep, prGateStep, recallStep];
}

function LearningLoopStrip({ incident }: { incident: IncidentRecord }) {
  const steps = buildLearningLoopSteps(incident);

  return (
    <div className="rounded-[8px] border border-[#23252a] bg-[#0e0f11] p-3">
      <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8a8f98]">
        Learning Loop Status
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {steps.map((step, idx) => {
          const styles =
            step.state === 'done'
              ? {
                  box: 'border-[#27a644]/30 bg-[#27a644]/10',
                  iconWrap: 'bg-[#27a644]/20 text-[#7ce39c]',
                  label: 'text-[#f7f8f8]',
                  detail: 'text-[#9fdab1]',
                }
              : step.state === 'active'
                ? {
                    box: 'border-[#5e6ad2]/40 bg-[#5e6ad2]/10',
                    iconWrap: 'bg-[#5e6ad2]/20 text-[#9cb0ff]',
                    label: 'text-[#f7f8f8]',
                    detail: 'text-[#b5c2ff]',
                  }
                : step.state === 'blocked'
                  ? {
                      box: 'border-rose-500/35 bg-rose-500/10',
                      iconWrap: 'bg-rose-500/20 text-rose-300',
                      label: 'text-rose-100',
                      detail: 'text-rose-300',
                    }
                  : {
                      box: 'border-[#23252a] bg-[#141516]',
                      iconWrap: 'bg-[#1d1f23] text-[#62666d]',
                      label: 'text-[#d0d6e0]',
                      detail: 'text-[#8a8f98]',
                    };

          return (
            <div key={step.label} className={`flex items-start gap-2 rounded-[6px] border px-2.5 py-2 ${styles.box}`}>
              <span className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${styles.iconWrap}`}>
                {step.state === 'done' ? (
                  <Check className="h-2.5 w-2.5" />
                ) : step.state === 'blocked' ? (
                  <X className="h-2.5 w-2.5" />
                ) : (
                  <Circle className="h-2 w-2" />
                )}
              </span>
              <div className="min-w-0">
                <div className={`text-[11px] font-medium leading-tight ${styles.label}`}>
                  {idx + 1}. {step.label}
                </div>
                <div className={`mt-0.5 text-[10px] leading-tight ${styles.detail}`}>{step.detail}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function GrafanaEvidenceLinks({ links }: { links: GrafanaEvidenceLink[] }) {
  if (links.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      <span className="inline-flex items-center gap-1 text-[10px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
        <LineChart className="h-3 w-3" />
        Grafana evidence
      </span>
      {links.map((link) => (
        <a
          key={link.url}
          href={link.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-[6px] border border-[#2a2d35] bg-[#141516] px-2 py-0.5 font-mono text-[10px] text-[#d0d6e0] transition hover:border-[#f5a623]/50 hover:text-[#ffd27d]"
        >
          {link.evidenceId && <span className="text-[#9cb0ff]">{link.evidenceId}</span>}
          <span className="max-w-[200px] truncate">{link.title}</span>
          <ExternalLink className="h-2.5 w-2.5 shrink-0" />
        </a>
      ))}
    </div>
  );
}

interface Props {
  incident: IncidentRecord;
  onMergePR: (prNumber: number) => Promise<void>;
  onClosePR: (prNumber: number) => Promise<void>;
  onSendGitHubPR?: () => Promise<void>;
  githubRepo?: string;
  busy: boolean;
}

export function PullRequestPanel({ incident, onMergePR, onClosePR, githubRepo, busy }: Props) {
  const pr = incident.pull_request;
  const grafanaLinks = extractGrafanaEvidenceLinks(incident.steps);

  if (!pr) {
    return (
      <div className="linear-panel space-y-4 p-5 text-sm text-[#8a8f98]">
        <LearningLoopStrip incident={incident} />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            {incident.recalled ? (
              <>
                <p className="font-medium text-[#d0d6e0]">No new KB PR opened — answered via Instant Recall.</p>
                <p className="mt-1 text-xs text-[#8a8f98]">
                  Fulcrum avoids PR fatigue by never re-curating known incidents served from the catalog (
                  <code className="text-[#828fff]">{incident.recalled_entry}</code>).
                </p>
              </>
            ) : (
              <>
                <p className="font-medium text-[#d0d6e0]">No Knowledge Base PR drafted for this incident yet.</p>
                <p className="mt-1 text-xs text-[#8a8f98]">
                  Confirming the root cause and opening/merging a PR turns this incident into a future Instant Recall entry.
                </p>
              </>
            )}
            <GrafanaEvidenceLinks links={grafanaLinks} />
          </div>
          <p className="text-[11px] text-[#8a8f98]">
            Ask Lory in chat to open a GitHub PR{githubRepo ? ` on ${githubRepo}` : ''} with your requested changes.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="linear-panel p-5">
        <div className="mb-4">
          <LearningLoopStrip incident={incident} />
        </div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  pr.state === 'merged'
                    ? 'bg-[#5e6ad2]/20 text-[#828fff]'
                    : pr.state === 'closed'
                      ? 'bg-rose-500/15 text-rose-300'
                      : 'bg-[#27a644]/15 text-[#27a644]'
                }`}
              >
                {pr.state === 'merged' ? <GitMerge className="h-3.5 w-3.5" /> : <GitPullRequest className="h-3.5 w-3.5" />}
                PR #{pr.number} · {pr.state.toUpperCase()}
              </span>
              {pr.labels.map((lbl) => (
                <span
                  key={lbl}
                  className="rounded-[6px] border border-[#23252a] bg-[#141516] px-2 py-0.5 text-[11px] font-medium text-[#d0d6e0]"
                >
                  {lbl}
                </span>
              ))}
            </div>
            <h3 className="mt-2.5 text-base font-medium text-[#f7f8f8]">{pr.title}</h3>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#8a8f98]">
              <span>
                OKF Path: <code className="text-[#828fff]">{pr.entry_path}</code> ·{' '}
                {pr.live_forge ? 'Live GitHub Forge' : 'Local Catalog Draft'}
              </span>
              {pr.live_forge && pr.url && (
                <a
                  href={pr.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-[6px] border border-[#27a644]/40 bg-[#27a644]/15 px-2 py-0.5 font-mono text-[11px] text-[#7ce39c] hover:bg-[#27a644]/25"
                >
                  View PR on GitHub <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </p>
            <GrafanaEvidenceLinks links={grafanaLinks} />
          </div>

          {pr.state === 'open' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled={busy || !pr.threatcheck_passed}
                onClick={() => onMergePR(pr.number)}
                className="linear-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50"
              >
                <GitMerge className="h-4 w-4" />
                Merge PR into KB Catalog
              </button>
              <button
                disabled={busy}
                onClick={() => onClosePR(pr.number)}
                className="linear-btn-secondary inline-flex items-center gap-1 px-3 py-2 text-xs disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
                Close
              </button>
            </div>
          )}
        </div>

        {/* Security & Schema Gates */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div
            className={`flex items-start gap-2.5 rounded-[8px] border p-3 text-xs ${
              pr.threatcheck_passed
                ? 'border-[#27a644]/30 bg-[#27a644]/10 text-[#d0d6e0]'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
            }`}
          >
            {pr.threatcheck_passed ? (
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#27a644]" />
            ) : (
              <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
            )}
            <div>
              <div className="font-medium text-[#f7f8f8]">
                Deterministic Prompt-Injection Screen (<code>threatcheck</code>)
              </div>
              <div className="mt-0.5 text-[#8a8f98]">
                {pr.threatcheck_passed
                  ? 'Passed: zero chat markup, instruction override, encoded payload, or exfiltration patterns detected.'
                  : `Blocked: ${(pr.threatcheck_findings ?? []).join(', ')}`}
              </div>
            </div>
          </div>

          <div className="linear-inset flex items-start gap-2.5 p-3 text-xs text-[#d0d6e0]">
            <Check className="h-4 w-4 shrink-0 text-[#5e6ad2]" />
            <div>
              <div className="font-medium text-[#f7f8f8]">OKF Structural Validation (<code>kbvalidate</code>)</div>
              <div className="mt-0.5 text-[#8a8f98]">
                {!pr.validation_warnings || pr.validation_warnings.length === 0
                  ? 'Valid OKF Incident schema (Decision, Symptom, Investigate, Cause, Resolution).'
                  : pr.validation_warnings.join('; ')}
              </div>
            </div>
          </div>
        </div>

        {pr.state === 'merged' && (
          <div className="mt-4 rounded-[8px] border border-[#5e6ad2]/30 bg-[#5e6ad2]/10 p-3 text-xs text-[#d0d6e0]">
            Merged at {pr.merged_at}. The OKF entry is now indexed in the live catalog — re-triggering{' '}
            <strong className="text-[#f7f8f8]">{incident.scenario_id || incident.workload}</strong> will fire{' '}
            <strong className="text-[#f7f8f8]">Instant Recall</strong>!
          </div>
        )}
      </div>

      {/* Rendered Markdown File */}
      <div className="linear-panel p-4">
        <div className="mb-2 flex items-center justify-between text-xs text-[#8a8f98]">
          <span>
            File: <code className="text-[#828fff]">{pr.entry_path}</code>
          </span>
          <span>OKF Markdown (YAML frontmatter + sections)</span>
        </div>
        <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap rounded-[8px] border border-[#23252a] bg-[#010102] p-4 text-xs leading-relaxed text-[#d0d6e0]">
          {pr.markdown_body}
        </pre>
      </div>

      {/* PR Comments */}
      {pr.comments.length > 0 && (
        <div className="linear-panel space-y-2 p-4">
          <h4 className="text-xs font-medium uppercase tracking-wider text-[#8a8f98]">
            PR Review Comments ({pr.comments.length})
          </h4>
          {pr.comments.map((c, idx) => (
            <div key={idx} className="linear-inset p-3 text-xs">
              <div className="flex justify-between text-[#8a8f98]">
                <span className="font-medium text-[#828fff]">@{c.author}</span>
                <span>{new Date(c.timestamp).toLocaleTimeString()}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-[#d0d6e0]">{c.body}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
