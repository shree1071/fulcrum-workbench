import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createStore } from './store.mjs';

test('local data survives restart, is isolated and replays after outage', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'fulcrum-'));
  const url = 'file:' + path.join(dir, 'local.db');
  let store = await createStore(url);
  t.after(async () => {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const user = 'a';
  const session = await store.login(user, 60000);
  assert.equal((await store.session(session)).owner, user);
  await store.write(user, 'chat', [{ q: 'first' }], 0);
  await assert.rejects(store.write(user, 'chat', [], 0), /conflict/);
  await assert.rejects(
    store.sync(user, async () => {
      throw Error('offline');
    }),
  );
  await store.close();
  store = await createStore(url);
  assert.deepEqual((await store.read(user)).chat.value, [{ q: 'first' }]);
  assert.deepEqual(await store.read('b'), {});
  const writes = [];
  await store.sync(user, async (row) => {
    if (!row) return [];
    writes.push(row);
    await store.write(user, 'chat', [{ q: 'second' }], row.version);
  });
  await store.sync(user, async (row) => (row ? writes.push(row) : []));
  await store.sync(user, async (row) => (row ? writes.push(row) : []));
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].value, [{ q: 'second' }]);
  const restored = [{q:'reopened',incidentId:'rca-1',draft:'Saved report'}];
  await store.sync(user,async () => [
    { owner_id:'someone-else',kind:'graph',value:{},version:1 },
    { owner_id:user,kind:'chat',value:restored,version:writes[1].version+1 },
  ]);
  assert.deepEqual((await store.read(user)).chat.value,restored);
  assert.equal((await store.read(user)).graph,undefined);
  await store.logout(session);
  assert.equal(await store.session(session), null);
  assert.equal(await store.session(await store.login('b', -10)), null);
});
