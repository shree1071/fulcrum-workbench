import test from 'node:test';
import assert from 'node:assert/strict';
import { discover } from './src/discover.ts';
import { withSources } from './src/sources.ts';

for (const [path, text, expected] of [
  [
    'compose.yaml',
    'services: {api: {environment: {DD_API_KEY: privateValue, OTEL_EXPORTER_OTLP_ENDPOINT: privateValue}}}',
    ['Datadog', 'OpenTelemetry'],
  ],
  [
    'deploy.yaml',
    'kind: Deployment\nmetadata: {name: api}\nspec: {template: {spec: {containers: [{env: [{name: SENTRY_DSN, valueFrom: {secretKeyRef: {name: privateValue}}}]}]}}}',
    ['Sentry'],
  ],
  ['package.json', '{"name":"api","dependencies":{"prom-client":"privateValue"}}', ['Prometheus']],
])
  test('discovery records safe source hints in ' + path, () => {
    const graph = discover([{ path, text }]);
    assert.deepEqual(graph.manifests.api, [path]);
    assert.deepEqual(graph.instruments.api, expected);
    assert.ok(!JSON.stringify(graph).includes('privateValue'));
  });
const trace = {
  nodes: [{ name: 'api', status: 'unknown', evidence: [] }],
  source: 'Repository configuration',
};
for (const demo of [true, false])
  test('separate access from usage, demo=' + demo, () => {
    const result = withSources(
      trace,
      {
        demo,
        connectors: [{ id: 'github', name: 'GitHub', status: 'connected', endpoint: 'privateValue' }],
        servers: [],
      },
      {
        graph: { manifests: { api: ['compose.yaml'] }, instruments: { api: ['Datadog'] } },
        label: 'https://github.com/org/repo',
        steps: [
          { tool: 'query_logs', error: 'privateValue', output: 'privateValue', evidence_id: 'EV-001' },
          { tool: 'github_list_prs', args: 'privateValue', evidence_id: 'EV-002' },
        ],
      },
    );
    assert.deepEqual(
      result.sources.map((s) => s.status),
      ['Imported', 'Declared', 'Failed', demo ? 'Sample' : 'Recorded'],
    );
    assert.equal(result.connections[0].status, demo ? 'Sample' : 'Connected');
    assert.ok(!JSON.stringify(result).includes('privateValue'));
  });

test('incident workspace repository and delivery are separate from API calls', () => {
  const result = withSources(
    trace,
    { demo: false, repository: 'team/shop', connectors: [], servers: [] },
    {
      incident: {
        slack_card: { delivered_live: false, alert_status: 'failed' },
        steps: [{ tool: 'query_metrics', evidence_id: 'EV-009' }],
      },
    },
  );
  assert.deepEqual(
    result.sources.map((s) => [s.name, s.status]),
    [
      ['GitHub', 'Configured'],
      ['Slack', 'Failed'],
      ['Metrics', 'Recorded'],
    ],
  );
  assert.equal(result.sources[0].url, 'https://github.com/team/shop');
});
