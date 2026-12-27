import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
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
