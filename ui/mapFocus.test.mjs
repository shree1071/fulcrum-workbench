import assert from 'node:assert/strict';
import test from 'node:test';
import { mapFocus } from './src/mapFocus.ts';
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
