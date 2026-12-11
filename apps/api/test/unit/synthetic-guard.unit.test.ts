// Üretim koruması (41 §18.4): prod profilinde sentetik tesis varsa süreç başlamaz; diğer profillerde
// sorgu hiç çalışmaz. Gerçek veritabanı yerine sorguyu kaydeden sahte Kysely kullanılır.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler, type QueryResult } from 'kysely';
import type { Database } from '../../src/platform/database.js';
import { assertNoSyntheticData } from '../../src/platform/synthetic-guard.js';

function fakeDb(count: number): { db: Kysely<Database>; queries: string[] } {
  const queries: string[] = [];
  const db = new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
      createDriver: () => ({
        init: () => Promise.resolve(),
        destroy: () => Promise.resolve(),
        beginTransaction: () => Promise.resolve(),
        commitTransaction: () => Promise.resolve(),
        rollbackTransaction: () => Promise.resolve(),
        releaseConnection: () => Promise.resolve(),
        acquireConnection: () =>
          Promise.resolve({
          executeQuery: <R>(q: { sql: string }): Promise<QueryResult<R>> => {
            queries.push(q.sql);
            return Promise.resolve({ rows: [{ n: count } as R] });
          },
          streamQuery: () => {
            throw new Error('yok');
          },
          }),
      }),
    },
  });
  return { db, queries };
}

test('prod profilinde sentetik tesis varsa başlatma durur', async () => {
  const dirty = fakeDb(7);
  await assert.rejects(assertNoSyntheticData(dirty.db, 'prod'), /sentetik/);
  assert.equal(dirty.queries.length, 1);
  assert.match(dirty.queries[0] ?? '', /catalog\.synthetic_place_count\(\)/);
  const clean = fakeDb(0);
  await assertNoSyntheticData(clean.db, 'prod');
});

test('prod dışı profillerde sorgu çalışmaz', async () => {
  for (const profile of ['local', 'ci', 'staging'] as const) {
    const f = fakeDb(7);
    await assertNoSyntheticData(f.db, profile);
    assert.equal(f.queries.length, 0, profile);
  }
});
