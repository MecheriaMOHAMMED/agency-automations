// Connection records: status, last test and non-secret details. Secrets are in the vault.
import type { Db } from '../store/db.js';
import type { ConnectionKind, TestResult } from './types.js';

export interface ConnectionRecord {
  id: string;
  kind: ConnectionKind;
  status: 'untested' | 'ok' | 'failing';
  summary: string | null;
  lastTestAt: string | null;
  lastSyncAt: string | null;
  lastErrorCode: string | null;
  details: Record<string, unknown>;
}

interface Row {
  id: string; kind: ConnectionKind; status: ConnectionRecord['status']; summary: string | null;
  last_test_at: string | null; last_sync_at: string | null; last_error_code: string | null; details: Record<string, unknown>;
}

const toRecord = (r: Row): ConnectionRecord => ({
  id: r.id, kind: r.kind, status: r.status, summary: r.summary, lastTestAt: r.last_test_at,
  lastSyncAt: r.last_sync_at, lastErrorCode: r.last_error_code, details: r.details ?? {},
});

export async function getConnection(db: Db, kind: ConnectionKind): Promise<ConnectionRecord | null> {
  const row = (await db.query<Row>(`SELECT * FROM connections WHERE id = $1`, [kind]))[0];
  return row ? toRecord(row) : null;
}

export async function listConnections(db: Db): Promise<ConnectionRecord[]> {
  return (await db.query<Row>(`SELECT * FROM connections ORDER BY seq`)).map(toRecord);
}

/** Records a test result. Details from a passing test are merged into the stored details. */
export async function recordTest(db: Db, kind: ConnectionKind, result: TestResult, now: Date): Promise<ConnectionRecord> {
  const details = result.ok ? JSON.stringify(result.details ?? {}) : '{}';
  await db.query(
    `INSERT INTO connections (id, kind, status, summary, last_test_at, last_error_code, details)
     VALUES ($1, $1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, summary = EXCLUDED.summary,
       last_test_at = EXCLUDED.last_test_at, last_error_code = EXCLUDED.last_error_code,
       details = connections.details || EXCLUDED.details`,
    [kind, result.ok ? 'ok' : 'failing', result.ok ? result.summary : result.message, now.toISOString(),
      result.ok ? null : result.code, details],
  );
  return (await getConnection(db, kind))!;
}

export async function updateDetails(db: Db, kind: ConnectionKind, patch: Record<string, unknown>): Promise<void> {
  await db.query(
    `INSERT INTO connections (id, kind, details) VALUES ($1, $1, $2::jsonb)
     ON CONFLICT (id) DO UPDATE SET details = connections.details || EXCLUDED.details`,
    [kind, JSON.stringify(patch)],
  );
}

export async function removeConnection(db: Db, kind: ConnectionKind): Promise<void> {
  await db.query(`DELETE FROM connections WHERE id = $1`, [kind]);
}
