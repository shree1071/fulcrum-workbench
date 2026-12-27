import { test } from 'node:test';
import assert from 'node:assert/strict';
import { traceGraph, traceTelemetry, withIncident, pathEvent } from './src/investigation.ts';

const graph = {
  project: 'demo',
  nodes: ['web', 'checkout', 'pay', 'jobs', 'db', 'isolated'],
  edges: [
    ['web', 'checkout'],
    ['checkout', 'pay'],
    ['jobs', 'pay'],
    ['pay', 'db'],
    ['db', 'checkout'],
  ],
};
const snapshot = {
  source: 'Simulation',
  checked: '2026-01-01T00:00:00Z',
  health: { pay: 'down', db: 'unknown', web: 'up', checkout: 'degraded', jobs: 'scaled', isolated: 'down' },
  evidence: { pay: ['test outage'] },
};
test('traces callers and dependencies without crossing scaled nodes or revisiting a cycle', () => {
  const trace = traceGraph(graph, snapshot, 'checkout');
  assert.deepEqual(
    trace.nodes.map((n) => n.name),
    ['web', 'checkout', 'pay'],
  );
  assert.deepEqual(trace.callers.sort(), ['checkout', 'db', 'web']);
  assert.equal(trace.nodes[0].status, 'up');
  assert.deepEqual(trace.nodes.at(-1).evidence, ['test outage']);
  assert.equal(traceGraph(graph, snapshot, 'missing'), undefined);
});
test('no unhealthy signal never invents an outage', () => {
  const trace = traceGraph(graph, { ...snapshot, health: {} }, 'isolated');
  assert.equal(trace.fault, undefined);
  assert.equal(trace.nodes[0].status, 'unknown');
  assert.deepEqual(trace.callers, []);
});
test('join only known telemetry aliases and keep the capture time', () => {
  const snap = {
    checked_at: '2026-01-01T00:00:00Z',
    services: [
      { name: 'checkout', status: 'degraded' },
      { name: 'payment', status: 'down', p95_ms: 98, rps: 3, error_pct: 75 },
    ],
    edges: [{ from: 'checkout', to: 'payment' }],
  };
  const trace = traceTelemetry(snap, 'paymentservice', true);
  assert.equal(trace.checked, snap.checked_at);
  assert.equal(trace.fault, 'payment');
  assert.match(trace.nodes.at(-1).evidence.join(' '), /75%/);
  assert.equal(traceTelemetry(snap, 'shippingservice', true), undefined);
});

test('labels incident changes separately from captured service health', () => {
  const path = traceGraph(graph, snapshot, 'checkout');
  const result = withIncident(path, {
    id: 'inc-one',
    started_at: '2025-10-01T00:00:00Z',
    alert_name: 'checkout timeout',
    root_causes: [{ change_ref: 'deploy-432', summary: 'suspected deploy' }],
    steps: [],
    data_gaps: ['Logs missing'],
  });
  assert.equal(result.alert.change, 'deploy-432');
  assert.equal(result.alert.gaps[0], 'Logs missing');
  const ev = pathEvent(result);
  assert.equal(ev.evidence_id, 'EV-000');
  assert.deepEqual(JSON.parse(ev.output).edges, [
    ['web', 'checkout'],
    ['checkout', 'pay'],
  ]);
  assert.equal(result.fault, 'pay');
});
