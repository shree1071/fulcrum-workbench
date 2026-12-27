import { ClerkProvider, SignIn, useAuth } from '@clerk/react';
import { createClient } from '@supabase/supabase-js';
import { useEffect, useState, type ReactNode } from 'react';
import { account, receive } from './workspace';
import { bindClerkDatabase, post, refresh, type AuthConfig } from './AccountGate';
import { FulcrumMascotIcon } from './components/FulcrumMascot';

type Props = { config: AuthConfig; children: ReactNode };

export default function ClerkGate({ config, children }: Props) {
  const [demo, setDemo] = useState<boolean>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    fetch('/account/me')
      .then(async (r) => {
        if (r.status === 401) {
          if (active) setDemo(false);
          return;
        }
        if (!r.ok) throw Error();
        const data = await r.json();
        if (!active) return;
        const isDemo = data.owner.startsWith('demo:');
        if (isDemo) receive(data);
        setDemo(isDemo);
      })
      .catch(() => setError('Could not open your local workspace.'));
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!demo) return;
    const timer = setInterval(() => void refresh().catch(() => {}), 10000);
    return () => clearInterval(timer);
  }, [demo]);
  if (demo === undefined) return <p className="p-6">{error || 'Opening workspace…'}</p>;
  if (demo) return <>{children}</>;
  return (
    <ClerkProvider
      publishableKey={config.clerkKey}
      afterSignOutUrl="/"
      appearance={{
        variables: {
          colorBackground: '#1b1b1d',
          colorForeground: '#fafafa',
          colorMutedForeground: '#b8b8bf',
          colorInput: '#111113',
          colorInputForeground: '#f5f5f5',
          colorPrimary: '#ff794f',
          colorPrimaryForeground: '#180e0a',
          colorNeutral: '#f4f4f5',
          borderRadius: '0.8rem',
        },
        options: { socialButtonsVariant: 'blockButton' },
        elements: {
          cardBox: { maxWidth: '100%', boxShadow: '0 16px 50px #0003' },
          rootBox: { maxWidth: '100%' },
        },
      }}
    >
      <Session config={config}>{children}</Session>
    </ClerkProvider>
  );
}

function Session({ config, children }: Props) {
  const { isLoaded, isSignedIn, userId, getToken, sessionId, signOut } = useAuth();
  const [ready, setReady] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      if (account) void post('logout').finally(() => location.replace('/'));
      else void post('logout');
      return;
    }
    let active = true;
    let timer: number;
    let poll: number;
    let initialized = false;
    let db: ReturnType<typeof createClient> | undefined;
    async function renew() {
      try {
        const token = await getToken({ skipCache: true });
        if (!active) return;
        if (!token || !(await post('login', token)).ok) throw Error();
        if (!active) return;
        if (!(await refresh()) || account?.owner !== userId) throw Error();
        if (!initialized) {
          if (!active) return;
          if (config.key) {
            db = createClient(config.url, config.key, { accessToken: async () => getToken() });
            bindClerkDatabase(db);
            if (config.realtime)
              db.channel('workspace-' + userId)
                .on(
                  'postgres_changes',
                  {
                    event: '*',
                    schema: 'public',
                    table: 'fulcrum_workspace',
                    filter: 'owner_id=eq.' + userId,
                  },
                  () => {
                    if (active) void post('sync').catch(() => {});
                  },
                )
                .subscribe();
          }
          poll = window.setInterval(() => {
            if (active) void refresh().catch(() => {});
          }, 10000);
          initialized = true;
          setReady(userId!);
        }
        if (db && config.realtime) void db.realtime.setAuth(token).catch(() => {});
        setError('');
      } catch {
        if (!active) return;
        if (!initialized || !account || Date.parse(account.expires) <= Date.now()) {
          setReady('');
          setError('Unable to verify this session. Retrying…');
        }
      }
      if (active) timer = window.setTimeout(renew, initialized ? 25000 : 5000);
    }
    void renew();
    return () => {
      active = false;
      clearTimeout(timer);
      clearInterval(poll);
      void db?.removeAllChannels();
      bindClerkDatabase(undefined);
    };
  }, [isLoaded, isSignedIn, userId, sessionId, config, getToken]);
  if (isSignedIn && ready === userId && account?.owner === userId) return <>{children}</>;
  async function demo() {
    if ((await post('demo')).ok) location.reload();
    else setError('Demo unavailable. Please try again.');
  }
  return (
    <main className="grid min-h-dvh place-items-center bg-[#101011] px-4 py-8 text-white">
      <section className="flex w-full min-w-0 max-w-[420px] flex-col items-center">
        <a href="/" className="mb-5 text-sm text-zinc-400 hover:text-white">
          Back to home
        </a>
        <div className="mb-6 flex items-center justify-center gap-3 text-2xl font-semibold tracking-tight">
          <FulcrumMascotIcon size={36} trackMouse /> Fulcrum
        </div>
        {isLoaded && !isSignedIn ? (
          <SignIn
            routing="hash"
            fallbackRedirectUrl={'/' + location.search}
            signUpFallbackRedirectUrl={'/' + location.search}
          />
        ) : (
          <p className="text-sm text-zinc-300">{isSignedIn ? 'Verifying session…' : 'Loading sign-in…'}</p>
        )}
        {!isSignedIn ? (
          <div className="mt-6 text-center">
            <button
              onClick={demo}
              className="rounded-xl border border-white/15 px-6 py-2.5 text-sm font-medium hover:bg-white/10"
            >
              Explore demo
            </button>
            <p className="mt-2 text-xs text-zinc-400">
              Try a sample incident without connecting your infrastructure.
            </p>
          </div>
        ) : (
          <button onClick={() => void signOut()}>Sign out</button>
        )}
        {error && (
          <p role="alert" className="mt-4 text-sm text-amber-200">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}
