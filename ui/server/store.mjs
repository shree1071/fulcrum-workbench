import { PrismaClient } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
const digest = (value) => createHash('sha256').update(value).digest('hex');

export async function createStore(url) {
  const db = new PrismaClient(url ? { datasourceUrl: url } : {});
  await db.$executeRawUnsafe(
    'CREATE TABLE IF NOT EXISTS Session (digest TEXT PRIMARY KEY, owner TEXT NOT NULL, expires DATETIME NOT NULL)',
  );
  await db.$executeRawUnsafe(
    'CREATE TABLE IF NOT EXISTS Record (owner TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, version BIGINT NOT NULL, dirty BOOLEAN NOT NULL, PRIMARY KEY(owner,kind))',
  );
  async function read(owner) {
    const rows = await db.record.findMany({ where: { owner } });
    return Object.fromEntries(
      rows.map((r) => [r.kind, { value: JSON.parse(r.body), version: Number(r.version) }]),
    );
  }
  return {
    close: () => db.$disconnect(),
    async login(owner, ttl) {
      await db.session.deleteMany({ where: { expires: { lte: new Date() } } });
      await db.$executeRaw`DELETE FROM Record WHERE owner LIKE 'demo:%' AND owner NOT IN (SELECT owner FROM Session)`;
      const id = randomBytes(32).toString('hex');
      await db.session.create({ data: { digest: digest(id), owner, expires: new Date(Date.now() + ttl) } });
      return id;
    },
    session: (id) => db.session.findFirst({ where: { digest: digest(id), expires: { gt: new Date() } } }),
    async logout(id) {
      const where = { digest: digest(id) };
      const session = await db.session.findUnique({ where });
      await db.session.deleteMany({ where });
      if (session?.owner.startsWith('demo:')) await db.record.deleteMany({ where: { owner: session.owner } });
    },
    read,
    async write(owner, kind, value, expected) {
      const version = Math.max(Date.now(), expected + 1);
      const data = {
        body: JSON.stringify(value),
        version: BigInt(version),
        // Runbook procedures and operator notes stay in the local account store.
        dirty: kind !== 'runbooks' && !owner.startsWith('demo:'),
      };
      if (expected === 0) {
        try {
          await db.record.create({ data: { owner, kind, ...data } });
        } catch (e) {
          if (e.code === 'P2002') throw Error('conflict');
          throw e;
        }
      } else {
        const result = await db.record.updateMany({
          where: { owner, kind, version: BigInt(expected) },
          data,
        });
        if (!result.count) throw Error('conflict');
      }
      return version;
    },
    async sync(owner, remote) {
      if (owner.startsWith('demo:')) return;
      const dirty = await db.record.findMany({ where: { owner, dirty: true } });
      for (const row of dirty) {
        await remote({
          owner_id: owner,
          kind: row.kind,
          value: JSON.parse(row.body),
          version: Number(row.version),
        });
        await db.record.updateMany({
          where: { owner, kind: row.kind, version: row.version },
          data: { dirty: false },
        });
      }
      for (const row of await remote()) {
        if (row.kind === 'runbooks' || row.owner_id !== owner || !Number.isSafeInteger(row.version)) continue;
        const args = [owner, row.kind, JSON.stringify(row.value), BigInt(row.version)];
        await db.$executeRaw`INSERT INTO Record (owner,kind,body,version,dirty)
      VALUES (${args[0]},${args[1]},${args[2]},${args[3]},0)
      ON CONFLICT(owner,kind) DO UPDATE SET body=excluded.body, version=excluded.version
      WHERE Record.dirty=0 AND Record.version < excluded.version`;
      }
    },
  };
}
