import { useCallback, useEffect, useState } from 'react';
import { Box, ExternalLink, Play, Plus, RefreshCw, RotateCcw, Search, Terminal, X, Zap } from 'lucide-react';
import { api } from '../api';
import type { BoutiqueChaosStatus, IncidentRecord, ScenarioSpec } from '../types';

interface Props {
  scenarios: ScenarioSpec[];
  onTriggerScenario: (req: {
    scenario_id?: string;
    alert_name?: string;
    namespace?: string;
    workload?: string;
    severity?: string;
    prompt?: string;
    inject_missing_logs?: boolean;
    simulate_429?: boolean;
  }) => Promise<void>;
  onDockerIncident?: (inc: IncidentRecord) => void;
  onRefresh: () => Promise<void>;
  busy: boolean;
}

export function FaultSuitePage({ scenarios, onTriggerScenario, onDockerIncident, onRefresh, busy }: Props) {
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [injectMissingLogs, setInjectMissingLogs] = useState(false);
  const [simulate429, setSimulate429] = useState(false);
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [chaosStatus, setChaosStatus] = useState<BoutiqueChaosStatus | null>(null);
  const [selectedExpId, setSelectedExpId] = useState<string>('pod-kill');
  const [dockerBusy, setDockerBusy] = useState(false);
  const [dockerNote, setDockerNote] = useState<string | null>(null);

  const loadChaosStatus = useCallback(async () => {
    try {
      const st = await api.getChaosStatus();
      setChaosStatus(st);
    } catch {
      /* static cloud fallback or unreachable backend */
    }
  }, []);

  useEffect(() => {
    void loadChaosStatus();
    const id = setInterval(() => void loadChaosStatus(), 4000);
    return () => clearInterval(id);
  }, [loadChaosStatus]);

  const handleChaosFault = async (fault: string) => {
    setDockerBusy(true);
    setDockerNote(null);
    try {
      const res = await api.injectChaosFault(fault, fault !== 'recover');
      setChaosStatus(res.chaos);
      if (res.trigger_error) {
        setDockerNote(`Fault applied, but the incident could not be started: ${res.trigger_error}`);
      } else if (res.incident) {
        if (onDockerIncident) {
          onDockerIncident(res.incident);
        } else {
          setDockerNote(`Incident ${res.incident.id} started, but the incident view is unavailable.`);
        }
      } else if (fault !== 'recover') {
        setDockerNote('Fault applied, but the server did not return an incident. Refresh and check the backend status.');
      } else {
        setDockerNote(`Cleared all Chaos Mesh experiments in namespace ${res.chaos?.namespace || 'boutique'}`);
      }
      await onRefresh();
    } catch (err) {
      setDockerNote(err instanceof Error ? err.message : 'Chaos Mesh request failed');
    } finally {
      setDockerBusy(false);
    }
  };

  const [customAlert, setCustomAlert] = useState('CheckoutLatencySpike');
  const [customNs, setCustomNs] = useState('boutique');
  const [customWorkload, setCustomWorkload] = useState('checkoutservice');
  const [customPrompt, setCustomPrompt] = useState('');

  const categories = ['all', 'gitops-change', 'network-policy', 'resource-saturation', 'dependency-outage', 'resilience'];

  const filtered = scenarios.filter((s) => {
    const matchesCat = catFilter === 'all' || s.category === catFilter;
    const q = query.trim().toLowerCase();
    const matchesQuery =
      !q ||
      s.id.toLowerCase().includes(q) ||
      s.name.toLowerCase().includes(q) ||
      s.workload.toLowerCase().includes(q) ||
      s.namespace.toLowerCase().includes(q);
    return matchesCat && matchesQuery;
  });

  return (
    <div className="space-y-6">
      {/* Header matching Linear schedule/control view */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
            03 · Fault Injection
          </div>
          <h1 className="mt-1 text-[28px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#f7f8f8]">
            Fault Suite
          </h1>
          <p className="mt-1 text-sm text-[#8a8f98]">
            Reproducible microservices fault-injection scenarios. Each run launches a change-aware investigation.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => onRefresh()}
            className="linear-btn-secondary inline-flex items-center gap-2 px-3.5 py-2 text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#8a8f98]" />
            Refresh
          </button>
          <button
            onClick={() => setShowCustomModal(true)}
            className="linear-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            New Custom Alert
          </button>
        </div>
      </div>

      {/* Live Online Boutique + Chaos Mesh Control Plane */}
      <div className="linear-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Box className="h-4 w-4 text-[#828fff]" />
              <h2 className="text-sm font-semibold text-[#f7f8f8]">
                Online Boutique (microservices-demo) · Chaos Mesh Control
              </h2>
              {chaosStatus && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    chaosStatus.healthy
                      ? 'bg-[#27a644]/15 text-[#27a644]'
                      : 'bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {chaosStatus.healthy
                    ? `9 Services Healthy (${chaosStatus.total_rps.toFixed(1)} req/s)`
                    : `${chaosStatus.active_kind || 'Chaos'}: ${chaosStatus.active_fault} (origin: ${chaosStatus.origin_service || chaosStatus.target_service})`}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[#8a8f98]">
              Google Cloud Online Boutique paired with <code className="text-[#828fff]">chaos-mesh.org/v1alpha1</code> experiments. Faults trigger Gemini RCA, Slack alerts, and GitHub fix PRs.
            </p>
          </div>
          <a
            href={`https://github.com/${chaosStatus?.repo || 'shree1071/online-boutique-chaos'}`}
            target="_blank"
            rel="noreferrer"
            className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            {chaosStatus?.repo || 'shree1071/online-boutique-chaos'} <ExternalLink className="h-3 w-3" />
          </a>
        </div>

        {/* Chaos Mesh Experiment Cards */}
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(chaosStatus?.experiments ?? []).map((exp) => {
            const isActive = chaosStatus?.active_fault === exp.id;
            const isSelected = selectedExpId === exp.id;
            return (
              <div
                key={exp.id}
                onClick={() => setSelectedExpId(exp.id)}
                className={`cursor-pointer rounded-[10px] border p-3.5 transition ${
                  isActive
                    ? 'border-rose-500/80 bg-[#190d0e]'
                    : isSelected
                      ? 'border-[#5e6ad2]/70 bg-[#12131a]'
                      : 'border-[#23252a] bg-[#0c0d0f] hover:border-[#373a44]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded bg-[#1a1c24] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#828fff]">
                    {exp.kind}
                  </span>
                  <span className="font-mono text-[10px] text-[#8a8f98]">{exp.target}</span>
                </div>
                <div className="mt-2 text-xs font-semibold text-[#f7f8f8]">{exp.name}</div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#8a8f98]">{exp.summary}</p>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10px] text-[#62666d]">{exp.manifest}</span>
                  <button
                    disabled={dockerBusy || busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleChaosFault(exp.id);
                    }}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-[6px] px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                      isActive
                        ? 'bg-rose-600 text-white'
                        : 'border border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                    }`}
                  >
                    <Zap className="h-3 w-3" /> {isActive ? 'Active' : 'Inject + RCA'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Active CRD YAML snippet & Recovery button */}
        <div className="mt-4 flex flex-col gap-3 rounded-[10px] border border-[#1f2128] bg-[#08090b] p-3.5 lg:flex-row lg:items-center lg:justify-between">
          <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-[#9ca3af]">
            {(chaosStatus?.experiments ?? []).find((x) => x.id === selectedExpId)?.crd_snippet ||
              'apiVersion: chaos-mesh.org/v1alpha1\nkind: PodChaos\nmetadata:\n  name: online-boutique-payment-pod-kill\n  namespace: boutique'}
          </pre>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              disabled={dockerBusy || busy}
              onClick={() => void handleChaosFault('recover')}
              className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5 text-[#27a644]" /> Recover All Chaos Mesh Faults
            </button>
            {dockerNote && <span className="text-xs text-[#d0d6e0]">{dockerNote}</span>}
          </div>
        </div>
      </div>

      {/* Filter & Chaos Toggles Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#62666d]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search scenarios..."
              className="w-64 rounded-[8px] border border-[#23252a] bg-[#0f1011] py-2 pl-9 pr-3 text-xs text-[#f7f8f8] placeholder:text-[#62666d] focus:border-[#5e69d1] focus:outline-none"
            />
          </div>
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="rounded-[8px] border border-[#23252a] bg-[#0f1011] px-3 py-2 text-xs text-[#d0d6e0] focus:border-[#5e69d1] focus:outline-none"
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c === 'all' ? 'All categories' : c}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-[#d0d6e0]">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={injectMissingLogs}
              onChange={(e) => setInjectMissingLogs(e.target.checked)}
              className="rounded border-[#34343a] bg-[#141516] accent-[#5e6ad2]"
            />
            Inject Logs 503 gap
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={simulate429}
              onChange={(e) => setSimulate429(e.target.checked)}
              className="rounded border-[#34343a] bg-[#141516] accent-[#5e6ad2]"
            />
            Inject Gemini 429 retry
          </label>
        </div>
      </div>

      {/* Table */}
      <div className="linear-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#23252a] text-[11px] font-medium text-[#8a8f98]">
              <tr>
                <th className="px-5 py-3.5">Scenario</th>
                <th className="px-5 py-3.5">Category</th>
                <th className="px-5 py-3.5">Target Workload</th>
                <th className="px-5 py-3.5">Severity</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5 text-right">Inject &amp; Run</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#23252a]">
              {filtered.map((s) => (
                <tr key={s.id} className="transition hover:bg-[#141516]">
                  <td className="px-5 py-4">
                    <div className="font-medium text-[#828fff]">{s.id}</div>
                    <div className="mt-0.5 text-xs text-[#d0d6e0]">{s.name}</div>
                    <div className="mt-1 flex items-center gap-1 font-mono text-[10px] text-[#62666d]">
                      <Terminal className="h-3 w-3 shrink-0" />
                      <span className="max-w-md truncate">{s.fault_injection_cmd}</span>
                    </div>
                  </td>
                  <td className="px-5 py-4">
                    <span className="rounded-[6px] border border-[#23252a] bg-[#141516] px-2 py-1 font-mono text-[11px] text-[#d0d6e0]">
                      {s.category}
                    </span>
                  </td>
                  <td className="px-5 py-4 font-mono text-[#d0d6e0]">
                    {s.namespace}/{s.workload}
                  </td>
                  <td className="px-5 py-4">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        s.severity === 'critical'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-[#18191a] text-[#d0d6e0]'
                      }`}
                    >
                      {s.severity}
                    </span>
                  </td>
                  <td className="px-5 py-4">
                    <span className="rounded-full bg-[#27a644]/15 px-2.5 py-0.5 text-[11px] font-medium text-[#27a644]">
                      Ready
                    </span>
                  </td>
                  <td className="px-5 py-4 text-right">
                    <button
                      disabled={busy}
                      onClick={() =>
                        onTriggerScenario({
                          scenario_id: s.id,
                          inject_missing_logs: injectMissingLogs,
                          simulate_429: simulate429,
                        })
                      }
                      className="linear-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-50"
                    >
                      <Play className="h-3 w-3" />
                      Run
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Custom Alert Modal */}
      {showCustomModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="linear-panel w-full max-w-lg p-6">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold tracking-[-0.015em] text-[#f7f8f8]">Submit Custom Alert</h3>
              <button onClick={() => setShowCustomModal(false)} className="text-[#8a8f98] hover:text-[#f7f8f8]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-xs">
              <div className="grid gap-3 sm:grid-cols-3">
                <input
                  value={customAlert}
                  onChange={(e) => setCustomAlert(e.target.value)}
                  placeholder="Alert Name"
                  className="rounded-[8px] border border-[#23252a] bg-[#010102] px-3 py-2 text-[#f7f8f8] focus:border-[#5e69d1] focus:outline-none"
                />
                <input
                  value={customNs}
                  onChange={(e) => setCustomNs(e.target.value)}
                  placeholder="Namespace"
                  className="rounded-[8px] border border-[#23252a] bg-[#010102] px-3 py-2 text-[#f7f8f8] focus:border-[#5e69d1] focus:outline-none"
                />
                <input
                  value={customWorkload}
                  onChange={(e) => setCustomWorkload(e.target.value)}
                  placeholder="Workload"
                  className="rounded-[8px] border border-[#23252a] bg-[#010102] px-3 py-2 text-[#f7f8f8] focus:border-[#5e69d1] focus:outline-none"
                />
              </div>
              <textarea
                rows={4}
                value={customPrompt}
                onChange={(e) => setCustomPrompt(e.target.value)}
                placeholder="Describe the incident symptom or paste Alertmanager payload..."
                className="w-full rounded-[8px] border border-[#23252a] bg-[#010102] p-3 text-[#f7f8f8] focus:border-[#5e69d1] focus:outline-none"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setShowCustomModal(false)}
                className="linear-btn-secondary px-3.5 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                disabled={busy || !customPrompt.trim()}
                onClick={async () => {
                  await onTriggerScenario({
                    alert_name: customAlert,
                    namespace: customNs,
                    workload: customWorkload,
                    severity: 'critical',
                    prompt: customPrompt,
                    inject_missing_logs: injectMissingLogs,
                    simulate_429: simulate429,
                  });
                  setShowCustomModal(false);
                }}
                className="linear-btn-primary px-4 py-2 text-xs disabled:opacity-50"
              >
                Trigger Investigation
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
