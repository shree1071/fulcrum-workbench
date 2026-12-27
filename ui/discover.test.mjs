import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { discover } from './src/discover.ts';

test('checkout depends on redis using both Compose dependency syntaxes', () => {
  const graph = discover([
    { path: 'docker-compose.yml', text: readFileSync('../demo-ecommerce/docker-compose.yml', 'utf8') },
  ]);
  assert.deepEqual(graph.edges.sort(), [
    ['checkout-api', 'redis'],
    ['storefront', 'checkout-api'],
  ]);
  assert.equal(graph.project, 'fulcrum-ecommerce');
});
test('matches Kubernetes endpoints and local package dependencies only', () => {
  const g = discover([
    {
      path: 'deploy.yaml',
      text: 'kind: Deployment\nmetadata: {name: web}\nspec: {template: {spec: {containers: [{env: [{name: API_URL, value: "http://api:80"}]}]}}}\n---\nkind: Service\nmetadata: {name: api}',
    },
    { path: 'lib/package.json', text: '{"name":"lib"}' },
    { path: 'worker/package.json', text: '{"name":"worker","dependencies":{"lib":"*","external":"1"}}' },
  ]);
  assert.deepEqual(g.edges.sort(), [
    ['web', 'api'],
    ['worker', 'lib'],
  ]);
});

test('outage preview traces callers but leaves unrelated dependencies alone', async () => {
  const { previewOutage } = await import('./src/discover.ts');
  const snapshot = previewOutage(
    {
      nodes: ['web', 'api', 'db', 'auth'],
      edges: [
        ['web', 'api'],
        ['api', 'db'],
        ['web', 'auth'],
        ['api', 'web'],
      ],
    },
    'db',
  );
  assert.deepEqual(snapshot.impact.db, ['api', 'web']);
  assert.equal(snapshot.health.web, 'up');
  assert.equal(snapshot.health.db, 'down');
});

const helm = {
  path: 'helm-chart/templates/adservice.yaml',
  text: '{{- if .Values.ad.create }}\nkind: Deployment\nmetadata: {name: {{ .Values.ad.name }}}\n{{- end }}',
};
const deployed = {
  path: 'kubernetes-manifests/web.yaml',
  text: 'kind: Deployment\nmetadata: {name: web}\nspec: {template: {spec: {containers: [{env: [{name: AD_SERVICE_ADDR, value: "ad:9555"}]}]}}}\n---\nkind: Service\nmetadata: {name: ad}',
};
test('mixed Helm, Kubernetes and release manifests preserve provenance without duplicate labels', () => {
  const graph = discover([helm, deployed, { ...deployed, path: 'release/kubernetes-manifests.yaml' }]);
  assert.deepEqual(graph.nodes, ['ad', 'web']);
  assert.deepEqual(graph.edges, [['web', 'ad']]);
  assert.equal(graph.reasons['web/ad'], 'AD_SERVICE_ADDR');
  assert.equal(graph.manifests.web.length, 2);
  assert.deepEqual(graph.skippedTemplates, [helm.path]);
});
for (const [name, files, error] of [
  ['Helm only', [helm], /helm template/],
  [
    'broken plain YAML alongside Helm',
    [helm, { path: 'broken.yaml', text: 'services: {web: [oops' }],
    /Cannot parse broken.yaml/,
  ],
])
  test(name, () => assert.throws(() => discover(files), error));
test('plain manifests in templates folders still import', () =>
  assert.deepEqual(discover([{ ...deployed, path: 'templates/web.yaml' }]).nodes, ['ad', 'web']));
