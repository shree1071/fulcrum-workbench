import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { OrganizationSwitcher, UserButton } from '@clerk/react';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { FulcrumMascotIcon } from './components/FulcrumMascot';
import { account, hasPending, receive } from './workspace';
import { Github, LogOut } from 'lucide-react';

let client: SupabaseClient | undefined;
let providers: string[] = [];
const authStorageKey = 'fulcrum.auth.v1';
export async function testWorkspace() {
  if (!client || !account) throw Error('Supabase is not configured for this build.');
  const { error, count } = await client
    .from('fulcrum_workspace')
    .select('kind', { count: 'exact', head: true })
    .eq('owner_id', account.owner)
    .abortSignal(AbortSignal.timeout(7000));
  if (error) throw Error(error.message);
  return 'Private workspace readable · ' + count + ' saved collections';
}
export const post = (path: string, access?: string) =>
  fetch('/account/' + path, { method: 'POST', headers: access ? { Authorization: 'Bearer ' + access } : {} });
export async function refresh() {
  const r = await fetch('/account/me');
  if (r.status === 401) {
    if (account) location.reload();
    return false;
  }
  if (!r.ok) throw Error('Local workspace is unavailable.');
  receive(await r.json());
  return true;
}
export type AuthConfig = {
  url: string;
  key: string;
  providers: string[];
  realtime: boolean;
  clerkKey: string;
};
export function bindClerkDatabase(db: SupabaseClient | undefined) {
  client = db;
}
export function getAccountDatabase() {
  return client;
}
export function hasClerkAccount() {
  return Boolean(account?.owner.startsWith('user_'));
}
async function init(config: AuthConfig) {
  providers = config.providers;
  if (config.key) {
    client = createClient(config.url, config.key, {
      auth: { flowType: 'pkce', storageKey: authStorageKey, detectSessionInUrl: false },
    });
    const query = new URLSearchParams(location.search);
    if (query.has('error')) {
      history.replaceState({}, '', '/');
      throw Error('Sign-in cancelled. Please try again.');
    }
    const code = query.get('code');
    if (code) {
      history.replaceState({}, '', '/');
      const { data, error } = await client.auth.exchangeCodeForSession(code);
      if (error || !data.session || !(await post('login', data.session.access_token)).ok)
        throw Error('Could not verify sign-in. Try again.');
    }
  }
  if (!(await refresh())) {
    const session = (await client?.auth.getSession())?.data.session;
    if (!session || !(await post('login', session.access_token)).ok || !(await refresh())) return;
  }
  if (client && account && !account.owner.startsWith('demo:')) {
    const id = account.owner;
    client.auth.onAuthStateChange((event, session) => {
      if ((event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') && session?.user.id === id) {
        void post('login', session.access_token);
      }
    });
    if (config.realtime)
      client
        .channel('workspace-' + id)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'fulcrum_workspace', filter: 'owner_id=eq.' + id },
          () => {
            void post('sync').then(() => setTimeout(() => void refresh().catch(() => {}), 1200));
          },
        )
        .subscribe();
  }
  setInterval(() => void refresh().catch(() => {}), 10000);
}
let boot: Promise<void> | undefined;
export async function logout() {
  if (hasPending() && !confirm('Local changes are still pending. Sign out anyway?')) return;
  const r = await post('logout');
  if (!r.ok) {
    alert('Sign out failed. Try again.');
    return;
  }
  if (client) await client.auth.signOut({ scope: 'local' }).catch(() => {});
  localStorage.removeItem(authStorageKey);
  location.replace('/');
}
export function AccountButton({ small = false }: { small?: boolean }) {
  if (!account) return null;
  if (account.owner.startsWith('user_'))
    return (
      <div className="flex min-w-0 flex-1 items-center justify-between gap-1 py-2 text-xs text-zinc-300">
        {!small && <div className="min-w-0 flex-1 overflow-hidden">
          <OrganizationSwitcher
          hidePersonal={false}
          afterCreateOrganizationUrl={location.pathname + location.search}
          afterSelectOrganizationUrl={location.pathname + location.search}
          appearance={{ elements: {
            rootBox: { width: '100%' },
            organizationSwitcherTrigger: { width: '100%', minWidth: 0, padding: '4px' },
            organizationPreview: { minWidth: 0 },
            organizationPreviewTextContainer: { minWidth: 0 },
            organizationPreviewMainIdentifier: { display: 'block', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden', fontSize: '12px' },
          } }}
          />
        </div>}
        <UserButton />
      </div>
    );
  const label = account.owner.startsWith('demo:') ? 'Demo' : account.operator ? 'Operator' : 'Sandbox';
  return (
    <button
      type="button"
      onClick={logout}
      title={label + ' · Sign out'}
      aria-label="Sign out"
      className="flex shrink-0 items-center justify-center gap-2 rounded-lg p-2 text-xs text-slate-300 hover:bg-white/10"
    >
      <LogOut size={15} />
      {!small && label + ' · Sign out'}
    </button>
  );
}
const ClerkGate = lazy(() => import('./ClerkGate'));
let configRequest: Promise<AuthConfig> | undefined;
export function AccountGate({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AuthConfig>();
  const [error, setError] = useState('');
  useEffect(() => {
    configRequest ??= fetch('/account/config').then((r) => {
      if (!r.ok) throw Error();
      return r.json();
    });
    void configRequest.then(setConfig).catch(() => setError('Account server unavailable. Please retry.'));
    const fail = (e: Event) => setError((e as CustomEvent).detail);
    const clear = () => {
      if (!hasPending()) setError('');
    };
    window.addEventListener('workspace:error', fail);
    window.addEventListener('workspace:saved', clear);
    return () => {
      window.removeEventListener('workspace:error', fail);
      window.removeEventListener('workspace:saved', clear);
    };
  }, []);
  return (
    <>
      {config?.clerkKey ? (
        <Suspense fallback={null}>
          <ClerkGate config={config}>{children}</ClerkGate>
        </Suspense>
      ) : config ? (
        <LegacyGate config={config}>{children}</LegacyGate>
      ) : null}
      {error && (
        <div
          role="alert"
          className="fixed inset-x-4 bottom-3 z-[200] rounded-xl bg-amber-950 p-3 text-center text-sm text-amber-100"
        >
          {error}
        </div>
      )}
    </>
  );
}
function LegacyGate({ children, config }: { children: ReactNode; config: AuthConfig }) {
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  async function emailLink() {
    if (!client || !email.trim()) return;
    setSending(true);
    setError('');
    setNotice('');
    try {
      const { error } = await client.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: location.origin + '/' },
      });
      if (error) throw error;
      setNotice('Check your email. Open the link in this browser to continue.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to send sign-in link.');
    } finally {
      setSending(false);
    }
  }
  const [error, setError] = useState('');
  useEffect(() => {
    boot ??= init(config);
    void boot.catch((e) => setError(e.message)).finally(() => setReady(true));
  }, []);
  async function signIn(provider: string) {
    try {
      if (provider === 'demo') {
        if (!(await post('demo')).ok) throw Error('Demo unavailable. Check the local workspace server.');
        location.replace('/?workspace=dashboard');
        return;
      }
      if (!client || !providers.includes(provider))
        throw Error('This provider needs OAuth credentials. Use the isolated demo in the meantime.');
      const { error } = await client.auth.signInWithOAuth({
        provider: provider as 'google' | 'github',
        options: { redirectTo: location.origin + '/' },
      });
      if (error) throw error;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-in failed.');
    }
  }
  if (ready && account)
    return (
      <>
        {children}
        {error && (
          <div
            role="alert"
            className="fixed inset-x-4 bottom-3 z-[200] rounded-xl bg-amber-950 p-3 text-center text-sm text-amber-100"
          >
            {error}
          </div>
        )}
      </>
    );
  return (
    <main className="grid min-h-dvh place-items-center bg-[#101011] p-6 text-white">
      <section className="w-full max-w-sm text-center">
        <a href="/" className="mb-5 inline-block text-sm text-zinc-400 hover:text-white">Back to home</a>
        <div className="flex justify-center">
          <FulcrumMascotIcon size={54} trackMouse />
        </div>
        <h1 className="mb-2 mt-6 text-3xl font-semibold tracking-tight">Sign in to Fulcrum</h1>
        <p className="mb-8 text-sm text-zinc-400">Return to your investigations and reports.</p>
        {ready ? (
          <>
            {' '}
            {['google', 'github'].map((provider) => (
              <button
                key={provider}
                onClick={() => signIn(provider)}
                className="mb-3 flex w-full items-center justify-center gap-3 rounded-xl border border-white/15 bg-white/5 py-3 text-sm hover:bg-white/10"
              >
                {provider === 'google' ? <b className="text-blue-300">G</b> : <Github size={16} />} Continue
                with {provider === 'google' ? 'Google' : 'GitHub'}
                {!providers.includes(provider) && <span className="text-xs text-zinc-400">Setup needed</span>}
              </button>
            ))}
            {client && (
              <form
                className="mt-2 flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void emailLink();
                }}
              >
                <input
                  aria-label="Email"
                  type="email"
                  required
                  placeholder="you@company.com"
                  className="min-w-0 flex-1 rounded-xl border border-white/15 bg-black/20 p-3 text-sm"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <button
                  className="rounded-xl bg-zinc-100 px-4 py-3 text-sm font-semibold text-black"
                  disabled={sending}
                >
                  {sending ? 'Sending…' : 'Email link'}
                </button>
              </form>
            )}
            {notice && (
              <p role="status" className="mt-3 text-sm text-emerald-300">
                {notice}
              </p>
            )}
            <button
              className="mt-4 w-full rounded-xl bg-[#f26136] py-3 text-sm font-semibold text-black hover:bg-orange-400"
              onClick={() => signIn('demo')}
            >
              Explore demo
            </button>
            <p className="mt-4 text-xs leading-relaxed text-zinc-400">
              Isolated sample data · No access to live systems
            </p>
          </>
        ) : (
          'Opening workspace…'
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
