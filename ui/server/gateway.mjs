import express from 'express';
import { sandboxChat } from './sandbox-chat.mjs';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { clerkAuth } from './clerk.mjs';

export function gateway(store, config) {
  const app = express();
  const { origin, url, key, operators = [] } = config;
  const canonical = new URL(origin);
  const alias = new URL(origin);
  if (canonical.hostname === '127.0.0.1') alias.hostname = 'localhost';
  else if (canonical.hostname === 'localhost') alias.hostname = '127.0.0.1';
  const clerk = config.publishableKey ? clerkAuth(config.publishableKey, origin) : null;
  const local = url === 'http://127.0.0.1:54321';
  const enabled = !!key && (local || url === 'https://xwmkyvelincrtsekvgcw.supabase.co');
  const issuer = url + '/auth/v1';
  const jwks = enabled && createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json'));
  const workers = new Map();
  const cookie = 'fulcrum_session';
  const options = { httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https:'), path: '/' };
  const client = (token) =>
    createClient(url, key, {
      accessToken: async () => token,
      global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(8000) }) },
    });
  function startSync(owner, token, expires) {
    if (!local && !config.hosted) return;
    const db = client(token);
    const sync = async () => {
      if (workers.get(owner)?.sync !== sync || expires <= Date.now()) return;
      if (workers.get(owner).busy) return;
      workers.get(owner).busy = true;
      try {
        await store.sync(owner, async (row) => {
          const table = db.from('fulcrum_workspace');
          const { data, error } = await (row
            ? table.upsert(row, { onConflict: 'owner_id,kind' })
            : table.select('*').eq('owner_id', owner));
          if (error) throw error;
          return data;
        });
      } catch (e) {
        console.warn('Workspace sync pending', e.code || e.name || 'network');
      } finally {
        if (workers.get(owner)?.sync === sync) workers.get(owner).busy = false;
      }
    };
    workers.set(owner, { sync, expires });
    return sync();
  }
  const timer = setInterval(() => {
    for (const [owner, w] of workers)
      if (w.expires <= Date.now()) workers.delete(owner);
      else void w.sync();
  }, 30000);
  timer.unref();
  app.locals.stop = () => {
    clearInterval(timer);
    workers.clear();
  };
  app.disable('x-powered-by');
  app.use(async (req, res, next) => {
    // Use one cookie and one Clerk authorized party for both local bookmarks.
    if (alias.host !== canonical.host && req.headers.host?.toLowerCase() === alias.host &&
        (req.method === 'GET' || req.method === 'HEAD') && req.originalUrl.startsWith('/')) {
      return res.redirect(307, canonical.origin + req.originalUrl);
    }
    const grafanaWebhook = req.path === '/api/webhooks/grafana' && req.method === 'POST';
    if (
      req.headers.host !== canonical.host ||
      (!grafanaWebhook && req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== origin)
    )
      return res.sendStatus(403);
    res.set('Cache-Control', 'no-store');
    if (!/^\/(api|account|mcp)(\/|$)/.test(req.path) && req.path !== '/boutique-notice.json') return next();
    req.sid = req.headers.cookie?.match(/(?:^|;\s*)fulcrum_session=([a-f0-9]{64})(?:;|$)/)?.[1] || '';
    req.session = await store.session(req.sid);
    if (
      req.session &&
      !req.session.owner.startsWith('demo:') &&
      !!clerk !== req.session.owner.startsWith('user_')
    )
      req.session = null;
    next();
  });
  // The lab script atomically updates the Workbench copy, outside dist-accounts.
  app.get('/boutique-notice.json', (req, res, next) => {
    if (!req.session || !operators.includes(req.session.owner)) return res.json({});
    res.sendFile('boutique-notice.json', { root: config.noticeDir || 'dist', cacheControl: false }, (err) => {
      if (err?.code === 'ENOENT') return res.json({});
      if (err) next(err);
    });
  });
  app.use('/account', express.json({ limit: '8mb' }));
  app.get('/account/status', (req, res) => res.json({ signedIn: Boolean(req.session) }));
  app.get('/account/config', async (_, res) => {
    let providers = [];
    if (enabled && !clerk)
      try {
        const settings = await fetch(issuer + '/settings', {
          headers: { apikey: key },
          signal: AbortSignal.timeout(2500),
        }).then((r) => r.json());
        providers = ['google', 'github'].filter((id) => settings.external?.[id]);
      } catch {}
    res.json({
      clerkKey: config.publishableKey || '',
      url: enabled ? url : '',
      key: enabled ? key : '',
      providers,
      realtime: enabled && (local || config.hosted),
    });
  });
  async function enter(req, res, owner, ttl) {
    const sid = await store.login(owner, ttl);
    if (req.session) await store.logout(req.sid);
    res.cookie(cookie, sid, { ...options, maxAge: ttl }).json({ owner });
  }
  app.post('/account/demo', (req, res) => enter(req, res, 'demo:' + randomUUID(), 86400000));
  app.post('/account/login', async (req, res) => {
    if (!enabled && !clerk) return res.sendStatus(503);
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (!token) return res.sendStatus(401);
    let owner, exp;
    if (clerk) {
      try {
        const payload = await clerk.verify(token);
        owner = payload.sub;
        exp = payload.exp;
      } catch {
        return res.sendStatus(401);
      }
    } else
      try {
        const { payload } = await jwtVerify(token, jwks, {
          issuer,
          audience: 'authenticated',
          algorithms: ['ES256', 'RS256'],
        });
        owner = payload.sub;
        exp = payload.exp;
      } catch {
        // Older local Auth instances use symmetric JWTs. Verify with Auth itself.
        const r = await fetch(issuer + '/user', {
          headers: { apikey: key, Authorization: 'Bearer ' + token },
          signal: AbortSignal.timeout(6000),
        });
        if (!r.ok) return res.sendStatus(401);
        owner = (await r.json()).id;
        exp = JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).exp;
      }
    if (!owner || !Number.isFinite(exp) || exp * 1000 <= Date.now()) return res.sendStatus(401);
    const warmup = enabled && startSync(owner, token, exp * 1000);
    if (!Object.keys(await store.read(owner)).length) await warmup;
    await enter(req, res, owner, Math.min(3600000, exp * 1000 - Date.now()));
  });
  app.post('/account/logout', async (req, res) => {
    if (req.session) workers.delete(req.session.owner);
    await store.logout(req.sid);
    res.clearCookie(cookie, options).sendStatus(204);
  });
  app.use(['/account', '/api', '/mcp'], (req, res, next) => {
    // Grafana on this workstation has no Clerk session. Keep its inbound alert
    // path available through the loopback-only gateway; all read/admin routes
    // still require an authenticated operator below.
    if (req.path === '/webhooks/grafana' && req.method === 'POST') return next();
    if (!req.session || (req.get('X-Workspace') && req.get('X-Workspace') !== req.session.owner))
      return res.sendStatus(401);
    next();
  });
  app.post('/account/chat', sandboxChat(config));
  app.get('/account/me', async (req, res) => {
    const owner = req.session.owner;
    res.json({
      owner,
      operator: operators.includes(owner),
      expires: req.session.expires,
      records: await store.read(owner),
    });
  });
  app.post('/account/sync', (req, res) => {
    void workers.get(req.session.owner)?.sync();
    res.sendStatus(202);
  });
  app.put('/account/records/:kind', async (req, res) => {
    const { kind } = req.params;
    const { value, version } = req.body;
    if (
      req.get('X-Workspace') !== req.session.owner ||
      !['chat', 'graph', 'health', 'runbooks'].includes(kind) ||
      !Number.isSafeInteger(version) ||
      version < 0 ||
      value == null
    )
      return res.sendStatus(400);
    try {
      const next = await store.write(req.session.owner, kind, value, version);
      res.json({ version: next });
      void workers.get(req.session.owner)?.sync();
    } catch (e) {
      if (e.message === 'conflict') return res.sendStatus(409);
      throw e;
    }
  });
  app.use('/api', (req, res, next) => {
    if (req.path === '/webhooks/grafana' && req.method === 'POST') {
      delete req.headers.cookie;
      delete req.headers.authorization;
      return next();
    }
    if (!operators.includes(req.session.owner))
      return res.status(403).json({ error: 'This account has no live workspace access.' });
    delete req.headers.cookie;
    delete req.headers.authorization;
    next();
  });
  app.use(
    '/api',
    createProxyMiddleware({
      pathRewrite: (path) => '/api' + path,
      target: config.backend || 'http://127.0.0.1:8083',
      changeOrigin: true,
    }),
  );
  app.use(['/api', '/mcp'], (req, res, next) => {
    if (!operators.includes(req.session.owner))
      return res.status(403).json({ error: 'This account has no live workspace access.' });
    delete req.headers.cookie;
    delete req.headers.authorization;
    next();
  });
  app.use(
    '/mcp',
    createProxyMiddleware({
      pathRewrite: (path) => '/mcp' + path,
      target: config.backend || 'http://127.0.0.1:8083',
      changeOrigin: true,
    }),
  );
  app.use(express.static(config.uiDir || 'dist-accounts'));
  app.get('*path', (req, res) => res.sendFile('index.html', { root: config.uiDir || 'dist-accounts' }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    res.status(err.status || 500).json({ error: 'Workspace request failed' });
  });
  return app;
}
