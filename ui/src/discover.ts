import { parseAllDocuments } from 'yaml';

export type Snapshot = {
  runtime?: Record<string, { ready: number; desired: number; restarts: number }>;
  http?: { requests: number; probes: number; errors: number; p95: number; probe_p95: number; latest: string };
  health: Record<string, string>;
  evidence: Record<string, string[]>;
  impact: Record<string, string[]>;
  checked: string;
  source: string;
  warning?: string;
};
export type Graph = {
  skippedTemplates?: string[];
  origin?: string;
  revision?: string;
  importedAt?: string;
  manifests?: Record<string, string[]>;
  instruments?: Record<string, string[]>;
  reasons?: Record<string, string>;
  simulation?: string;
  source?: string;
  project: string;
  nodes: string[];
  edges: [string, string][];
};
type FileData = { path: string; text: string };

const providers: [RegExp, string][] = [
  [/^(OTEL_|@opentelemetry\/)/i, 'OpenTelemetry'],
  [/^(DD_|DATADOG_|dd-trace$|@datadog\/)/i, 'Datadog'],
  [/^(PROMETHEUS_|prom-client$)/i, 'Prometheus'],
  [/^(SENTRY_|@sentry\/)/i, 'Sentry'],
  [/^(GRAFANA_|@grafana\/)/i, 'Grafana'],
  [/^LOKI_/i, 'Loki'],
  [/^GITHUB_/i, 'GitHub'],
  [/^JAEGER_/i, 'Jaeger'],
  [/^(NEW_RELIC_|newrelic$)/i, 'New Relic'],
  [/^SLACK_/i, 'Slack'],
];
export function discover(files: FileData[]): Graph {
  const nodes = new Set<string>();
  const skippedTemplates: string[] = [];
  const edges = new Map<string, [string, string]>();
  const manifests = new Map<string, string[]>();
  const instruments = new Map<string, string[]>();
  function remember(map: Map<string, string[]>, name: string, item: string) {
    const list = map.get(name) ?? [];
    if (!list.includes(item)) map.set(name, [...list, item]);
  }
  function detect(name: string, key: string) {
    for (const [pattern, provider] of providers) if (pattern.test(key)) remember(instruments, name, provider);
  }
  let project = '';
  const reasons: Record<string, string> = {};
  function link(from: string, to: string, reason = 'Compose depends_on') {
    if (from !== to) {
      const key = from + '/' + to;
      edges.set(key, [from, to]);
      if (!reasons[key]?.split(' · ').includes(reason))
        reasons[key] = reasons[key] ? reasons[key] + ' · ' + reason : reason;
    }
  }
  const refs: [string, string, string][] = [];
  function endpoint(from: string, value: unknown, key: string) {
    if (!key) return;
    detect(from, key);
    if (!/(HOST|URL|ADDR|ENDPOINT|URI)/i.test(key) || typeof value !== 'string') return;
    const host = value.match(
      /^(?:[\w+.-]+:\/\/)?([\w-]+)(?:\.[\w-]+\.svc(?:\.cluster\.local)?)?(?::\d+)?(?:\/.*)?$/,
    )?.[1];
    if (host) refs.push([from, host, key]);
  }
  for (const file of files) {
    if (file.path.endsWith('package.json')) {
      const pkg = JSON.parse(file.text);
      if (pkg?.name) {
        nodes.add(pkg.name);
        remember(manifests, pkg.name, file.path);
        for (const key of Object.keys(pkg.dependencies ?? {})) detect(pkg.name, key);
        for (const dep of Object.keys(pkg.dependencies ?? {}))
          refs.push([pkg.name, dep, 'package.json dependency']);
      }
      continue;
    }
    // Helm's input language is Go templates. Import concrete manifests only.
    if (/(^|\/)templates\//i.test(file.path) && /{{-?\s*(?:\.|\$|\/\*|[a-zA-Z])/.test(file.text)) {
      skippedTemplates.push(file.path);
      continue;
    }
    if (!/(^|\n)(services\s*:|kind:\s*(Deployment|Service|StatefulSet|DaemonSet)\b)/.test(file.text))
      continue;
    for (const doc of parseAllDocuments(file.text, { logLevel: 'silent' })) {
      if (doc.errors.length) throw Error('Cannot parse ' + file.path);
      const data = doc.toJS({ maxAliasCount: 50 });
      if (['Deployment', 'Service', 'StatefulSet', 'DaemonSet'].includes(data?.kind) && data.metadata?.name) {
        const name = data.metadata.name;
        nodes.add(name);
        remember(manifests, name, file.path);
        for (const container of data.spec?.template?.spec?.containers ?? []) {
          for (const item of container.env ?? []) {
            endpoint(name, item.value, item.name);
          }
        }
      }
      if (!data?.services) continue;
      if (typeof data.name === 'string') project = data.name;
      for (const name of Object.keys(data.services)) {
        nodes.add(name);
        remember(manifests, name, file.path);
        const env = data.services[name]?.environment ?? {};
        for (const [key, value] of Object.entries(env)) {
          if (Array.isArray(env)) {
            const [k, v] = String(value).split('=');
            endpoint(name, v, k);
          } else endpoint(name, value, key);
        }
        const deps = data.services[name]?.depends_on ?? [];
        for (const dep of Array.isArray(deps) ? deps : Object.keys(deps)) {
          nodes.add(dep);
          link(name, dep);
        }
      }
    }
  }
  for (const [from, to, reason] of refs) if (nodes.has(to)) link(from, to, reason);
  if (!nodes.size && skippedTemplates.length)
    throw Error(
      'Only unrendered Helm templates found. Choose a folder with Kubernetes manifests or render the chart with helm template and import its YAML output.',
    );
  if (!nodes.size) throw Error('No supported services found.');
  if (nodes.size > 100 || edges.size > 300)
    throw Error('Select a smaller project (100 services, 300 links max).');
  if ([...nodes].some((n) => typeof n !== 'string' || !/^(?:@[\w.-]+\/)?[a-zA-Z0-9][\w.-]{0,99}$/.test(n)))
    throw Error('Invalid service name');
  return {
    ...(skippedTemplates.length ? { skippedTemplates } : {}),
    manifests: Object.fromEntries(manifests),
    instruments: Object.fromEntries(instruments),
    nodes: [...nodes].sort(),
    edges: [...edges.values()],
    project,
    reasons,
  };
}

export function previewOutage(graph: Graph, fault: string): Snapshot {
  const impacted = new Set<string>([fault]);
  for (const target of impacted) {
    for (const [from, to] of graph.edges) if (to === target) impacted.add(from);
  }
  impacted.delete(fault);
  return {
    source: 'Simulation',
    checked: '',
    evidence: {},
    health: Object.fromEntries(graph.nodes.map((id) => [id, id === fault ? 'down' : 'up'])),
    impact: fault ? { [fault]: [...impacted] } : {},
  };
}
