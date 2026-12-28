import test from 'node:test';
import assert from 'node:assert/strict';
import { bindProject, serviceId } from './src/boutique.ts';
const graph = {
  nodes: ['frontend', 'paymentservice', 'redis-cart'],
  edges: [
    ['frontend', 'paymentservice'],
    ['paymentservice', 'redis-cart'],
  ],
  manifests: { paymentservice: ['deployment.yml'] },
  instruments: { paymentservice: ['OpenTelemetry'] },
  reasons: { 'frontend/paymentservice': 'PAYMENT_ADDR' },
};
for (const [label, expected] of [
  ['https://github.com/Team/Shop', true],
  ['https://github.com/team/shop.git', true],
  ['https://github.com/team/shop-other', false],
  ['shop', false],
  ['https://github.com/team/shop/tree/other', false],
])
  test('scope ' + label, () => {
    const project = bindProject({ graph, label }, 'team/shop');
    assert.equal(!!project, expected);
    if (project) {
      assert.deepEqual(project.graph.nodes, ['frontend', 'payment', 'inventory']);
      assert.equal(project.graph.reasons['frontend/payment'], 'PAYMENT_ADDR');
      assert.deepEqual(project.graph.instruments.payment, ['OpenTelemetry']);
      assert.deepEqual(project.graph.manifests.payment, ['deployment.yml']);
      assert.equal(graph.nodes[1], 'paymentservice');
    }
  });
test('only map known workload aliases', () => assert.equal(serviceId('customservice'), 'customservice'));

test('a confirmed 500 reaches the graph before cached telemetry catches up', async () => {
  const { storefrontFrame } = await import('./src/boutique.ts');
  const at = Date.now();
  const frame = {
    checked_at: new Date(at - 2000).toISOString(), healthy: true, http_status: 200,
    services: ['frontend', 'currency', 'payment'].map(name => ({ name, status: 'healthy' })),
    edges: [{ from: 'checkout', to: 'currency', healthy: true }],
  };
  const outage = { phase: 'outage', at };
  const down = storefrontFrame(frame, outage);
  assert.equal(down.http_status, 500);
  assert.equal(down.healthy, false);
  assert.deepEqual(down.services.map(s => s.status), ['down', 'down', 'healthy']);
  assert.equal(down.services[1].is_origin, true);
  assert.equal(down.edges[0].healthy, false);
  assert.equal(frame.services[0].status, 'healthy');
  assert.equal(frame.edges[0].healthy, true);
  for (const phase of ['started', 'recovering', 'recovered']) {
    assert.equal(storefrontFrame(frame, { phase, at }), frame);
  }
  const cached = { ...frame, checked_at: new Date(at + 2000).toISOString() };
  assert.equal(storefrontFrame(cached, outage).http_status, 500);
  const fresh = { ...frame, checked_at: new Date(at + 9000).toISOString() };
  assert.equal(storefrontFrame(fresh, outage), fresh);
  const stillDown = { ...fresh, healthy: false, http_status: 500 };
  assert.equal(storefrontFrame(stillDown, outage).services[1].status, 'down');
  assert.equal(storefrontFrame(null, outage), null);
});
