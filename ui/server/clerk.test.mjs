import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPair, SignJWT } from 'jose';
import { clerkAuth } from './clerk.mjs';

test('only current sessions from the configured Clerk instance and app origin are valid', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const origin = 'http://127.0.0.1:8787';
  const issuer = 'https://example.clerk.accounts.dev';
  const key = 'pk_test_' + Buffer.from('example.clerk.accounts.dev$').toString('base64');
  const auth = clerkAuth(key, origin, publicKey);
  const sign = (claims = {}) =>
    new SignJWT({
      sub: 'user_123',
      sid: 'sess_123',
      iss: issuer,
      azp: origin,
      exp: Math.floor(Date.now() / 1000) + 60,
      ...claims,
    })
      .setProtectedHeader({ alg: 'RS256' })
      .sign(privateKey);
  assert.equal((await auth.verify(await sign())).sub, 'user_123');
  for (const claims of [
    { azp: 'https://other.example' },
    { azp: null },
    { iss: 'https://other.clerk.accounts.dev' },
    { exp: 1 },
    { sid: null },
    { sub: 'demo:123' },
    { sts: 'pending' },
  ]) {
    await assert.rejects(auth.verify(await sign(claims)));
  }
});
