// On real Postgres, postgres.js used to JSON-encode parameters that call sites had already encoded,
// so rule params were stored as a quoted string and every rule was skipped as "missing".
import { describe, expect, it } from 'vitest';
import { pgliteDb, serializeJsonParam } from '../src/store/db.js';
import { loadMigrations, migrate } from '../src/store/migrate.js';

describe('JSON parameters on real Postgres', () => {
  it('passes an already-encoded string through untouched', () => {
    expect(serializeJsonParam('{"days":3}')).toBe('{"days":3}');
    expect(serializeJsonParam({ days: 3 })).toBe('{"days":3}');
  });

  it('migration 006 repairs double-encoded values and leaves objects alone', async () => {
    const db = await pgliteDb();
    const all = loadMigrations();
    await migrate(db, all.filter((m) => m.version < 6));
    await db.query(`INSERT INTO connections (id, kind, details) VALUES ('bad', 'bad', to_jsonb($1::text))`, ['{"x":1}']);
    await db.query(`INSERT INTO connections (id, kind, details) VALUES ('good', 'good', $1::jsonb)`, ['{"x":2}']);
    await migrate(db, all);
    const rows = await db.query<{ id: string; t: string; x: number }>(
      `SELECT id, jsonb_typeof(details) AS t, (details->>'x')::int AS x FROM connections ORDER BY id`,
    );
    expect(rows).toEqual([
      { id: 'bad', t: 'object', x: 1 },
      { id: 'good', t: 'object', x: 2 },
    ]);
    await db.close();
  });
});
