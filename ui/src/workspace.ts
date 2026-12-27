export const accounts = (import.meta as unknown as { env: { MODE: string } }).env.MODE === 'accounts';
type Kind = 'chat' | 'graph' | 'health' | 'runbooks';
type Row = { value: unknown; version: number };
export type Account = {
  owner: string;
  operator: boolean;
  expires: string;
  records: Partial<Record<Kind, Row>>;
};
export let account: Account | undefined;
export const sandbox = () => accounts && !account?.operator;
const pending = new Map<Kind, unknown>();
const saving = new Set<Kind>();
export const readRecord = (kind: Kind) => account?.records[kind]?.value;
export function receive(next: Account) {
  if (!account) {
    account = next;
    return;
  }
  if (next.owner !== account.owner || next.operator !== account.operator) {
    location.reload();
    return;
  }
  account.expires = next.expires;
  for (const kind of Object.keys(next.records) as Kind[]) {
    if (!pending.has(kind) && next.records[kind]!.version > (account.records[kind]?.version ?? 0)) {
      account.records[kind] = next.records[kind];
      window.dispatchEvent(new Event('workspace:' + kind));
    }
  }
}
export function saveRecord(kind: Kind, value: unknown) {
  if (!account) return;
  if (JSON.stringify(value) === JSON.stringify(readRecord(kind))) return;
  account.records[kind] = { value, version: account.records[kind]?.version ?? 0 };
  pending.set(kind, value);
  void flush(kind);
}
async function flush(kind: Kind) {
  if (!account || saving.has(kind) || !pending.has(kind)) return;
  saving.add(kind);
  const value = pending.get(kind);
  const record = account.records[kind]!;
  try {
    const response = await fetch('/account/records/' + kind, {
      method: 'PUT',
      keepalive: JSON.stringify(value).length < 12000,
      headers: { 'Content-Type': 'application/json', 'X-Workspace': account.owner },
      body: JSON.stringify({ value, version: record.version }),
    });
    if (response.status === 401) {
      location.reload();
      return;
    }
    if (!response.ok)
      throw Error(
        response.status === 409
          ? 'Another session changed this workspace. Copy unsaved edits before refreshing.'
          : 'Local save failed. Keep this tab open while Fulcrum retries.',
      );
    account.records[kind]!.version = (await response.json()).version;
    if (pending.get(kind) === value) pending.delete(kind);
    window.dispatchEvent(new Event('workspace:saved'));
  } catch (e) {
    window.dispatchEvent(
      new CustomEvent('workspace:error', { detail: e instanceof Error ? e.message : 'Local save failed' }),
    );
    setTimeout(() => void flush(kind), 5000);
    return;
  } finally {
    saving.delete(kind);
  }
  void flush(kind);
}
export function hasPending() {
  return pending.size > 0;
}
if (accounts)
  window.addEventListener('beforeunload', (event) => {
    if (hasPending()) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
