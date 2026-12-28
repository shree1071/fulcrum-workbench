import type { Account } from './workspace';

// Only resume a session returned by the gateway after Clerk confirms the same user.
export function canResume(session: Account | undefined, userId: string | null | undefined, now = Date.now()): session is Account {
  return !!session && session.owner === userId && Date.parse(session.expires) > now + 10000;
}
