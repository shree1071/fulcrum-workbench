import { PixelIcon } from './PixelIcon';
import { LoryScene } from './LoryWelcome';
import './landing.css';
import { GraphHero } from './GraphHero';
import { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, Check, Copy, Menu, Play, Terminal, X, ArrowUpRight } from 'lucide-react';
import { IncidentStory } from './IncidentStory';
import { PixelSkyline } from './PixelSkyline';
import type { ConnectorView, EvalCompareReport, IncidentRecord, MCPServerView, SystemState } from '../types';
import { FulcrumMascotIcon } from './FulcrumMascot';

export type WorkbenchTargetPage = import('../routes').Destination;

interface Props {
  visitor?: { signedIn: boolean; explore: () => void };
  state: SystemState | null;
  incidents: IncidentRecord[];
  connectors: ConnectorView[];
  mcpServers: MCPServerView[];
  evalReport: EvalCompareReport | null;
  busy: boolean;
  onQuickConnect: (body: {
    id: string;
    connected: boolean;
    endpoint?: string;
    account_label?: string;
  }) => Promise<void>;
  onOpenWizard: () => void;
  onEnterWorkbench: (targetPage?: WorkbenchTargetPage, focusConnectorId?: string) => void;
}

const publicConnectors: ConnectorView[] = [
  ['github', 'GitHub', 'github.svg'],
  ['grafana', 'Grafana', 'grafana.svg'],
  ['kubectl', 'Kubernetes', 'kubernetes.svg'],
  ['slack', 'Slack', 'slack.png'],
  ['datadog', 'Datadog', 'datadog.svg'],
  ['pagerduty', 'PagerDuty', 'pagerduty.svg'],
  ['gcp', 'Google Cloud', 'gcp.svg'],
  ['gemini', 'Gemini', 'google.svg'],
].map(([id, label, file]) => ({
  id,
  name: label,
  icon_path: '/logos/' + file,
  category: 'Integrations',
  status: 'ready',
  detail: '',
  config_hint: '',
}));

export function PublicHome() {
  const [signedIn, setSignedIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const check = () => {
      void fetch('/account/status')
        .then((r) => r.json())
        .then((s) => setSignedIn(s.signedIn === true))
        .catch(() => {});
    };
    check();
    window.addEventListener('pageshow', check);
    return () => window.removeEventListener('pageshow', check);
  }, []);
  function enter(target: WorkbenchTargetPage = 'dashboard', connector?: string) {
    const params = new URLSearchParams({ workspace: target });
    if (target === 'slack_prs') params.set('tab', 'slack');
    if (connector) params.set('connector', connector);
    location.assign('/?' + params);
  }
  async function explore() {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/account/demo', { method: 'POST' });
      if (!r.ok) throw Error();
      enter();
    } catch {
      setBusy(false);
      setError('Could not open the demo. Please try again.');
    }
  }
  return (
    <>
      <LandingPage
        visitor={{ signedIn, explore }}
        state={null}
        incidents={[]}
        connectors={publicConnectors}
        mcpServers={[]}
        evalReport={null}
        busy={busy}
        onEnterWorkbench={enter}
        onOpenWizard={() => enter('mcp')}
        onQuickConnect={async ({ id }) => enter('mcp', id)}
      />
      {error && (
        <p
          role="alert"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 rounded-xl bg-zinc-800 p-4 text-sm text-white"
        >
          {error}
        </p>
      )}
    </>
  );
}

export function LandingPage({
  visitor,
  connectors,
  evalReport,
  busy,
  onQuickConnect,
  onOpenWizard,
  onEnterWorkbench,
}: Props) {
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [quickTarget, setQuickTarget] = useState<ConnectorView | null>(null);
  const [quickAccount, setQuickAccount] = useState('production');
  const [quickEndpoint, setQuickEndpoint] = useState('');
  const [menu, showMenu] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') showMenu(false);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menu]);
  const installCmd = 'fulcrum workbench --addr 127.0.0.1:8083';
  const connMap = new Map(connectors.map((c) => [c.id, c]));
  const logoConnectors = connectors.filter((c) => Boolean(c.icon_path));
  const handleCopy = async () => {
    await navigator.clipboard.writeText(installCmd);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1600);
  };

  const openQuickModal = (id: string) => {
    if (visitor) return onEnterWorkbench('mcp', id);
    const found = connMap.get(id);
    if (!found) {
      onEnterWorkbench('mcp');
      return;
    }
    setQuickTarget(found);
    setQuickAccount(found.account_label || 'production');
    setQuickEndpoint(found.endpoint || '');
  };

  return (
    <div className="fulcrum-home min-h-screen text-[#f7f8f8]">
      <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-[#0a0913]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1140px] items-center justify-between px-4 sm:px-6">
          <a className="flex items-center gap-2.5 text-xl font-semibold tracking-tight" href="#home">
            <FulcrumMascotIcon size={29} trackMouse />
            Fulcrum
          </a>
          <nav id="home-nav" className="night-nav" data-open={menu} onClick={() => showMenu(false)}>
            <a href="#service-map">Live checks</a>
            <a href="#live-proof">Incident walkthrough</a>
            <a href="#connectors">Connectors</a>
            <a href="#github-pr">GitHub PRs</a>
            <a href="#learning">Learning loop</a>
          </nav>
          <div className="flex items-center gap-2">
            {visitor ? (
              <button onClick={() => onEnterWorkbench('dashboard')} className="home-login">
                {visitor.signedIn ? 'Open workspace' : 'Sign in'}
                <ArrowRight size={15} />
              </button>
            ) : (
              <>
                <button
                  onClick={() => onEnterWorkbench('docs')}
                  className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
                >
                  <BookOpen className="h-3.5 w-3.5 text-[#828fff]" />
                  Docs
                </button>
                <button
                  onClick={onOpenWizard}
                  className="linear-btn-secondary hidden px-3 py-1.5 text-xs sm:inline-flex"
                >
                  Setup Wizard
                </button>
                <button
                  onClick={() => onEnterWorkbench('investigations')}
                  className="linear-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
                >
                  Open Workbench
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </>
            )}
            <button
              type="button"
              aria-controls="home-nav"
              aria-expanded={menu}
              aria-label={menu ? 'Close navigation' : 'Open navigation'}
              onClick={() => showMenu(!menu)}
              className="p-2 lg:hidden"
            >
              {menu ? <X size={19} /> : <Menu size={19} />}
            </button>
          </div>
        </div>
      </header>

      <section id="home" className="home-hero">
        <div className="home-caption">
          <h1>
            Meet <em>Lory</em>, <span>your AI SRE.</span>
          </h1>
          <p>
            Trace an outage from the first alert to the code that changed. Lory connects your service map,
            telemetry and Git history, then drafts a fix for you to review.
          </p>
          <div className="home-actions">
            <button
              disabled={busy}
              onClick={visitor && !visitor.signedIn ? visitor.explore : () => onEnterWorkbench('dashboard')}
            >
              {busy ? 'Opening…' : visitor && !visitor.signedIn ? 'Explore demo' : 'Ask Lory'}{' '}
              <ArrowRight size={17} />
            </button>
            <a href="#service-map">
              <Play size={14} fill="currentColor" />
              See how it works
            </a>
          </div>
        </div>
        <LoryScene wide />
      </section>
      <main className="night-main">
        <GraphHero open={() => onEnterWorkbench('graph')} chat={() => onEnterWorkbench('dashboard')} />
        {!visitor && (
          <div className="mt-6 flex flex-wrap justify-center gap-4">
            <button
              className="linear-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-xs"
              onClick={handleCopy}
            >
              <Terminal size={14} />
              {installCmd}
              {copiedCmd ? <Check size={14} /> : <Copy size={14} />}
            </button>
            <button
              className="inline-flex items-center gap-2 text-xs text-indigo-300"
              onClick={() => onEnterWorkbench('faults')}
            >
              <Play size={14} />
              Open Fault Suite
            </button>
          </div>
        )}

        <IncidentStory open={() => onEnterWorkbench('slack_prs')} />
        <section id="github-pr" className="night-section fix-layout">
          <div>
            <span className="night-tag">03 / GitHub pull requests</span>
            <h2>
              Review the fix <em>in GitHub.</em>
            </h2>
            <p>
              Lory turns investigation findings into a pull request. Review the exact changes, leave feedback
              and decide when to merge.
            </p>
            <a
              className="night-link"
              href="https://github.com/shree1071/online-boutique-chaos/pull/6"
              target="_blank"
              rel="noreferrer"
            >
              View PR #6 on GitHub <ArrowUpRight size={16} />
            </a>
          </div>
          <div className="fix-window">
            <div className="fix-repo">
              <img src="/logos/github-white.png" width="23" height="23" alt="" />
              shree1071 / online-boutique-chaos
            </div>
            <h3>
              Restore the payment signing profile <span>#6</span>
            </h3>
            <div className="fix-state">
              <b>Merged</b> 2 files changed <span className="case-green">+21</span>
              <span className="case-red">−13</span>
            </div>
            <div className="case-code">
              <small>src/paymentservice/payment-config.json · excerpt</small>
              <code className="case-red">− "signingProfile": "v9-missing",</code>
              <code className="case-red">− "circuitBreakerEnabled": false,</code>
              <code className="case-green">+ "signingProfile": "v2-prod",</code>
              <code className="case-green">+ "circuitBreakerEnabled": true,</code>
            </div>
            <a
              className="night-link"
              href="https://github.com/shree1071/online-boutique-chaos/pull/6/files"
              target="_blank"
              rel="noreferrer"
            >
              See all changes <ArrowUpRight size={15} />
            </a>
          </div>
        </section>
        <section id="connectors" className="night-section tool-layout">
          <div>
            <span className="night-tag">04 / Connectors</span>
            <h2>
              Bring your <em>own tools.</em>
            </h2>
            <p>
              Start with a GitHub repository or local folder. Connect Grafana and Prometheus for metrics,
              Kubernetes for workload health and Slack for the incident thread.
            </p>
            <button className="night-link" onClick={() => onEnterWorkbench('mcp')}>
              Browse connectors <ArrowRight size={16} />
            </button>
          </div>
          <div className="tool-board">
            {logoConnectors.slice(0, 8).map((c) => (
              <button key={c.id} onClick={() => openQuickModal(c.id)} title={c.name}>
                <span>
                  <img width="25" height="25" src={c.icon_path} alt="" />
                </span>
                {c.name}
                {c.status === 'connected' ? <Check size={14} color="#8deac0" /> : <ArrowUpRight size={15} />}
              </button>
            ))}
          </div>
        </section>
        <div className="night-duo">
          <section id="security">
            <PixelIcon name="shield" />
            <span className="night-tag">05 / Change review</span>
            <h2>
              You decide <em>what ships.</em>
            </h2>
            <p>
              Check which tools Lory called, inspect the supporting evidence and review the proposed diff. You
              can reject a diagnosis or ask for another check before merging.
            </p>
            <button className="night-link" onClick={() => onEnterWorkbench('policies')}>
              Review policies <ArrowRight size={16} />
            </button>
          </section>
          <section id="learning">
            <PixelIcon name="catalog" />
            <span className="night-tag">06 / Learning loop</span>
            <h2>
              Remember <em>the fix.</em>
            </h2>
            <p>
              Save the reviewed solution in a runbook. When a similar alert arrives, Lory checks what worked
              last time against the latest evidence.
            </p>
            <button className="night-link" onClick={() => onEnterWorkbench('runbooks')}>
              Explore runbooks <ArrowRight size={16} />
            </button>
          </section>
        </div>
        {evalReport && evalReport.total_scenarios > 0 && (
          <div id="benchmarks" className="night-results">
            <span>Latest evaluation · {evalReport.total_scenarios} scenarios</span>
            <span>
              Fulcrum {Math.round(evalReport.fulcrum_accuracy * 100)}% · Raw logs{' '}
              {Math.round(evalReport.baseline_accuracy * 100)}% accuracy
            </span>
            <button className="night-link" onClick={() => onEnterWorkbench('eval')}>
              View benchmarks <ArrowRight size={15} />
            </button>
          </div>
        )}
      </main>
      <section className="night-end">
        <div className="night-section">
          <h2>
            Take the next shift <em>with Lory.</em>
          </h2>
          <div className="home-actions">
            <button
              disabled={busy}
              onClick={
                visitor && !visitor.signedIn ? visitor.explore : () => onEnterWorkbench('investigations')
              }
            >
              {busy ? 'Opening…' : visitor && !visitor.signedIn ? 'Try the sandbox' : 'Open incidents'}{' '}
              <ArrowRight size={16} />
            </button>
            <button className="night-secondary" onClick={() => onEnterWorkbench('docs')}>
              Read the docs <BookOpen size={16} />
            </button>
          </div>
        </div>
        <PixelSkyline wide />
      </section>
      <footer className="night-footer">
        <a href="#home">
          <FulcrumMascotIcon size={25} trackMouse /> Fulcrum
        </a>
        <button onClick={() => onEnterWorkbench('eval')}>Benchmarks</button>
        <button onClick={() => onEnterWorkbench('docs')}>Documentation</button>
        <a href="#home">Back to top ↑</a>
      </footer>

      {/* Quick Configure Modal */}
      {quickTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="linear-panel w-full max-w-md p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                {quickTarget.icon_path && (
                  <div className="flex h-10 w-10 items-center justify-center rounded-[8px] bg-white p-1.5">
                    <img
                      src={quickTarget.icon_path}
                      alt={quickTarget.name}
                      className="h-full w-full object-contain"
                    />
                  </div>
                )}
                <div>
                  <h3 className="text-sm font-semibold text-[#f7f8f8]">{quickTarget.name}</h3>
                  <div className="text-[11px] text-[#8a8f98]">{quickTarget.category}</div>
                </div>
              </div>
              <button onClick={() => setQuickTarget(null)} className="text-[#8a8f98] hover:text-[#f7f8f8]">
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 text-xs text-[#8a8f98]">{quickTarget.detail}</p>

            <div className="mt-4 space-y-2.5 text-xs">
              <input
                value={quickAccount}
                onChange={(e) => setQuickAccount(e.target.value)}
                placeholder="Environment label (e.g. production)"
                className="w-full rounded-[8px] border border-[#23252a] bg-[#010102] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
              />
              <input
                value={quickEndpoint}
                onChange={(e) => setQuickEndpoint(e.target.value)}
                placeholder="Optional endpoint / webhook URL"
                className="w-full rounded-[8px] border border-[#23252a] bg-[#010102] px-3 py-2 text-[#f7f8f8] focus:border-[#5e6ad2] focus:outline-none"
              />
            </div>

            <div className="mt-5 flex items-center justify-between gap-2">
              <button
                onClick={() => {
                  const id = quickTarget.id;
                  setQuickTarget(null);
                  onEnterWorkbench('mcp', id);
                }}
                className="text-xs text-[#8a8f98] hover:text-[#f7f8f8]"
              >
                Open in Workbench →
              </button>
              <div className="flex gap-2">
                {quickTarget.status === 'connected' && (
                  <button
                    disabled={busy}
                    onClick={async () => {
                      await onQuickConnect({ id: quickTarget.id, connected: false });
                      setQuickTarget(null);
                    }}
                    className="rounded-[8px] border border-rose-500/40 px-3 py-1.5 text-xs text-rose-300"
                  >
                    Disconnect
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={async () => {
                    await onQuickConnect({
                      id: quickTarget.id,
                      connected: true,
                      account_label: quickAccount,
                      endpoint: quickEndpoint,
                    });
                    setQuickTarget(null);
                  }}
                  className="linear-btn-primary px-4 py-1.5 text-xs"
                >
                  {quickTarget.status === 'connected' ? 'Save' : 'Save & Connect'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
