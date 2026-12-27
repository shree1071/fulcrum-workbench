import test from 'node:test';
import assert from 'node:assert/strict';
import { investigationContext } from './src/investigation.ts';
import { projectHealth } from './src/boutique.ts';
test('keep the evidence path but omit graph UI data from the model request', () => {
  const t = {
    nodes: [
      {
        name: 'checkout',
        status: 'down',
        errors: Array(400).fill(95),
        evidence: ['95% errors'],
        reason: 'checkout.yaml',
      },
    ],
    target: 'checkout',
    source: 'test',
    checked: 'today',
    connections: [{ name: 'unused' }],
    sources: [{ name: 'GitHub', status: 'Imported', detail: 'revision 123' }],
    callers: [],
  };
  const s = investigationContext(t);
  assert.ok(s.includes('checkout.yaml') && s.includes('95% errors') && s.includes('revision 123'));
  assert.ok(!s.includes('unused') && !s.includes('errors":['));
});
test('only explicitly matched repo gets sample health, propagate possible impact across cycles', () => {
  const g = {
    nodes: ['checkoutservice', 'paymentservice', 'email'],
    edges: [
      ['checkoutservice', 'paymentservice'],
      ['paymentservice', 'checkoutservice'],
    ],
  };
  const s = projectHealth(g, {
    checked_at: 'now',
    services: [{ name: 'payment', status: 'down', error_pct: 95, rps: 2, p95_ms: 250 }],
  });
  assert.equal(s.health.email, 'unknown');
  assert.equal(s.health.paymentservice, 'down');
  assert.deepEqual(s.impact.paymentservice, ['checkoutservice']);
  assert.ok(s.evidence.paymentservice.includes('95% errors'));
});
