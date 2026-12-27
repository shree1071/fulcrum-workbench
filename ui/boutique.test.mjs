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
