import assert from 'node:assert/strict';
import test from 'node:test';
import { mapFocus } from './src/mapFocus.ts';
test('immediate currency impact distinguishes callers at risk from measured failures', async () => {
  const { callersAtRisk } = await import('./src/mapFocus.ts');
  const links = [
    ['frontend', 'checkout'], ['checkout', 'currency'], ['catalog', 'currency'], ['checkout', 'cart'],
    ['recommendation', 'catalog'],
  ].map(([from, to]) => ({ from, to }));
  const services = ['frontend', 'currency', 'checkout', 'catalog', 'cart', 'recommendation'].map((name, i) =>
    ({ name, status: i < 2 ? 'down' : 'healthy' }));
  assert.deepEqual([...callersAtRisk(services, links, 'currency')].sort(), ['catalog', 'checkout']);
  services[2].status = 'degraded';
  assert.deepEqual([...callersAtRisk(services, links, 'currency')], ['catalog']);
  assert.equal(callersAtRisk(services, links, '').size, 0);
});
const edges = [
  ['web', 'api'],
  ['api', 'payment'],
  ['payment', 'db'],
  ['db', 'payment'],
  ['api', 'cart'],
].map(([from, to]) => ({ from, to }));
for (const [target, callers, direct] of [
  ['payment', ['api', 'web', 'db'], ['db']],
  ['web', [], ['api']],
  ['isolated', [], []],
]) {
  test('focus ' + target + ' without unrelated branches or cycles', () => {
    const focus = mapFocus(edges, target);
    assert.deepEqual([...focus.callers].sort(), callers.sort());
    assert.deepEqual(focus.dependencies, direct);
    assert.equal(focus.links.has('api>cart'), false);
  });
}
