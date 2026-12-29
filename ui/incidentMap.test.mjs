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

test('storefront map uses recorded availability, HTTP and log evidence', async () => {
  const { storefrontMap } = await import('./src/incidentMap.ts');
  const record = {
    scenario_id: 'boutique-cart-demo', workload: 'cartservice', namespace: 'boutique-cart-demo',
    steps: [
      {tool:'podchaos',output:'pod-failure AllInjected=True boutique-cart-demo/cartservice-abc'},
      {tool:'deployments',output:'frontend ready 1/1, cartservice ready 0/1'},
      {tool:'storefront',output:'GET / HTTP 500 could not retrieve cart'},
      {tool:'frontend_logs',output:'could not retrieve cart (gRPC Unavailable)'},
    ],
    root_causes: [{suggested_action: 'Run demo-cart recover'}],
  };
  const map = storefrontMap(record);
  assert.equal(map.frontend, '1/1 ready');
  assert.equal(map.dependency, '0/1 ready');
  assert.equal(map.http, 'HTTP 500');
  assert.equal(map.error, 'gRPC Unavailable');
  assert.equal(map.injected, true);
  assert.doesNotMatch(JSON.stringify(map), /demo|attack/i);
  const currency = storefrontMap({...record, scenario_id:'boutique-currency-demo',namespace:'boutique',
    workload:'currencyservice',steps:[{tool:'deployments',output:'frontend ready 1/1, currencyservice ready 1/1'}]});
  assert.equal(currency.http, undefined);
  assert.equal(currency.dependency, '1/1 ready');
  assert.equal(currency.injected, false);
  assert.equal(currency.error, undefined);
  assert.equal(storefrontMap(incident), undefined);
});
