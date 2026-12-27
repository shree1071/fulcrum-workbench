import test from 'node:test';
import assert from 'node:assert/strict';
import { readRoute, routeURL } from './src/routes.ts';
for (const page of [
  'landing',
  'dashboard',
  'graph',
  'investigations',
  'reports',
  'runbooks',
  'faults',
  'models',
  'mcp',
  'policies',
  'slack_prs',
  'telemetry',
  'eval',
  'docs',
]) {
  test('deep link ' + page, () => assert.equal(readRoute(routeURL({ page })).page, page));
}
for (const route of [
  { page: 'graph', view: 'project' },
  { page: 'graph', service: 'checkout' },
  { page: 'investigations', tab: 'checks' },
  { page: 'slack_prs', tab: 'pr' },
  { page: 'slack_prs', tab: 'slack', incident: 'id/2' },
  { page: 'mcp', connector: 'github' },
]) {
  test('restore ' + JSON.stringify(route), () => assert.deepEqual(readRoute(routeURL(route)), route));
}
test('invalid routes are ignored', () =>
  assert.deepEqual(readRoute('/?workspace=graph&view=bad&tab=pr'), { page: 'graph' }));
