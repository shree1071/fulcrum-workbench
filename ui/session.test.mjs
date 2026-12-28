import test from 'node:test';
import assert from 'node:assert/strict';
import { canResume } from './src/session.ts';

test('only reuse a current gateway session for the signed-in Clerk user', () => {
  const now = Date.now();
  const session = { owner: 'user_A', expires: new Date(now + 40000).toISOString() };
  assert.equal(canResume(session, 'user_A', now), true);
  assert.equal(canResume(session, 'user_B', now), false);
  assert.equal(canResume(session, null, now), false);
  assert.equal(canResume(undefined, 'user_A', now), false);
  assert.equal(canResume(session, 'user_A', now + 41000), false);
  assert.equal(canResume({ ...session, expires: 'invalid' }, 'user_A', now), false);
});
