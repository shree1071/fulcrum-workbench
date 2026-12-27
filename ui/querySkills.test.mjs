import test from 'node:test';
import assert from 'node:assert/strict';
import { selectSkills, readSkill, queryText } from './src/querySkills.ts';
test('match intent and keep idle chat clean', () => {
  assert.deepEqual(selectSkills('hello'), []);
  assert.deepEqual(
    selectSkills('Grafana panels').map((s) => s.id),
    ['grafana', 'prometheus'],
  );
  assert.equal(selectSkills('payment timeout', true).length, 3);
  assert.equal(selectSkills('find errors in Loki logs').at(-1).id, 'loki');
});
test('explicit reference only for reading, never swallow an investigation', () => {
  assert.equal(readSkill('read skill for PromQL')?.id, 'prometheus');
  assert.equal(readSkill('/skill loki')?.id, 'loki');
  assert.equal(readSkill('read skill for Grafana and check payment'), undefined);
});
test('show actual query arguments, never fabricate them', () => {
  assert.equal(queryText({ args: '{"query":"up"}' }), 'up');
  assert.equal(queryText({ args: 'bad' }), '');
  assert.equal(queryText({ args: '{}' }), '');
});
