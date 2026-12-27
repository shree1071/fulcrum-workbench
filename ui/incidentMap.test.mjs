import test from 'node:test';
import assert from 'node:assert/strict';
import { incidentRoute } from './src/incidentMap.ts';
const incident = { workload: 'paymentservice', alert_name: 'WebsiteDown' };
const nodes = ['loadgenerator', 'frontend', 'checkout', 'payment'].map((name, i) => ({
  name,
  status: i ? 'down' : 'unknown',
  evidence: [],
}));
test('show the monitored chain from the suspected service towards the entry point', () => {
  const trace = { target: 'payment', nodes };
  assert.deepEqual(
    incidentRoute(incident, trace).map((n) => n.name),
    ['payment', 'checkout', 'frontend'],
  );
  assert.equal(nodes[0].name, 'loadgenerator');
});
test('no unrelated path or invented failures for missing telemetry', () => {
  assert.deepEqual(incidentRoute(incident, undefined), [
    { name: 'paymentservice', status: 'unknown', evidence: [] },
  ]);
  assert.equal(incidentRoute(incident, { target: 'other', nodes }).length, 1);
});
test('include a failed dependency below the targeted caller', () => {
  assert.deepEqual(
    incidentRoute(incident, { target: 'checkout', fault: 'payment', nodes }).map((n) => n.name),
    ['payment', 'checkout', 'frontend'],
  );
});
