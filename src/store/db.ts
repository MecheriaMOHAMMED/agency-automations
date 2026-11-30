// A minimal database handle that works the same on real Postgres (postgres.js) and on
// in-memory or file-backed PGlite (tests and local development). Positional $1 parameters only.
import { mkdirSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import postgres from 'postgres';

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  /** Runs one or more statements without parameters. */
  exec(sql: string): Promise<void>;
  /** Runs `fn` in a transaction. Nested calls join the outer transaction. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

interface PgliteLike {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
}

function wrapPglite(pg: PgliteLike, root: PGlite | null): Db {
  const db: Db = {
    query: async <T>(sql: string, params: readonly unknown[] = []) => (await pg.query<T>(sql, [...params])).rows,
    exec: async (sql) => {
      await pg.exec(sql);
    },
    transaction: (fn) =>
      root ? root.transaction((tx) => fn(wrapPglite(tx as unknown as PgliteLike, null))) : fn(db),
    close: async () => {
      if (root) await root.close();
    },
  };
  return db;
}

/** In-memory (no dataDir) or file-backed PGlite. */
export async function pgliteDb(options: { dataDir?: string; loadDataDir?: Blob | File } = {}): Promise<Db & { pglite: PGlite }> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (options.dataDir) mkdirSync(options.dataDir, { recursive: true });
  const pg = new PGlite({
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    ...(options.loadDataDir ? { loadDataDir: options.loadDataDir } : {}),
  });
  await pg.waitReady;
  return Object.assign(wrapPglite(pg as unknown as PgliteLike, pg), { pglite: pg });
}

type Sql = postgres.Sql | postgres.TransactionSql;

function wrapPostgres(sql: Sql, root: postgres.Sql | null): Db {
  const db: Db = {
    query: async <T>(text: string, params: readonly unknown[] = []) =>
      (await sql.unsafe(text, params as postgres.ParameterOrJSON<never>[])) as unknown as T[],
    exec: async (text) => {
      await sql.unsafe(text);
    },
    transaction: async <T>(fn: (tx: Db) => Promise<T>): Promise<T> =>
      root ? ((await root.begin((tx) => fn(wrapPostgres(tx, null)))) as T) : fn(db),
    close: async () => {
      if (root) await root.end({ timeout: 5 });
    },
  };
  return db;
}

/**
 * JSON parameters arrive already encoded (call sites pass `JSON.stringify(...)` with a `::jsonb` cast,
 * which PGlite stores as-is). postgres.js would stringify them a second time and store a JSON string
 * instead of an object, so strings pass through untouched here.
 */
export const serializeJsonParam = (x: unknown): string => (typeof x === 'string' ? x : JSON.stringify(x));

/** A pooled connection to a real Postgres server. */
export function postgresDb(url: string): Db {
  const sql = postgres(url, {
    max: 5,
    types: {
      json: { to: 114, from: [114, 3802], serialize: serializeJsonParam, parse: (x: string) => JSON.parse(x) },
    } as never,
    ssl: url.includes('sslmode=disable') || /@(localhost|127\.0\.0\.1|[^/]*\.railway\.internal)/.test(url) ? false : 'prefer',
    onnotice: () => {},
  });
  return wrapPostgres(sql, sql);
}

/** DATABASE_URL when set (production), otherwise a local PGlite folder (development). */
export async function openDb(env: Record<string, string | undefined>, localDir = '.data/pglite'): Promise<Db> {
  const url = env.DATABASE_URL?.trim();
  return url ? postgresDb(url) : pgliteDb({ dataDir: localDir });
}
