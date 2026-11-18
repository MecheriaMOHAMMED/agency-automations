// Writes for real (non-sample) data: clients discovered on ad platforms, their ad sets, and daily rows.
// Every write is an upsert, so repeating a sync or an ingest changes nothing.
import { MAIN_AGENCY_ID } from '../web/agency.js';
import type { Db } from './db.js';

export interface LiveClient {
  id: string;
  name: string;
  slug: string;
  source: string;
  externalAccountId: string | null;
  watched: boolean;
  monthlyBudgetCents: number;
  conversionAction: string | null;
}

export interface LiveEntity {
  id: string;
  externalId: string;
  name: string;
  status: 'active' | 'paused';
  startedOn: string | null;
}

export interface LiveRow {
  entityId: string;
  date: string;
  spendCents: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

interface ClientRow {
  id: string; name: string; slug: string; source: string | null; external_account_id: string | null;
  watched: boolean; monthly_budget_cents: number; conversion_action: string | null;
}

const toLive = (r: ClientRow): LiveClient => ({
  id: r.id, name: r.name, slug: r.slug, source: r.source ?? 'manual', externalAccountId: r.external_account_id,
  watched: r.watched, monthlyBudgetCents: r.monthly_budget_cents, conversionAction: r.conversion_action,
});

export function slugify(name: string): string {
  const s = name
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return s || 'client';
}

async function uniqueSlug(db: Db, base: string, id: string): Promise<string> {
  for (let n = 1; n < 1000; n++) {
    const slug = n === 1 ? base : `${base.slice(0, 37)}-${n}`;
    const taken = await db.query<{ id: string }>(`SELECT id FROM clients WHERE slug = $1`, [slug]);
    if (taken.length === 0 || taken[0]!.id === id) return slug;
  }
  throw new Error('No free slug');
}

export async function getLiveClient(db: Db, id: string): Promise<LiveClient | null> {
  const row = (await db.query<ClientRow>(`SELECT * FROM clients WHERE id = $1 AND agency_id = $2`, [id, MAIN_AGENCY_ID]))[0];
  return row ? toLive(row) : null;
}

export async function listLiveClients(db: Db, opts: { source?: string; watchedOnly?: boolean } = {}): Promise<LiveClient[]> {
  const rows = await db.query<ClientRow>(
    `SELECT * FROM clients WHERE agency_id = $1 AND ($2::text IS NULL OR source = $2) AND (NOT $3 OR watched) ORDER BY name`,
    [MAIN_AGENCY_ID, opts.source ?? null, opts.watchedOnly ?? false],
  );
  return rows.map(toLive);
}

/**
 * Creates a discovered client, or refreshes its name. `watched` and the budget are only set on
 * creation; after that they belong to the owner (Clients page).
 */
export async function upsertDiscoveredClient(
  db: Db, c: { id: string; name: string; source: string; externalAccountId: string; watched: boolean },
): Promise<void> {
  const existing = await getLiveClient(db, c.id);
  if (existing) {
    if (existing.name !== c.name) await db.query(`UPDATE clients SET name = $1 WHERE id = $2`, [c.name, c.id]);
    return;
  }
  const slug = await uniqueSlug(db, slugify(c.name), c.id);
  await db.query(
    `INSERT INTO clients (id, agency_id, name, slug, monthly_budget_cents, source, external_account_id, watched)
     VALUES ($1, $2, $3, $4, 0, $5, $6, $7)`,
    [c.id, MAIN_AGENCY_ID, c.name, slug, c.source, c.externalAccountId, c.watched],
  );
}

export async function updateClientSettings(
  db: Db, id: string, s: { watched: boolean; monthlyBudgetCents: number; conversionAction?: string | null },
): Promise<void> {
  await db.query(
    `UPDATE clients SET watched = $1, monthly_budget_cents = $2, conversion_action = COALESCE($3, conversion_action)
     WHERE id = $4 AND agency_id = $5`,
    [s.watched, s.monthlyBudgetCents, s.conversionAction === undefined ? null : s.conversionAction, id, MAIN_AGENCY_ID],
  );
  if (s.conversionAction === '') await db.query(`UPDATE clients SET conversion_action = NULL WHERE id = $1`, [id]);
}

/** Upserts ad sets for a client. Ad sets no longer returned are marked paused, never deleted. */
export async function upsertEntities(db: Db, clientId: string, source: string, entities: LiveEntity[]): Promise<void> {
  for (const e of entities) {
    await db.query(
      `INSERT INTO entities (id, client_id, source, level, name, status, external_id, started_on)
       VALUES ($1, $2, $3, 'adset', $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status,
         started_on = COALESCE(EXCLUDED.started_on, entities.started_on)`,
      [e.id, clientId, source, e.name, e.status, e.externalId, e.startedOn],
    );
  }
  const keep = entities.map((e) => e.id);
  await db.query(
    `UPDATE entities SET status = 'paused' WHERE client_id = $1 AND source = $2 AND NOT (id = ANY($3::text[]))`,
    [clientId, source, keep],
  );
}

/** Upserts daily rows. Platforms revise recent numbers, so a later sync overwrites earlier values. */
export async function upsertRows(db: Db, clientId: string, source: string, rows: LiveRow[]): Promise<number> {
  const CHUNK = 400;
  let written = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const params: unknown[] = [clientId, source];
    const tuples = chunk.map((r) => {
      const b = params.length;
      params.push(r.entityId, r.date, r.spendCents, r.impressions, r.clicks, r.conversions);
      return `($1, $2, 'adset', $${b + 1}::text, $${b + 2}::text, $${b + 3}::int, $${b + 4}::int, $${b + 5}::int, $${b + 6}::int)`;
    });
    const res = await db.query(
      `INSERT INTO metrics_daily (client_id, source, level, entity_id, date, spend_cents, impressions, clicks, conversions)
       VALUES ${tuples.join(', ')}
       ON CONFLICT (client_id, source, level, entity_id, date) DO UPDATE SET
         spend_cents = EXCLUDED.spend_cents, impressions = EXCLUDED.impressions,
         clicks = EXCLUDED.clicks, conversions = EXCLUDED.conversions
       RETURNING 1`,
      params,
    );
    written += res.length;
  }
  return written;
}
