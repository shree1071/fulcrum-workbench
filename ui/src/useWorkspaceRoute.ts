import { useEffect, useRef, useState } from 'react';
import { readRoute, routeURL, type Destination } from './routes';
type Page = Destination | 'landing';
export function useWorkspaceRoute(initialPage: Page, connector: string | null) {
  const [initial] = useState(() => readRoute(location.href));
  const [page, setPage] = useState(initialPage);
  const [selectedId, setSelectedId] = useState<string | null>(initial.incident ?? null);
  const [focusConnectorId, setFocusConnectorId] = useState(connector);
  const [slackSubTab, setSlackSubTab] = useState<'catalog' | 'pr' | 'slack' | 'eval'>(
    initial.tab === 'pr' || initial.tab === 'slack' ? initial.tab : 'catalog',
  );
  const [incSubTab, setIncSubTab] = useState<'list' | 'checks' | 'faults' | 'reports'>(
    initial.tab === 'checks' ? 'checks' : 'list',
  );
  const [graphView, setGraphView] = useState(initial.view ?? '');
  const [service, setService] = useState(initial.service ?? '');
  const previous = useRef('');
  useEffect(() => {
    const restore = () => {
      const route = readRoute(location.href);
      setPage(route.page);
      setIncSubTab(route.tab === 'checks' ? 'checks' : 'list');
      setSlackSubTab(route.tab === 'slack' || route.tab === 'pr' ? route.tab : 'catalog');
      setGraphView(route.view ?? '');
      setService(route.service ?? '');
      setFocusConnectorId(route.connector ?? null);
      if (route.incident || route.page === 'investigations') setSelectedId(route.incident ?? null);
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  const url = routeURL({
    page,
    tab: page === 'investigations' ? incSubTab : slackSubTab,
    view: graphView,
    service,
    incident: selectedId,
    connector: focusConnectorId,
  });
  useEffect(() => {
    const current = location.pathname + location.search;
    const old = previous.current;
    previous.current = url;
    if (!old) return;
    if (current !== url) {
      const prior = readRoute(old);
      const next = readRoute(url);
      const replace =
        prior.page === next.page &&
        prior.tab === next.tab &&
        prior.view === next.view &&
        prior.incident === next.incident;
      if (replace) window.history.replaceState(window.history.state, '', url);
      else window.history.pushState({}, '', url);
    }
    if (readRoute(old).page !== page || (page==='investigations' && readRoute(old).incident!==readRoute(url).incident)) window.scrollTo(0, 0);
  }, [url, page]);
  return {
    page,
    setPage,
    selectedId,
    setSelectedId,
    focusConnectorId,
    setFocusConnectorId,
    slackSubTab,
    setSlackSubTab,
    incSubTab,
    setIncSubTab,
    graphView,
    setGraphView,
    service,
    setService,
  };
}
