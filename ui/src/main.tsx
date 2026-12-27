import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { readRoute } from './routes';
import { PublicHome } from './components/LandingPage';
import { AccountGate } from './AccountGate';
import { accounts } from './workspace';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

function Entry() {
  const route = readRoute(location.href);
  if (!accounts) return <App initialPage={route.page} connector={route.connector} />;
  const params = new URLSearchParams(location.search);
  const target = params.get('workspace');
  if (!target && !params.has('code') && !params.has('error') && !params.has('__clerk_status')) {
    return <PublicHome />;
  }
  const page = route.page === 'landing' ? 'dashboard' : route.page;
  return (
    <AccountGate>
      <App initialPage={page} connector={page === 'mcp' ? params.get('connector') : null} />
    </AccountGate>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary label="Fulcrum console">
      <Entry />
    </ErrorBoundary>
  </StrictMode>,
);
