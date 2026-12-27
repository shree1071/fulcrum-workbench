import test from 'node:test';
import assert from 'node:assert/strict';
import { latest, usableSnapshot, reconcile } from './src/graphState.ts';
const now = Date.parse('2026-12-26T00:01:00Z');
const current = {
  source: 'prometheus',
  checked: new Date(now).toISOString(),
  health: { api: 'down' },
  evidence: { api: ['error'] },
  impact: { api: ['web'] },
};
for (const [age, stale] of [
  [10000, false],
  [31000, true],
  [NaN, true],
  [-60000, true],
])
  test('signal age ' + age, () => {
    const next = { ...current, checked: new Date(now - age).toString() };
    const result = usableSnapshot(next, now);
    assert.equal(result.health.api, stale ? 'unknown' : 'down');
    if (stale) assert.deepEqual(result.impact, {});
    assert.equal(current.health.api, 'down');
  });
test('late frames cannot resurrect a recovered failure', () => {
  const recovered = { ...current, checked: new Date(now + 5000).toISOString(), health: { api: 'up' } };
  assert.equal(latest(recovered, current), recovered);
  assert.equal(latest(current, recovered), recovered);
});
test('complete refresh replaces outdated edges, preserving selected runtime and historical graph', () => {
  const old = {
    nodes: ['web', 'sql'],
    edges: [['web', 'sql']],
    source: 'docker',
    instruments: { web: ['Datadog'] },
  };
  const next = { nodes: ['web', 'db'], edges: [['web', 'db']], instruments: { web: ['Sentry'] } };
  const { graph, changes } = reconcile(old, next, now);
  assert.equal(graph.source, 'docker');
  assert.deepEqual(graph.edges, next.edges);
  assert.deepEqual(old.edges, [['web', 'sql']]);
  assert.equal(changes.added.length, 3);
  assert.equal(changes.removed.length, 3);
});

test('Lory only refreshes follow-ups against the same import and an existing service', async () => {
  const { followupGraph } = await import('./src/graphState.ts');
  const old = { origin: 'shop', importedAt: 'earlier', nodes: ['web'], simulation: 'web' };
  const next = { origin: 'shop', importedAt: 'later', nodes: ['web', 'db'] };
  assert.equal(followupGraph(old, next, 'web'), next);
  assert.equal(followupGraph(old, { ...next, origin: 'other' }, 'web'), undefined);
  assert.equal(followupGraph(old, { ...next, nodes: ['db'] }, 'web'), undefined);
  assert.equal(followupGraph(old, old, 'web'), old);
});
