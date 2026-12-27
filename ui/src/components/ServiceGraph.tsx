import { bindProject, projectHealth } from '../boutique';
import { reconcile, usableSnapshot } from '../graphState';
import { workspaceConnections, withSources, type Workspace } from '../sources';
import { useEffect, useRef, useState } from 'react';
import { Activity, ArrowRight, FolderOpen, Github, Network, Boxes } from 'lucide-react';
import { FulcrumMascotIcon } from './FulcrumMascot';
import { LiveSignals } from './LiveSignals';
import { previewOutage, type Graph, type Snapshot } from '../discover';
import { folderGraph, repoGraph } from '../graphImport';
import { SourceMap } from './SourceMap';
import { api } from '../api';
import { accounts, readRecord, saveRecord, sandbox } from '../workspace';
import { traceGraph, type Investigation } from '../investigation';
import './investigation.css';
import { GraphCanvas } from './GraphCanvas';
import './serviceGraph.css';

const example = 'https://github.com/GoogleCloudPlatform/microservices-demo/tree/main/release';
const key = 'fulcrum.graph.v1';
type Imported = { graph: Graph; label: string; changes?: ReturnType<typeof reconcile>['changes'] };
export function savedGraph(): Imported | undefined {
  if (accounts) return readRecord('graph') as Imported | undefined;
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
}

export function ServiceGraph({
  onLogs,
  view,
  changeView,
  atlas,
  onService,
  requested,
  workspace,
  onConnect,
  onInvestigate,
}: {
  onLogs: () => void;
  view: string;
  changeView: (view: string) => void;
  atlas: (inputs: boolean, project?: ReturnType<typeof bindProject>) => React.ReactNode;
  onService: (name: string) => void;
  requested: string;
  workspace: Workspace;
  onConnect: (id: string) => void;
  onInvestigate: (graph: Graph, id: string, path?: Investigation) => void;
}) {
  const [data, setData] = useState(savedGraph);
  const [url, setUrl] = useState('');
  const [selected, setSelected] = useState(data?.graph.nodes[0] ?? '');
  const [focus, setFocus] = useState(false);
  const [activeOnly, setActiveOnly] = useState(false);
  const [simulation, simulate] = useState('');
  const [live, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState('');
  const [offline, setOffline] = useState('');
  const [importing, showImport] = useState(false);
  const [inputs, showInputs] = useState(false);
  const [loading, setLoading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [cluster, setCluster] = useState<{ graph: Graph; label: string }>();
  const clusterMode = view === 'cluster' && !sandbox();
  const bound = bindProject(data, workspace.repository);
  const boutique = !clusterMode && (view !== 'project' || !data);
  useEffect(() => {
    if (requested && (clusterMode ? cluster?.graph : data?.graph)?.nodes.includes(requested))
      setSelected(requested);
  }, [requested, data, clusterMode, cluster]);
  useEffect(() => {
    simulate('');
    setFocus(false);
    showInputs(false);
  }, [view]);
  useEffect(() => {
    const update = () => {
      const next = savedGraph();
      setData(next);
      setSnapshot(undefined);
      simulate('');

      setSelected(next?.graph.nodes[0] ?? '');
      setFocus(false);
    };
    window.addEventListener('workspace:graph', update);
    return () => window.removeEventListener('workspace:graph', update);
  }, []);
  const lastSample = useRef(0);
  function cacheHealth(label: string, graph: Graph, snapshot: Snapshot) {
    if (!accounts || Date.now() - lastSample.current < 60000) return;
    lastSample.current = Date.now();
    saveRecord('health', { label, graph, snapshot });
  }
  const graph = boutique ? undefined : clusterMode ? cluster?.graph : data?.graph;
  const label = clusterMode ? cluster?.label : data?.label;
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const snapshot =
    graph && simulation ? previewOutage(graph, simulation) : live && usableSnapshot(live, now, !!offline);
  const imported = !boutique && !clusterMode && data;
  const github = imported && data.label.startsWith('https://github.com/');
  const hints = new Set(Object.values(graph?.instruments ?? {}).flat());
  const files = new Set(Object.values(graph?.manifests ?? {}).flat());
  const changes = imported && data.changes;
  const canFilter = !!snapshot?.runtime && Object.values(snapshot.health).includes('scaled');
  const filter = canFilter && activeOnly && !focus;
  const visibleGraph =
    graph && filter
      ? {
          ...graph,
          nodes: graph.nodes.filter((id) => snapshot?.health[id] !== 'scaled'),
          edges: graph.edges.filter(
            ([a, b]) => snapshot?.health[a] !== 'scaled' && snapshot?.health[b] !== 'scaled',
          ),
        }
      : graph;
  function save(next: Imported) {
    changeView(view !== 'project' && bindProject(next, workspace.repository) ? '' : 'project');
    setActiveOnly(false);
    simulate('');
    setData(next);
    if (accounts) saveRecord('graph', next);
    setSnapshot(undefined);
    setOffline('');
    try {
      if (!accounts) sessionStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* Tab storage is optional. */
    }
  }
  async function connect(label: string, read: () => Promise<Graph>) {
    setLoading(true);
    setError('');
    try {
      const result = await read();
      showImport(false);
      const previous = data?.label === label.trim() ? data.graph : undefined;
      const next = reconcile(previous, { ...result, origin: label.trim() });
      save({ graph: next.graph, label: label.trim(), changes: previous ? next.changes : undefined });
      setSelected(
        previous && result.nodes.includes(selected)
          ? selected
          : (result.nodes.find((n) => result.instruments?.[n]?.length) ?? result.nodes[0]),
      );
      setFocus(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (boutique) return;
    if (sandbox()) {
      if (data && bindProject(data, workspace.repository)) {
        let active = true;
        const read = async () => {
          try {
            const frame = await api.getTelemetry();
            if (active) {
              setSnapshot(projectHealth(data.graph, frame));
              setOffline('');
            }
          } catch {
            if (active) setOffline('Sample telemetry unavailable');
          }
        };
        void read();
        const timer = window.setInterval(read, 5000);
        return () => {
          active = false;
          clearInterval(timer);
        };
      }
      if (data) {
        setSnapshot({
          source: 'Repository configuration',
          checked: data.graph.importedAt ?? '',
          health: Object.fromEntries(data.graph.nodes.map((n) => [n, 'unknown'])),
          evidence: {},
          impact: {},
          warning: 'No live telemetry in the sandbox. Select a service to simulate an outage.',
        });
      }
      setOffline('');
      return;
    }
    if (clusterMode) {
      const controller = new AbortController();
      let timer: number;
      async function update() {
        try {
          const current = await api.clusterGraph(
            AbortSignal.any([controller.signal, AbortSignal.timeout(18000)]),
          );
          if (controller.signal.aborted) return;
          setCluster((prev) =>
            prev && JSON.stringify(prev.graph) === JSON.stringify(current.graph)
              ? prev
              : { graph: current.graph, label: current.label },
          );
          setSnapshot(current.snapshot);
          cacheHealth(current.label, current.graph, current.snapshot);
          setOffline('');
          setSelected((id) =>
            current.graph.nodes.includes(id)
              ? id
              : (current.graph.nodes.find((n) => current.snapshot.health[n] === 'down') ??
                current.graph.nodes.find((n) => current.snapshot.health[n] !== 'scaled') ??
                ''),
          );
          setFocus(
            (active) => active && !!selectedRef.current && current.graph.nodes.includes(selectedRef.current),
          );
        } catch (err) {
          if (controller.signal.aborted) return;
          const cache = readRecord('health') as (Imported & { snapshot: Snapshot }) | undefined;
          if (cache?.snapshot.source === 'kubernetes') {
            setCluster({ graph: cache.graph, label: cache.label });
            setSnapshot(cache.snapshot);
            setOffline('Last saved Kubernetes snapshot · live telemetry unavailable');
          } else {
            setSnapshot(undefined);
            setOffline(err instanceof Error ? err.message : 'Cluster unavailable');
          }
        }
        timer = window.setTimeout(update, 5000);
      }
      void update();
      return () => {
        controller.abort();
        clearTimeout(timer);
      };
    }
    if (!graph) return;
    const controller = new AbortController();
    let timer: number;
    async function poll(target: Graph) {
      try {
        const fresh = await api.graph(
          target,
          AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(target.source === 'kubernetes' ? 18000 : 8000),
          ]),
        );
        if (controller.signal.aborted) return;
        setSnapshot(fresh);
        cacheHealth(data?.label ?? target.project, target, fresh);
        setOffline('');
      } catch {
        if (controller.signal.aborted) return;
        const cache = readRecord('health') as (Imported & { snapshot: Snapshot }) | undefined;
        const matches =
          cache?.label === data?.label && JSON.stringify(cache?.graph) === JSON.stringify(target);
        setSnapshot(matches ? cache?.snapshot : undefined);
        setOffline(
          matches
            ? 'Last saved snapshot · live telemetry unavailable'
            : 'Workbench offline. Start the Go server for live health and investigations.',
        );
      }
      timer = window.setTimeout(() => void poll(target), 5000);
    }
    void poll(graph);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [boutique, clusterMode, data, workspace.repository]);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  function select(id: string) {
    setSelected(id);
    onService(id);
  }
  function links(title: string, names: string[]) {
    return (
      <section>
        <h4>
          {title} · {names.length}
        </h4>
        {names.map((id) => (
          <button className="sg-link" key={id} onClick={() => select(id)}>
            <span>
              {id}
              <small className="sg-reason">
                {title === 'Depends on'
                  ? graph?.reasons?.[selected + '/' + id]
                  : title === 'Used by'
                    ? graph?.reasons?.[id + '/' + selected]
                    : ''}
              </small>
            </span>
            <small data-state={snapshot?.health[id]}>{snapshot?.health[id] ?? 'unknown'}</small>
            <ArrowRight size={12} />
          </button>
        ))}
      </section>
    );
  }
  const path =
    graph && snapshot && selected
      ? withSources(traceGraph(graph, snapshot, selected), workspace, { graph, label })
      : undefined;
  if (path && offline) path.warning = offline;
  const faults = Object.keys(snapshot?.impact ?? {});
  const connections = path?.connections ?? workspaceConnections(workspace);
  const matched = Object.values(snapshot?.health ?? {}).filter((v) => v !== 'unknown').length;
  return (
    <>
      <div className="sg">
        <header>
          <Network size={25} />
          <h1>Service graph</h1>
          {!bound && data && (
            <button
              className={boutique ? 'active' : ''}
              aria-pressed={boutique}
              onClick={() => changeView('')}
            >
              Online Boutique
            </button>
          )}
          {bound && (
            <button className={boutique ? 'active' : ''} onClick={() => changeView('')}>
              {workspace.repository} · {bound.graph.revision?.slice(0, 8)}
            </button>
          )}
          {data && (
            <button
              className={view === 'project' ? 'active' : ''}
              onClick={() => {
                setSnapshot(undefined);
                changeView('project');
                setSelected(data.graph.nodes[0]);
              }}
              disabled={view === 'project'}
            >
              {bound ? 'Repository topology' : 'Imported project'}
            </button>
          )}
          {!sandbox() && (
            <button
              className={clusterMode ? 'active' : ''}
              onClick={() => {
                setSnapshot(undefined);
                changeView('cluster');
              }}
              disabled={clusterMode}
            >
              Kubernetes
            </button>
          )}
          {(graph || boutique) && (
            <button aria-expanded={inputs} onClick={() => showInputs(!inputs)} style={{ marginLeft: 'auto' }}>
              <Boxes size={14} />
              Graph inputs
            </button>
          )}
          <button className="primary" aria-expanded={importing} onClick={() => showImport(!importing)}>
            <Github size={15} />
            {importing ? 'Close import' : 'Import repository'}
          </button>
        </header>

        {graph && inputs && (
          <div className="sg-inputs">
            <section>
              <strong>
                <Network size={15} />
                Structure
              </strong>
              <p>
                {label} · {graph.nodes.length} services · {graph.edges.length} dependencies
              </p>
              {imported ? (
                <>
                  {files.size} manifest{files.size === 1 ? '' : 's'} · last import{' '}
                  {graph.importedAt ? new Date(graph.importedAt).toLocaleString() : 'unknown'}
                  {[...hints].map((hint) => (
                    <details key={hint}>
                      <summary>{hint} · declared</summary>
                      {graph.nodes
                        .filter((id) => graph.instruments?.[id]?.includes(hint))
                        .map((id) => (
                          <button key={id} onClick={() => select(id)}>
                            {id}
                          </button>
                        ))}
                    </details>
                  ))}
                </>
              ) : sandbox() ? (
                'Sample service relationships'
              ) : (
                'Kubernetes discovery'
              )}
            </section>
            <section>
              <strong>
                <Activity size={15} />
                Health
              </strong>
              <p>
                {snapshot?.source || 'Waiting for telemetry'} · {matched}/{graph.nodes.length} matched
              </p>
              {simulation
                ? 'Exercise only'
                : snapshot?.source === 'Repository configuration'
                  ? 'No runtime measurements'
                  : offline || snapshot?.warning || 'Checks every 5s · readings expire after 30s'}
              {['down', 'degraded', 'unknown'].map((state) => {
                const ids = graph.nodes.filter((id) => snapshot?.health[id] === state);
                return ids.length ? (
                  <details key={state}>
                    <summary>
                      {ids.length} {state}
                    </summary>
                    {ids.map((id) => (
                      <button key={id} onClick={() => select(id)}>
                        {id}
                      </button>
                    ))}
                  </details>
                ) : null;
              })}
            </section>
            <section>
              <strong>
                <Boxes size={15} />
                Workspace
              </strong>
              <p>{connections.length} connections · inspect an investigation to see recorded calls</p>
              {connections.map((c, i) => (
                <div key={i}>
                  {c.name} · {c.status}
                </div>
              ))}
              <button onClick={() => onConnect('')}>
                Open connectors <ArrowRight size={13} />
              </button>
            </section>
          </div>
        )}
        {importing && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void connect(url, () => repoGraph(url));
            }}
          >
            <input
              placeholder="https://github.com/owner/repository"
              aria-label="Public GitHub URL"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            <button className="primary" disabled={loading || !url.trim()}>
              <Github size={15} />
              {loading ? 'Reading…' : 'Build graph'}
            </button>
            <button type="button" disabled={loading} onClick={() => picker.current?.click()}>
              <FolderOpen size={15} />
              Choose folder
            </button>

            <input
              hidden
              type="file"
              multiple
              ref={picker}
              {...{ webkitdirectory: '' }}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (files.length)
                  void connect(files[0].webkitRelativePath.split('/')[0], () => folderGraph(files));
                e.target.value = '';
              }}
            />
          </form>
        )}

        {inputs && bound && boutique && (
          <div className="sg-row">
            <Github size={15} /> {bound.graph.nodes.length} repository nodes · {bound.graph.edges.length}{' '}
            declared links
            <button
              disabled={loading}
              onClick={() => void connect(bound.label, () => repoGraph(bound.label))}
            >
              Refresh GitHub
            </button>
            {bound.graph.skippedTemplates?.length ? (
              <details>
                <summary>{bound.graph.skippedTemplates.length} unrendered templates skipped</summary>
                {bound.graph.skippedTemplates.map((p) => (
                  <div key={p}>{p}</div>
                ))}
              </details>
            ) : null}
            {data?.changes && (
              <details>
                <summary>
                  Last refresh · {data.changes.added.length} added · {data.changes.removed.length} removed
                </summary>
                {data.changes.added.map((s) => (
                  <div key={s}>+ {s}</div>
                ))}
                {data.changes.removed.map((s) => (
                  <div key={s}>− {s}</div>
                ))}
              </details>
            )}
          </div>
        )}
        <nav aria-label="Graph data sources" className="graph-feeds">
          <span>Sources</span>
          <button onClick={() => (bound || github ? showInputs(!inputs) : onConnect('github'))}>
            <Github size={14} /> GitHub{' '}
            <small>
              {bound || github
                ? 'Imported'
                : workspace.demo
                  ? 'Sample'
                  : workspace.repository
                    ? 'Configured'
                    : 'Connect'}
            </small>
          </button>
          {(['Prometheus', 'Grafana'] as const).map((name) => {
            const configured =
              name === 'Grafana' ? workspace.obs?.grafana_configured : workspace.obs?.prometheus_configured;
            const reachable =
              name === 'Grafana' ? workspace.obs?.grafana_reachable : workspace.obs?.prometheus_reachable;
            return (
              <button key={name} onClick={() => onConnect('grafana')}>
                <Activity size={14} />
                {name}
                <small data-online={!workspace.demo && reachable}>
                  {workspace.demo
                    ? 'Sample'
                    : reachable
                      ? 'Reachable'
                      : configured
                        ? 'Unavailable'
                        : 'Connect'}
                </small>
              </button>
            );
          })}
          <button onClick={() => onConnect('slack')}>
            Slack{' '}
            <small>
              {workspace.demo
                ? 'Preview'
                : (connections.find((c) => c.connector === 'slack')?.status ?? 'Connect')}
            </small>
          </button>
          <a
            href="/?workspace=telemetry"
            onClick={(e) => {
              if (!e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                onLogs();
              }
            }}
          >
            Explore logs ↗
          </a>
        </nav>
        {error && (
          <p className="warn" role="alert">
            {error}
          </p>
        )}
        {boutique ? null : !graph ? (
          <div className="sg-empty">
            {clusterMode && <p>{offline || 'Reading configured Kubernetes deployments…'}</p>}
            <Network size={42} />
            <h2>Explore a working example</h2>
            <p>
              Import Google’s Online Boutique manifests from GitHub. Select paymentservice to see who depends
              on it.
            </p>
            <button
              disabled={loading}
              onClick={() => {
                setUrl(example);
                void connect(example, () => repoGraph(example));
              }}
            >
              Import Online Boutique <ArrowRight size={14} />
            </button>
          </div>
        ) : (
          <>
            <div className="sg-row">
              <h2 title={label}>{label?.replace('https://github.com/', '')}</h2>
              <span>
                {graph.nodes.length} nodes · {graph.edges.length} links
              </span>
              {!clusterMode && !sandbox() && data ? (
                <select
                  aria-label="Telemetry source"
                  value={graph.source ?? ''}
                  onChange={(e) => save({ ...data, graph: { ...graph, source: e.target.value } })}
                >
                  <option value="">Auto telemetry</option>
                  <option value="docker">Docker</option>
                  <option value="prometheus">Prometheus</option>
                  <option value="kubernetes">Kubernetes</option>
                </select>
              ) : null}
              <select aria-label="Find service" value={selected} onChange={(e) => select(e.target.value)}>
                <option value="" disabled>
                  Find service
                </option>
                {graph.nodes.map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
            </div>
            {imported && (
              <div className="sg-import">
                <div className="sg-row">
                  <b>
                    {files.size} manifest{files.size === 1 ? '' : 's'}
                  </b>
                  {graph.revision && <code>{graph.revision.slice(0, 10)}</code>}
                  <span>
                    {graph.importedAt
                      ? 'Imported ' + new Date(graph.importedAt).toLocaleString()
                      : 'Import time unknown'}{' '}
                    · manual refresh
                  </span>
                  <button
                    disabled={loading}
                    onClick={() =>
                      github ? void connect(data.label, () => repoGraph(data.label)) : picker.current?.click()
                    }
                  >
                    {github ? 'Refresh GitHub' : 'Reimport folder'}
                  </button>
                </div>
                {!!graph.skippedTemplates?.length && (
                  <details>
                    <summary>{graph.skippedTemplates.length} unrendered templates skipped</summary>
                    <p>
                      Dependencies come from concrete manifests. To include Helm-specific settings, render the
                      chart with your values and import the resulting YAML folder.
                    </p>
                    {graph.skippedTemplates.map((path) => (
                      <div key={path}>{path}</div>
                    ))}
                  </details>
                )}
                {hints.size > 0 && <p>Declared integrations · {[...hints].join(' · ')}</p>}
                {changes && (
                  <details>
                    <summary>
                      Last refresh · {changes.added.length} added · {changes.removed.length} removed
                    </summary>
                    {changes.added.map((f) => (
                      <div key={'+' + f} className="text-emerald-300">
                        + {f}
                      </div>
                    ))}
                    {changes.removed.map((f) => (
                      <div key={'-' + f} className="text-rose-300">
                        − {f}
                      </div>
                    ))}
                    {!changes.added.length &&
                      !changes.removed.length &&
                      'Services, dependencies and integration names are unchanged.'}
                  </details>
                )}
              </div>
            )}
            {!simulation && snapshot?.source === 'kubernetes' && (
              <LiveSignals snapshot={snapshot} select={select} />
            )}
            <div className="sg-panel">
              <div className="sg-row">
                <Activity size={16} />
                {simulation
                  ? 'Simulation - live overlay paused'
                  : snapshot
                    ? snapshot.source +
                      ' · ' +
                      matched +
                      '/' +
                      graph.nodes.length +
                      ' matched · ' +
                      (snapshot.checked ? new Date(snapshot.checked).toLocaleTimeString() : 'time unknown')
                    : offline
                      ? 'Disconnected'
                      : 'Checking health…'}
                {canFilter && (
                  <button
                    className={filter ? 'active' : ''}
                    onClick={() => {
                      setFocus(false);
                      setActiveOnly(true);
                      if (snapshot?.health[selected] === 'scaled') setSelected('');
                    }}
                  >
                    Active only
                  </button>
                )}
                <button
                  className={!focus && !filter ? 'active' : ''}
                  onClick={() => {
                    setFocus(false);
                    setActiveOnly(false);
                  }}
                >
                  Full graph
                </button>
                <button disabled={!selected} className={focus ? 'active' : ''} onClick={() => setFocus(true)}>
                  Neighbors
                </button>
              </div>
              {simulation ? (
                <div className="sg-row">
                  <b data-state="down">Simulated outage &middot; {simulation}</b> No infrastructure changed.
                  <button onClick={() => simulate('')}>
                    {sandbox() ? 'End simulation' : 'Restore live view'}
                  </button>
                </div>
              ) : (
                faults.length > 0 && (
                  <div className="sg-row">
                    <b data-state="down">
                      {faults.length} service {faults.length === 1 ? 'alert' : 'alerts'}
                    </b>
                    {faults.map((id) => (
                      <button key={id} onClick={() => select(id)}>
                        {id} &middot; {snapshot?.impact[id].length} at risk
                      </button>
                    ))}
                  </div>
                )
              )}
              {!simulation && (offline || snapshot?.warning || (snapshot && !matched)) && (
                <p className="warn">
                  {offline ||
                    snapshot?.warning ||
                    'No matching targets. Check service names against the selected runtime.'}
                </p>
              )}

              <div className="sg-grid">
                <GraphCanvas
                  lanes
                  graph={visibleGraph ?? graph}
                  selected={selected}
                  focus={focus}
                  snapshot={snapshot}
                  select={select}
                />
                <aside>
                  {selected ? (
                    <>
                      <h2>{selected}</h2>
                      {path && (
                        <div className="ip">
                          <SourceMap key={selected} trace={path} node={selected} onConnect={onConnect} />
                        </div>
                      )}
                      <b data-state={snapshot?.health[selected]}>{snapshot?.health[selected] ?? 'unknown'}</b>
                      {(snapshot?.evidence[selected] ?? []).map((v, i) => (
                        <p key={i}>{v}</p>
                      ))}
                      <button
                        className="primary"
                        disabled={!!offline || !snapshot}
                        onClick={() => onInvestigate({ ...graph, simulation }, selected, path)}
                      >
                        <span aria-hidden="true">
                          <FulcrumMascotIcon size={18} />
                        </span>{' '}
                        {simulation ? 'Trace simulation' : 'Investigate with Lory'}
                      </button>
                      <button
                        style={{ marginTop: 8 }}
                        onClick={() => {
                          simulate(simulation === selected ? '' : selected);
                          setFocus(false);
                        }}
                      >
                        {simulation === selected ? 'End simulation' : 'Simulate outage'}
                      </button>
                      {links(
                        'Depends on',
                        graph.edges.filter(([a]) => a === selected).map(([, b]) => b),
                      )}
                      {links(
                        'Used by',
                        graph.edges.filter(([, b]) => b === selected).map(([a]) => a),
                      )}
                      {snapshot?.impact[selected] && links('Potential impact', snapshot.impact[selected])}
                      {links(
                        'Faults affecting this path',
                        faults.filter((id) => snapshot?.impact[id].includes(selected)),
                      )}
                    </>
                  ) : (
                    <>
                      <h2>Service inspector</h2>
                      <p>
                        Click a node to isolate its neighbors. Follow a dependency or trace affected callers
                        back to the entry point.
                      </p>
                    </>
                  )}
                  {links(simulation ? 'Simulated fault' : 'Service alerts', faults)}
                  {snapshot?.runtime &&
                    links(
                      'Scaled to zero',
                      graph.nodes.filter((n) => snapshot.health[n] === 'scaled'),
                    )}
                </aside>
              </div>
              <p>
                Consumer → dependency · <b data-state="up">Up</b> · <b data-state="down">Down</b> ·{' '}
                <b data-state="degraded">Degraded / at risk</b> · Unknown
              </p>
            </div>
            <p>
              {sandbox()
                ? 'Sandbox · dependency links are configured. Health changes here are simulated.'
                : clusterMode
                  ? 'Every 5 seconds Fulcrum reads deployments, pods and frontend logs. Endpoint settings such as PAYMENT_SERVICE_ADDR identify dependencies. Scaled means zero replicas requested.'
                  : 'Every 5 seconds Fulcrum matches imported names against the selected source. Compose, Kubernetes environment settings and local package dependencies describe configured links.'}{' '}
              Arrows show configuration, not measured request volume.
            </p>
          </>
        )}
      </div>
      {boutique && atlas(inputs, bound)}
    </>
  );
}
