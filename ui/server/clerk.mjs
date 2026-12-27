import { createRemoteJWKSet, jwtVerify } from 'jose';

// Trust only the issuer configured by the server operator, never a token-supplied URL.
export function clerkAuth(publishableKey, origin, verificationKey) {
  const encoded = publishableKey.match(/^pk_(?:test|live)_([\w+/=-]+)$/)?.[1];
  const host = encoded && Buffer.from(encoded, 'base64').toString('utf8');
  if (!host || !/^[a-z0-9.-]+\$$/i.test(host)) throw Error('Invalid Clerk publishable key');
  const issuer = 'https://' + host.slice(0, -1);
  const key = verificationKey ?? createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json'));
  return {
    issuer,
    async verify(token) {
      const { payload } = await jwtVerify(token, key, {
        issuer,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'sub', 'sid', 'azp'],
      });
      if (
        payload.azp !== origin ||
        !/^user_[a-zA-Z0-9]+$/.test(payload.sub) ||
        typeof payload.sid !== 'string' ||
        !payload.sid.startsWith('sess_') ||
        payload.sts === 'pending'
      )
        throw Error('Invalid Clerk session');
      return payload;
    },
  };
}
