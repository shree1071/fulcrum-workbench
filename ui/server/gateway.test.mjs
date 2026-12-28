import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createStore } from './store.mjs';
import { gateway } from './gateway.mjs';

test('demo cookies are private, revocable and cannot access live services or another workspace', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'fulcrum-gateway-'));
  const db = await createStore('file:' + path.join(dir, 'local.db'));
  const { createServer } = await import('node:http');
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  let reportAttempts = 0;
  const app = gateway(db, {
    origin,
    url: '',
    geminiKey: 'test',
    generate: async (_, init) => {
      const { contents, tools } = JSON.parse(init.body);
      assert.equal(tools, undefined);
      const reply = contents.map((c) => c.parts[0].text).join(' / ');
      if (reply === 'write a report' && !reportAttempts++)
        return new Response('', { status: 503 });
      return Response.json({
        candidates: [{ content: { parts: [{ text: reply }] } }],
      });
    },
  });
  server.on('request', app);
  t.after(async () => {
    app.locals.stop();
    server.close();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });
  const get = (url, cookie = '') =>
    fetch(origin + url, { headers: { cookie } });
  const post = (url, cookie = '') =>
    fetch(origin + url, { method: 'POST', headers: { origin, cookie } });
  assert.equal((await get('/api/state')).status, 401);
  const alias = origin.replace('127.0.0.1', 'localhost');
  const redirect = await fetch(alias + '/?workspace=reports', { redirect: 'manual' });
  assert.equal(redirect.status, 307);
  assert.equal(redirect.headers.get('location'), origin + '/?workspace=reports');
  assert.equal((await fetch(alias + '/account/demo', {
    method: 'POST', headers: { origin: alias }, redirect: 'manual',
  })).status, 403);
  assert.equal(
    (await fetch(origin + '/account/demo', { method: 'POST' })).status,
    403,
  );
  const login = await post('/account/demo');
  assert.deepEqual(await (await get('/account/status')).json(), {
    signedIn: false,
  });
  assert.match(login.headers.get('set-cookie'), /HttpOnly/);
  const sid = login.headers.get('set-cookie').split(';')[0];
  const { owner } = await login.json();
  const chat = (workspace, message, history = []) =>
    fetch(origin + '/account/chat', {
      method: 'POST',
      headers: {
        origin,
        cookie: sid,
        'X-Workspace': workspace,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message, history }),
    });
  assert.equal((await chat('other', 'hello')).status, 401);
  assert.equal((await chat(owner, '   ')).status, 400);
  const greeting = await (await chat(owner, 'hello')).json();
  assert.equal(greeting.answer, 'hello');
  const report = await (await chat(owner, 'write a report')).json();
  assert.equal(report.report_md, 'write a report');
  assert.equal(reportAttempts, 2);
  assert.equal(greeting.report_md, undefined);
  assert.deepEqual(greeting.steps, []);
  const follow = await (
    await chat(owner, 'why?', [{ question: 'service?', answer: 'cart' }])
  ).json();
  assert.equal(follow.answer, 'service? / cart / why?');
  const write = (value, kind='chat') =>
    fetch(origin + '/account/records/'+kind, {
      method: 'PUT',
      headers: {
        origin,
        cookie: sid,
        'X-Workspace': value,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ version: 0, value: [{ q: 'private' }] }),
    });
  assert.equal((await write('other')).status, 401);
  assert.equal((await write(owner)).status, 200);
  assert.equal((await write(owner,'runbooks')).status,200);
  assert.equal((await write('other','runbooks')).status,401);
  assert.deepEqual(await (await get('/account/status', sid)).json(), {
    signedIn: true,
  });
  assert.equal((await get('/api/state', sid)).status, 403);
  const second = (await post('/account/demo')).headers
    .get('set-cookie')
    .split(';')[0];
  assert.deepEqual(
    (await (await get('/account/me', second)).json()).records,
    {},
  );
  assert.equal((await post('/account/logout', sid)).status, 204);
  assert.deepEqual(await (await get('/account/status', sid)).json(), {
    signedIn: false,
  });
  assert.equal((await get('/account/me', sid)).status, 401);
  assert.deepEqual(await db.read(owner), {});
  app.locals.stop();
  server.removeAllListeners('request');
  const key =
    'pk_test_' + Buffer.from('example.clerk.accounts.dev$').toString('base64');
  const migrated = gateway(db, { origin, url: '', publishableKey: key });
  server.on('request', migrated);
  t.after(() => migrated.locals.stop());
  assert.equal((await (await get('/account/config')).json()).clerkKey, key);
  assert.equal((await get('/account/me', second)).status, 200);
  const invalid = await fetch(origin + '/account/login', {
    method: 'POST',
    headers: { origin, authorization: 'Bearer invalid' },
  });
  assert.equal(invalid.status, 401);
  assert.equal(invalid.headers.has('set-cookie'), false);
});

test('only operators see the current Workbench storefront notice through the account gateway', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'fulcrum-notice-'));
  const store = await createStore('file:' + path.join(dir, 'local.db'));
  const { createServer } = await import('node:http');
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const app = gateway(store, { origin, url: '', operators: ['operator'], noticeDir: dir });
  server.on('request', app);
  t.after(async () => {
    app.locals.stop();
    server.close();
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const notice = (sid = '') => fetch(origin + '/boutique-notice.json', {
    headers: { cookie: 'fulcrum_session=' + sid },
  }).then((r) => r.json());
  const operator = await store.login('operator', 60000);
  const other = await store.login('member', 60000);
  const file = path.join(dir, 'boutique-notice.json');
  await writeFile(file, JSON.stringify({ phase: 'outage', incidentId: 'inc-test' }));
  assert.deepEqual(await notice(), {});
  assert.deepEqual(await notice(other), {});
  assert.equal((await notice(operator)).incidentId, 'inc-test');
  await writeFile(file, JSON.stringify({ phase: 'recovered' }));
  assert.deepEqual(await notice(operator), { phase: 'recovered' });
});

test('Grafana can deliver alerts through the loopback gateway without a browser session', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'fulcrum-grafana-gateway-'));
  const db = await createStore('file:' + path.join(dir, 'local.db'));
  const { createServer } = await import('node:http');
  const backend = createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/api/webhooks/grafana') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(202, { 'content-type': 'application/json' }).end('{"accepted":true}');
  });
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  const backendOrigin = 'http://127.0.0.1:' + backend.address().port;
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const app = gateway(db, { origin, url: '', backend: backendOrigin });
  server.on('request', app);
  t.after(async () => {
    app.locals.stop();
    server.close();
    backend.close();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  const alert = await fetch(origin + '/api/webhooks/grafana', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"status":"firing"}',
  });
  assert.equal(alert.status, 202);
  assert.deepEqual(await alert.json(), { accepted: true });
  assert.equal((await fetch(origin + '/api/state')).status, 401);
});
