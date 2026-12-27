const pages = [
  'dashboard',
  'graph',
  'investigations',
  'reports',
  'runbooks',
  'faults',
  'models',
  'mcp',
  'policies',
  'slack_prs',
  'telemetry',
  'eval',
  'docs',
] as const;
export type Destination = (typeof pages)[number];
type Route = {
  page: Destination | 'landing';
  tab?: string;
  incident?: string | null;
  view?: string;
  service?: string;
  connector?: string | null;
};
function normalize({ page, tab, incident, view, service, connector }: Route): Route {
  const route: Route = { page };
  if (page === 'investigations' && tab === 'checks') route.tab = tab;
  if (page === 'slack_prs' && (tab === 'pr' || tab === 'slack')) route.tab = tab;
  if (incident && ((page === 'investigations' && !route.tab) || (page === 'slack_prs' && route.tab)))
    route.incident = incident;
  if (page === 'graph') {
    if (view === 'project' || view === 'cluster') route.view = view;
    if (service) route.service = service;
  }
  if (page === 'mcp' && connector) route.connector = connector;
  return route;
}
export function readRoute(url: string) {
  const params = new URL(url, 'http://localhost').searchParams;
  const target = params.get('workspace');
  const page = pages.find((p) => p === target) ?? (target ? 'dashboard' : 'landing');
  return normalize({ ...Object.fromEntries(params), page });
}
export function routeURL(input: Route) {
  const { page, ...rest } = normalize(input);
  if (page === 'landing') return '/';
  const query = new URLSearchParams({ workspace: page });
  for (const [key, value] of Object.entries(rest)) if (value) query.set(key, value);
  return '/?' + query;
}
