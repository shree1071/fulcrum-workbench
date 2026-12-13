import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  GitBranch,
  GitCommit,
  GitPullRequest,
  Layers,
  Shield,
  ShieldAlert,
  Terminal,
  XCircle,
  Zap,
} from 'lucide-react';
import type { DiagnosisReviewStatus, IncidentRecord, ToolEvent } from '../types';
import { api } from '../api';
import { FulcrumMark } from './FulcrumMark';
import { Markdown } from './Markdown';
import { TraceInspectorModal, toolEventsToTraceItems } from './TraceInspectorModal';

interface Props {
  incident: IncidentRecord;
  onReviewDiagnosis: (status: DiagnosisReviewStatus, correctedCause?: string, notes?: string) => Promise<void>;
  onFollowUp?: (message: string) => Promise<void>;
  onDryRunAction: (actionId: string) => Promise<void>;
  onApproveAction: (actionId: string) => Promise<void>;
  onRejectAction: (actionId: string, reason: string) => Promise<void>;
  onSendGitHubPR?: () => Promise<void>;
  onMergePR?: (prNumber: number) => Promise<void>;
  githubRepo?: string;
  busy: boolean;
}

export function InvestigationTimeline({
  incident,
  onReviewDiagnosis,
  onFollowUp,
  onDryRunAction,
  onApproveAction,
  onRejectAction,
  onSendGitHubPR,
  onMergePR,
  githubRepo,
  busy,
}: Props) {
  const [expandedSteps, setExpandedSteps] = useState<Record<number, boolean>>({ 0: true });
  const [correctionText, setCorrectionText] = useState('');
  const [showCorrectForm, setShowCorrectForm] = useState(false);
  const [followUpText, setFollowUpText] = useState('');
  const [copilotChat, setCopilotChat] = useState<Array<{ id: string; role: 'user' | 'lory'; text: string; steps?: ToolEvent[]; model?: string; durationMs?: number; incidentId: string }>>([]);
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [openCopilotStep, setOpenCopilotStep] = useState<Record<string, boolean>>({});
  const [blockReason, setBlockReason] = useState('Manual verification preferred');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [highlightedEv, setHighlightedEv] = useState<string | null>(null);
  const [showTrace, setShowTrace] = useState(false);

  const hasLivePR = Boolean(incident.pull_request?.live_forge && incident.pull_request?.url);
  const visibleChat = copilotChat.filter((m) => m.incidentId === incident.id);

  const handleCopilotSubmit = async () => {
    const txt = followUpText.trim();
    if (!txt || busy || copilotLoading) return;
    setFollowUpText('');
    if (/^(yes|y|ok|sure|open pr|write fix|send pr|create pr)$/i.test(txt) && onSendGitHubPR && !hasLivePR) {
      await onSendGitHubPR();
      return;
    }
    const uMsg = { id: `u-${Date.now()}`, role: 'user' as const, text: txt, incidentId: incident.id };
    setCopilotChat((prev) => [...prev, uMsg]);
    setCopilotLoading(true);
    try {
      const ctxPrompt = `Incident "${incident.title || incident.alert_name}" in ${incident.namespace}/${incident.workload} (root cause: ${incident.root_causes[0]?.summary || 'unknown'}). User asks: ${txt}. Answer concisely with Problem and Resolution.`;
      const res = await api.chatAgent({
        message: ctxPrompt,
        namespace: incident.namespace,
        workload: incident.workload,
        mode: 'agent',
      });
      setCopilotChat((prev) => [
        ...prev,
        {
          id: `l-${Date.now()}`,
          role: 'lory',
          text: res.answer || incident.root_causes[0]?.suggested_action || 'Inspection complete.',
          steps: res.steps,
          model: res.model,
          durationMs: res.duration_ms,
          incidentId: incident.id,
        },
      ]);
    } catch {
      if (onFollowUp) await onFollowUp(txt);
    } finally {
      setCopilotLoading(false);
    }
  };

  const toggleStep = (idx: number) => setExpandedSteps((p) => ({ ...p, [idx]: !p[idx] }));

  const jumpToEvidence = (evId: string) => {
    const idx = incident.steps.findIndex(
      (st) => (st.evidence_id || `EV-${String(st.step).padStart(3, '0')}`) === evId,
    );
    if (idx >= 0) {
      setExpandedSteps((p) => ({ ...p, [idx]: true }));
      setHighlightedEv(evId);
      setTimeout(() => setHighlightedEv((cur) => (cur === evId ? null : cur)), 2000);
      setTimeout(() => {
        document.getElementById(`ev-${evId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
    }
  };

  const copyEvidenceId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      /* clipboard unavailable — the id is still visible and selectable */
    }
  };

  // Evidence strings are written as "<tool>: <observation>" (e.g.
  // "kube_events: Failed to pull image ..."). Resolve the tool prefix to the
  // stable evidence ID of the tool call that produced it, so a reviewer can
  // jump from a claim to the exact transcript entry.
  const evidenceIdFor = (text: string): string | null => {
    const tool = text.split(':', 1)[0]?.trim();
    if (!tool) return null;
    const match = incident.steps.find((st) => st.tool === tool);
    if (!match) return null;
    return match.evidence_id || `EV-${String(match.step).padStart(3, '0')}`;
  };

  return (
    <div className="space-y-4">
      {/* Alert Storm Coalescing Banner */}
      {incident.coalesced_workloads && incident.coalesced_workloads.length > 0 && (
        <div className="flex items-start gap-3 rounded-[12px] border border-[#5e6ad2]/35 bg-[#5e6ad2]/10 p-3.5 text-xs text-[#d0d6e0]">
          <Layers className="mt-0.5 h-4 w-4 shrink-0 text-[#828fff]" />
          <div>
            <span className="font-medium text-[#f7f8f8]">
              Alert Storm Coalesced ({incident.coalesced_workloads.length} correlated alerts → 1 investigation):
            </span>{' '}
            {incident.coalesced_workloads.join(' · ')}
          </div>
        </div>
      )}

      {/* Summary & Verification Cards */}
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="linear-panel p-3.5">
          <div className="text-[11px] uppercase tracking-[0.04em] text-[#8a8f98]">Model &amp; Mode</div>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-medium text-[#f7f8f8]">
            <span>{incident.model}</span>
          </div>
          <div className="mt-0.5 text-xs text-[#27a644]">
            {incident.mode === 'live_gemini' ? 'Live Gemini API' : incident.mode}
            {incident.retries > 0 ? ` · ${incident.retries} retries (429)` : ''}
          </div>
        </div>

        <div className="linear-panel p-3.5">
          <div className="text-[11px] uppercase tracking-[0.04em] text-[#8a8f98]">Adversarial Verify</div>
          <div className="mt-1 text-sm font-medium text-[#f7f8f8]">
            {Math.round(incident.confidence * 100)}% confidence
          </div>
          <div className="mt-0.5 text-xs text-[#8a8f98]">
            Pre-verify: {Math.round(incident.pre_verify_confidence * 100)}% ·{' '}
            {incident.verified ? 'Verified ✓' : 'Unverified'}
          </div>
        </div>

        <div className="linear-panel p-3.5">
          <div className="text-[11px] uppercase tracking-[0.04em] text-[#8a8f98]">Evidence Grounding</div>
          <div className="mt-1 text-sm font-medium text-[#f7f8f8]">
            {incident.grounding && incident.grounding.total > 0
              ? `${incident.grounding.traced} / ${incident.grounding.total} traced`
              : incident.verified
                ? 'Verified in transcript'
                : 'Pending'}
          </div>
          <div className="mt-0.5 text-xs text-[#8a8f98]">
            {incident.recalled ? 'Instant Recall (KB hit)' : `${incident.steps.length} tool observations`}
          </div>
        </div>

        <div className="linear-panel p-3.5">
          <div className="text-[11px] uppercase tracking-[0.04em] text-[#8a8f98]">Efficiency &amp; Cost</div>
          <div className="mt-1 flex items-center gap-1 text-sm font-medium text-[#f7f8f8]">
            <Clock className="h-3.5 w-3.5 text-[#8a8f98]" />
            {incident.duration_ms} ms
          </div>
          <div className="mt-0.5 text-xs text-[#8a8f98]">
            {incident.usage.model_calls} calls · {(incident.usage.input_tokens + incident.usage.output_tokens).toLocaleString()} tok · $
            {incident.usage.cost_usd.toFixed(5)}
          </div>
        </div>
      </div>

      {/* API Error Banner */}
      {incident.api_error && (
        <div className="rounded-[12px] border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
          <strong>API Failure State:</strong> {incident.api_error}
        </div>
      )}

      {/* Ranked Root Causes + Uncertainty + Human Diagnosis Review */}
      <div className="linear-panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {incident.recalled && <Zap className="h-4 w-4 text-[#5e6ad2]" />}
            <h3 className="text-sm font-medium text-[#f7f8f8]">
              {incident.diagnosis_review.status === 'confirmed'
                ? 'Confirmed Diagnosis'
                : incident.diagnosis_review.status === 'corrected'
                  ? 'Human-Corrected Diagnosis'
                  : incident.diagnosis_review.status === 'rejected'
                    ? 'Rejected Hypothesis'
                    : 'Proposed Hypothesis (Awaiting Human Confirmation)'}
            </h3>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
              incident.diagnosis_review.status === 'confirmed'
                ? 'bg-[#27a644]/15 text-[#27a644]'
                : incident.diagnosis_review.status === 'corrected'
                  ? 'bg-[#5e6ad2]/20 text-[#828fff]'
                  : incident.diagnosis_review.status === 'rejected'
                    ? 'bg-rose-500/15 text-rose-300'
                    : 'bg-[#18191a] text-[#d0d6e0]'
            }`}
          >
            Review: {incident.diagnosis_review.status}
          </span>
        </div>

        {incident.diagnosis_review.corrected_cause && (
          <div className="mt-3 rounded-[8px] border border-[#5e6ad2]/30 bg-[#5e6ad2]/10 p-3 text-xs text-[#d0d6e0]">
            <strong className="text-[#f7f8f8]">Human Correction ({incident.diagnosis_review.reviewer}):</strong>{' '}
            {incident.diagnosis_review.corrected_cause}
          </div>
        )}

        <div className="mt-3 space-y-3">
          {incident.root_causes.map((rc, i) => (
            <div key={i} className="linear-inset p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="text-sm font-medium text-[#f7f8f8]">
                  #{i + 1} {rc.summary}
                </p>
                <span className="shrink-0 rounded-full bg-[#27a644]/15 px-2.5 py-0.5 text-xs font-medium text-[#27a644]">
                  {Math.round(rc.confidence * 100)}%
                </span>
              </div>

              {rc.change_ref && (
                <div className="mt-2 inline-flex items-center gap-1.5 rounded-[6px] border border-[#5e6ad2]/30 bg-[#5e6ad2]/10 px-2.5 py-1 text-xs text-[#828fff]">
                  <GitCommit className="h-3.5 w-3.5" />
                  <span>Change provenance: </span>
                  <code className="font-medium text-[#f7f8f8]">{rc.change_ref}</code>
                </div>
              )}

              <div className="mt-3 space-y-1.5">
                <div className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#8a8f98]">
                  Cited Telemetry Evidence
                </div>
                {rc.evidence.map((ev, j) => {
                  const ungrounded = rc.grounding?.ungrounded_indices?.includes(j);
                  return (
                    <div
                      key={j}
                      className={`flex items-start gap-2 rounded-[6px] border px-2.5 py-1.5 text-xs ${
                        ungrounded
                          ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                          : 'border-[#23252a] bg-[#0f1011] text-[#d0d6e0]'
                      }`}
                    >
                      <span className="font-mono text-[11px] text-[#62666d]">[{j}]</span>
                      <span className="flex-1">{ev}</span>
                      {(() => {
                        const evId = evidenceIdFor(ev);
                        return evId ? (
                          <button
                            type="button"
                            onClick={() => {
                              void copyEvidenceId(evId);
                              jumpToEvidence(evId);
                            }}
                            title={`Jump to & copy ${evId}`}
                            className="shrink-0 rounded-[4px] border border-[#5e6ad2]/40 bg-[#5e6ad2]/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#828fff] transition hover:bg-[#5e6ad2]/20"
                          >
                            {copiedId === evId ? 'copied' : `${evId} ↗`}
                          </button>
                        ) : null;
                      })()}
                      {ungrounded ? (
                        <span className="shrink-0 text-[10px] font-medium text-rose-300">UNGROUNDED</span>
                      ) : (
                        <span className="shrink-0 text-[10px] font-medium text-[#27a644]">TRACED</span>
                      )}
                    </div>
                  );
                })}
              </div>

              {rc.suggested_action && (
                <div className="mt-3 rounded-[6px] border border-[#23252a] bg-[#0f1011] px-3 py-2 text-xs text-[#27a644]">
                  <strong>Next step (reversible={String(rc.reversible)}):</strong> {rc.suggested_action}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Uncertainty: Data Gaps, Ruled Out, Unresolved */}
        {(incident.data_gaps.length > 0 || incident.ruled_out.length > 0 || incident.unresolved.length > 0) && (
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {incident.data_gaps.length > 0 && (
              <div className="rounded-[8px] border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                <div className="mb-1 flex items-center gap-1 font-medium">
                  <AlertTriangle className="h-3.5 w-3.5" /> Data Gaps (Missing Telemetry)
                </div>
                <ul className="list-disc space-y-1 pl-4">
                  {incident.data_gaps.map((g, i) => (
                    <li key={i}>{g}</li>
                  ))}
                </ul>
              </div>
            )}
            {incident.ruled_out.length > 0 && (
              <div className="linear-inset p-3 text-xs text-[#d0d6e0]">
                <div className="mb-1 font-medium text-[#f7f8f8]">Ruled Out</div>
                <ul className="list-disc space-y-1 pl-4 text-[#8a8f98]">
                  {incident.ruled_out.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}
            {incident.unresolved.length > 0 && (
              <div className="linear-inset p-3 text-xs text-[#d0d6e0]">
                <div className="mb-1 font-medium text-[#f7f8f8]">Open Questions</div>
                <ul className="list-disc space-y-1 pl-4 text-[#8a8f98]">
                  {incident.unresolved.map((u, i) => (
                    <li key={i}>{u}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Human Control: Confirm / Correct / Reject Diagnosis + Ask Lory Copilot */}
        {incident.status !== 'investigating' && (
          <div className="mt-4 border-t border-[#23252a] pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-2 text-xs font-medium text-[#8a8f98]">Human Diagnosis Verification:</span>
              <button
                disabled={busy}
                onClick={() => onReviewDiagnosis('confirmed')}
                className="inline-flex items-center gap-1 rounded-[8px] bg-[#27a644] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2ebf4f] disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> Confirm Diagnosis
              </button>
              <button
                disabled={busy}
                onClick={() => setShowCorrectForm((v) => !v)}
                className="linear-btn-primary inline-flex items-center gap-1 px-3 py-1.5 text-xs disabled:opacity-50"
              >
                Correct Diagnosis
              </button>
              <button
                disabled={busy}
                onClick={() => onReviewDiagnosis('rejected', undefined, 'Rejected by on-call engineer')}
                className="inline-flex items-center gap-1 rounded-[8px] bg-rose-600/80 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
              >
                <XCircle className="h-3.5 w-3.5" /> Reject Diagnosis
              </button>
              {incident.pull_request?.live_forge && incident.pull_request?.url ? (
                <a
                  href={incident.pull_request.url}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-auto inline-flex items-center gap-1.5 rounded-[8px] border border-[#27a644]/40 bg-[#27a644]/15 px-3 py-1.5 text-xs font-medium text-[#7ce39c] hover:bg-[#27a644]/25"
                >
                  <GitPullRequest className="h-3.5 w-3.5" />
                  Live GitHub PR #{incident.pull_request.number}
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : (
                onSendGitHubPR && (
                  <button
                    disabled={busy}
                    onClick={() => onSendGitHubPR()}
                    className="ml-auto inline-flex items-center gap-1.5 rounded-[8px] border border-[#5e6ad2]/50 bg-[#5e6ad2]/15 px-3 py-1.5 text-xs font-medium text-[#c5cbff] hover:bg-[#5e6ad2]/25 disabled:opacity-50"
                  >
                    <GitPullRequest className="h-3.5 w-3.5" />
                    Send Live PR{githubRepo ? ` (${githubRepo})` : ' to GitHub'}
                  </button>
                )
              )}
            </div>
            {showCorrectForm && (
              <div className="mt-3 flex gap-2">
                <input
                  value={correctionText}
                  onChange={(e) => setCorrectionText(e.target.value)}
                  placeholder="Enter the true root cause determined by the operator..."
                  className="flex-1 rounded-[8px] border border-[#23252a] bg-[#010102] px-3 py-1.5 text-xs text-[#f7f8f8] focus:border-[#5e69d1] focus:outline-none"
                />
                <button
                  disabled={busy || !correctionText.trim()}
                  onClick={async () => {
                    await onReviewDiagnosis('corrected', correctionText);
                    setShowCorrectForm(false);
                  }}
                  className="linear-btn-primary px-3 py-1.5 text-xs disabled:opacity-50"
                >
                  Save Correction
                </button>
              </div>
            )}
            {/* Conversational Incident Copilot + Lory Inline Chat + Guided PR Workflow */}
            <div className="mt-4 rounded-[12px] border border-[#2a2d38] bg-[#0a0b0e] p-4">
              <div className="mb-3 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-[#f7f8f8]">
                  <span className="h-2 w-2 rounded-full bg-[#27a644]" />
                  Ask Lory · Fulcrum Incident Copilot
                </div>
                <span className="font-mono text-[10px] text-[#8a8f98]">
                  {githubRepo || 'shree1071/online-boutique-chaos'}
                </span>
              </div>

              <div className="space-y-3 text-xs">
                {/* Lory Card: mirrors ChatPage layout with Problem + Resolution + Tool calls + Fix PR prompt */}
                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-[#23252a] bg-[#0f1011]">
                    <FulcrumMark size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="font-medium text-[#f7f8f8]">Lory</span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#27a644]/15 px-2 py-0.5 text-[#27a644]">
                        <CircleCheck className="h-3 w-3" /> answered
                      </span>
                      <span className="font-mono text-[#62666d]">{incident.model || 'gemini-2.5-flash'}</span>
                      <button
                        type="button"
                        onClick={() => setShowTrace(true)}
                        className="ml-auto inline-flex items-center gap-1 rounded-[6px] border border-[#23252a] bg-[#0f1011] px-2 py-0.5 text-[10px] font-medium text-[#d0d6e0] hover:border-[#5e6ad2]"
                      >
                        <GitBranch className="h-3 w-3 text-[#828fff]" /> View trace
                      </button>
                      {incident.duration_ms != null && (
                        <span className="text-[#62666d]">{(incident.duration_ms / 1000).toFixed(1)}s</span>
                      )}
                    </div>
                    <div className="rounded-[12px] rounded-tl-[4px] border border-[#23252a] bg-[#0f1011] p-3.5 text-[#d0d6e0]">
                      <p className="leading-relaxed">
                        <strong className="text-[#f7f8f8]">Problem:</strong>{' '}
                        {incident.root_causes[0]?.summary || incident.title || incident.alert_name} (
                        {Math.round(incident.confidence * 100)}% confidence).
                      </p>
                      <p className="mt-1.5 leading-relaxed">
                        <strong className="text-[#7ce39c]">Resolution:</strong>{' '}
                        {incident.root_causes[0]?.suggested_action ||
                          'Revert the faulty configuration regression via GitHub PR and clear active Chaos Mesh faults.'}
                      </p>

                      {incident.steps.length > 0 && (
                        <div className="mt-3 border-t border-[#23252a] pt-2.5">
                          <div className="flex items-center gap-2 text-[11px] text-[#8a8f98]">
                            <Terminal className="h-3.5 w-3.5 text-[#5e6ad2]" />
                            <span>Tool calls</span>
                            <span className="font-mono text-[#d0d6e0]">{incident.steps.length}</span>
                          </div>
                          <ol className="mt-1.5 space-y-1">
                            {incident.steps.slice(0, 4).map((st) => {
                              const k = `init-${st.step}`;
                              const open = Boolean(openCopilotStep[k]);
                              return (
                                <li key={k} className="overflow-hidden rounded-[8px] border border-[#23252a] bg-[#040407]">
                                  <button
                                    type="button"
                                    onClick={() => setOpenCopilotStep((p) => ({ ...p, [k]: !p[k] }))}
                                    className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] hover:bg-[#141516]"
                                  >
                                    <span className="font-mono text-[#62666d]">#{st.step}</span>
                                    <span className="font-medium text-[#f7f8f8]">Executing {st.tool}</span>
                                    <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                                      Safe
                                    </span>
                                    <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${st.error ? 'bg-[#e5484d]/15 text-[#e5484d]' : 'bg-[#27a644]/15 text-[#27a644]'}`}>
                                      {st.error ? 'error' : 'ok'}
                                    </span>
                                    <span className="ml-auto font-mono text-[#62666d]">{st.duration_ms}ms</span>
                                    <ChevronDown className={`h-3 w-3 text-[#62666d] transition ${open ? 'rotate-180' : ''}`} />
                                  </button>
                                  {open && (
                                    <pre className="max-h-36 overflow-auto border-t border-[#23252a] bg-[#010102] p-2.5 text-[11px] text-[#9ca3af]">
                                      {st.error || st.output}
                                    </pre>
                                  )}
                                </li>
                              );
                            })}
                          </ol>
                        </div>
                      )}

                      {!hasLivePR && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#23252a] pt-3">
                          <span className="text-[#9ca3af]">
                            Would you like me to write the code fix and open a live GitHub PR?
                          </span>
                          {onSendGitHubPR && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void onSendGitHubPR()}
                              className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#5e6ad2] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#6e7ae2] disabled:opacity-50"
                            >
                              <GitPullRequest className="h-3.5 w-3.5" /> Yes — Write Fix &amp; Open PR
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Inline Lory Q&A messages alongside the PR card */}
                {visibleChat.map((m) =>
                  m.role === 'user' ? (
                    <div key={m.id} className="flex justify-end">
                      <div className="rounded-[12px] rounded-br-[3px] border border-[#5e6ad2]/40 bg-[#5e6ad2]/15 px-3.5 py-2 text-[#e8eaf2]">
                        {m.text}
                      </div>
                    </div>
                  ) : (
                    <div key={m.id} className="flex items-start gap-2.5">
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-[#23252a] bg-[#0f1011]">
                        <FulcrumMark size={18} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex items-center gap-2 text-[11px]">
                          <span className="font-medium text-[#f7f8f8]">Lory</span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#27a644]/15 px-2 py-0.5 text-[#27a644]">
                            <CircleCheck className="h-3 w-3" /> answered
                          </span>
                          {m.model && <span className="font-mono text-[#62666d]">{m.model}</span>}
                          {m.durationMs != null && <span className="ml-auto text-[#62666d]">{(m.durationMs / 1000).toFixed(1)}s</span>}
                        </div>
                        <div className="rounded-[12px] rounded-tl-[4px] border border-[#23252a] bg-[#0f1011] p-3 text-[#d0d6e0]">
                          <Markdown text={m.text} />
                          {m.steps && m.steps.length > 0 && (
                            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#23252a] pt-2 text-[10px] text-[#8a8f98]">
                              <Terminal className="h-3 w-3 text-[#5e6ad2]" />
                              <span>Tools:</span>
                              {m.steps.map((s) => (
                                <code key={s.step} className="rounded bg-[#040407] px-1.5 py-0.5 text-[#d0d6e0]">
                                  {s.tool} ({s.duration_ms}ms)
                                </code>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ),
                )}

                {copilotLoading && (
                  <div className="rounded-[10px] border border-[#23252a] bg-[#121318] px-3 py-2 text-[11px] text-[#8a8f98]">
                    Lory is analyzing logs, commits, and runbooks…
                  </div>
                )}

                {/* User said Yes + Real Live GitHub PR Link + Approve & Merge button */}
                {hasLivePR && incident.pull_request && (
                  <>
                    <div className="flex justify-end">
                      <div className="rounded-[10px] rounded-br-[3px] border border-[#5e6ad2]/40 bg-[#5e6ad2]/15 px-3 py-2 text-[#e8eaf2]">
                        Yes — write the fix and open a GitHub PR.
                      </div>
                    </div>
                    <div className="rounded-[10px] border border-[#27a644]/40 bg-[#0d1912] p-3 text-[#d0d6e0]">
                      <div className="font-semibold text-[#7ce39c]">
                        Fulcrum Bot · Pull Request #{incident.pull_request.number}{' '}
                        {incident.pull_request.state === 'merged' ? 'Merged' : 'Opened'}
                      </div>
                      <p className="mt-1 leading-relaxed">
                        {incident.pull_request.state === 'merged'
                          ? `PR #${incident.pull_request.number} has been approved and merged! Chaos Mesh experiments were cleared and Online Boutique (http://127.0.0.1:3000) has been restored.`
                          : `I wrote the config & hardening fix plus OKF postmortem and opened PR #${incident.pull_request.number} on GitHub:`}
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <a
                          href={incident.pull_request.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-[7px] border border-[#27a644]/50 bg-[#13261a] px-3 py-1.5 font-mono text-[11px] text-[#8be9a8] hover:bg-[#1a3323]"
                        >
                          {incident.pull_request.url}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                        {incident.pull_request.state !== 'merged' && onMergePR && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void onMergePR(incident.pull_request!.number)}
                            className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#27a644] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2ebf4f] disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Approve &amp; Merge PR #{incident.pull_request.number} → Restore App
                          </button>
                        )}
                        {incident.pull_request.state === 'merged' && (
                          <a
                            href="http://127.0.0.1:3000"
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#27a644] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2ebf4f]"
                          >
                            Open Online Boutique (:3000) <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {(onFollowUp || onSendGitHubPR) && (
                <div className="mt-3 flex gap-2">
                  <input
                    value={followUpText}
                    onChange={(e) => setFollowUpText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleCopilotSubmit();
                    }}
                    placeholder='Ask Lory about the fault/fix, or type "yes" to open the GitHub PR...'
                    className="flex-1 rounded-[8px] border border-[#23252a] bg-[#010102] px-3 py-1.5 text-xs text-[#f7f8f8] focus:border-[#5e69d1] focus:outline-none"
                  />
                  <button
                    disabled={busy || copilotLoading || !followUpText.trim()}
                    onClick={() => void handleCopilotSubmit()}
                    className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-50"
                  >
                    {copilotLoading ? 'Thinking…' : 'Send'}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Human-Gated Proposed System Changes */}
      {incident.actions.length > 0 && (
        <div className="linear-panel p-5">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[#5e6ad2]" />
            <h3 className="text-sm font-medium text-[#f7f8f8]">
              Guarded Remediation Actions (Fail-Closed · Explicit Human Approval Required)
            </h3>
          </div>
          <div className="mt-3 space-y-3">
            {incident.actions.map((act) => (
              <div key={act.id} className="linear-inset p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <code className="rounded-[6px] border border-[#23252a] bg-[#0f1011] px-2 py-0.5 text-xs font-medium text-[#828fff]">
                        {act.op}
                      </code>
                      <span className="text-xs text-[#8a8f98]">
                        Target: <code className="text-[#d0d6e0]">{act.target}</code> · reversible={String(act.reversible)} · blast_radius={act.blast_radius}
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm font-medium text-[#f7f8f8]">{act.description}</p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium uppercase ${
                      act.status === 'executed'
                        ? 'bg-[#27a644]/15 text-[#27a644]'
                        : act.status === 'blocked'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-[#18191a] text-[#d0d6e0]'
                    }`}
                  >
                    {act.status}
                  </span>
                </div>

                {act.dry_run_preview && (
                  <pre className="mt-3 whitespace-pre-wrap rounded-[8px] border border-[#23252a] bg-[#0f1011] p-3 text-xs text-[#d0d6e0]">
                    {act.dry_run_preview}
                  </pre>
                )}

                {act.result_url && (
                  <div className="mt-2 text-xs text-[#27a644]">
                    Executed result: <code>{act.result_url}</code>
                  </div>
                )}
                {act.decision_reason && act.status === 'executed' && (
                  <div className="mt-2 rounded-[6px] border border-[#27a644]/30 bg-[#27a644]/10 px-2.5 py-1.5 text-xs text-[#7ce39c]">
                    {act.decision_reason}
                  </div>
                )}

                {act.status === 'pending' && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      disabled={busy}
                      onClick={() => onDryRunAction(act.id)}
                      className="linear-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs"
                    >
                      <Eye className="h-3.5 w-3.5" /> Refresh Dry-Run
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => onApproveAction(act.id)}
                      className="inline-flex items-center gap-1 rounded-[8px] bg-[#27a644] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2ebf4f]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Approve &amp; Execute
                    </button>
                    <input
                      value={blockReason}
                      onChange={(e) => setBlockReason(e.target.value)}
                      className="rounded-[8px] border border-[#23252a] bg-[#010102] px-2.5 py-1.5 text-xs text-[#d0d6e0] focus:border-[#5e69d1] focus:outline-none"
                      placeholder="Block reason..."
                    />
                    <button
                      disabled={busy}
                      onClick={() => onRejectAction(act.id, blockReason)}
                      className="inline-flex items-center gap-1 rounded-[8px] bg-rose-600/80 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500"
                    >
                      <ShieldAlert className="h-3.5 w-3.5" /> Block Action
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ReAct Tool Execution Trace */}
      <div className="linear-panel p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[#5e6ad2]" />
            <h3 className="text-sm font-medium text-[#f7f8f8]">
              Evidence Gathering Trace ({incident.steps.length} tool calls)
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setShowTrace(true)}
            className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <GitBranch className="h-3.5 w-3.5 text-[#828fff]" /> View Trace
          </button>
        </div>
        {incident.steps.length === 0 ? (
          <p className="text-xs text-[#8a8f98]">
            {incident.recalled
              ? 'Skipped full ReAct loop via Instant Recall (verified directly against catalog entry).'
              : 'Waiting for tool calls...'}
          </p>
        ) : (
          <div className="space-y-2">
            {incident.steps.map((st, idx) => {
              const open = !!expandedSteps[idx];
              const evId = st.evidence_id || `EV-${String(st.step).padStart(3, '0')}`;
              const sourceState = st.error
                ? 'ERROR'
                : !st.output || st.output.includes('(no records returned)')
                  ? 'EMPTY'
                  : 'OK';
              return (
                <div
                  key={idx}
                  id={`ev-${evId}`}
                  className={`linear-inset overflow-hidden transition ${
                    highlightedEv === evId ? 'ring-1 ring-[#5e6ad2]' : ''
                  }`}
                >
                  <button
                    onClick={() => toggleStep(idx)}
                    className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs hover:bg-[#18191a]"
                  >
                    <div className="flex items-center gap-2">
                      {open ? <ChevronDown className="h-3.5 w-3.5 text-[#8a8f98]" /> : <ChevronRight className="h-3.5 w-3.5 text-[#8a8f98]" />}
                      <span className="rounded-[4px] border border-[#23252a] bg-[#0f1011] px-1.5 py-0.5 font-mono text-[11px] text-[#8a8f98]">
                        Step {st.step}
                      </span>
                      <span className="rounded-[4px] border border-[#5e6ad2]/40 bg-[#5e6ad2]/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#828fff]">
                        {evId}
                      </span>
                      <span
                        className={`rounded-[4px] px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                          sourceState === 'ERROR'
                            ? 'bg-rose-500/15 text-rose-300'
                            : sourceState === 'EMPTY'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-[#27a644]/15 text-[#7ce39c]'
                        }`}
                      >
                        {sourceState}
                      </span>
                      <code className="font-medium text-[#828fff]">{st.tool}</code>
                      <span className="max-w-xs truncate text-[#8a8f98]">{st.args}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void copyEvidenceId(st.evidence_id || `EV-${String(st.step).padStart(3, '0')}`);
                        }}
                        title="Copy evidence ID"
                        className="inline-flex items-center gap-1 rounded-[4px] border border-[#23252a] bg-[#0f1011] px-1.5 py-0.5 text-[10px] text-[#8a8f98] transition hover:border-[#34343a] hover:text-[#f7f8f8]"
                      >
                        {copiedId === (st.evidence_id || `EV-${String(st.step).padStart(3, '0')}`) ? (
                          <Check className="h-3 w-3 text-[#27a644]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {copiedId === (st.evidence_id || `EV-${String(st.step).padStart(3, '0')}`) ? 'copied' : 'cite'}
                      </button>
                      <span className="text-[11px] text-[#62666d]">{st.duration_ms} ms</span>
                    </div>
                  </button>
                  {open && (
                    <pre className="max-h-56 overflow-auto border-t border-[#23252a] bg-[#010102] p-3 text-xs leading-relaxed text-[#d0d6e0]">
                      {st.output}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <TraceInspectorModal
        open={showTrace}
        title={incident.title || incident.alert_name}
        model={incident.model}
        statusLabel={incident.status}
        items={toolEventsToTraceItems(incident.steps, incident.model, {
          alertName: incident.alert_name,
          summary: incident.root_causes[0]?.summary,
          totalMs: incident.duration_ms,
        })}
        onClose={() => setShowTrace(false)}
      />
    </div>
  );
}
