// Production and development entry point. Reads the environment once, opens the database (retrying
// while it starts), runs migrations, checks APP_SECRET, then serves. Problems become a fix page, not a crash.
// This file and src/cli.ts (and later src/scheduler) are the only places that read the wall clock.
import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { openDb, type Db } from '../store/db.js';
import { migrate } from '../store/migrate.js';
import { createApp } from './app.js';
import type { BootProblem } from './pages.js';
import { checkSecret, createVault } from './vault.js';
import { startScheduler } from '../scheduler/index.js';

const now = (): Date => new Date();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

if (existsSync('.env') && typeof process.loadEnvFile === 'function') process.loadEnvFile('.env');

async function boot(): Promise<{ db: Db | null; bootProblem: BootProblem | null }> {
  let lastError = '';
  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      const db = await openDb(process.env);
      await migrate(db);
      const secret = await checkSecret(db, process.env.APP_SECRET, now);
      return { db, bootProblem: secret };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      console.error(`[boot] database not ready (attempt ${attempt}/10): ${lastError}`);
      await sleep(Math.min(2000 * attempt, 10_000));
    }
  }
  return { db: null, bootProblem: 'db_unreachable' };
}

const { db, bootProblem } = await boot();
const app = createApp({ db, bootProblem, now, appSecret: process.env.APP_SECRET ?? '' });
const port = Number(process.env.PORT ?? 3000);
if (db && !bootProblem) {
  startScheduler({ db, vault: createVault(db, process.env.APP_SECRET ?? '', now), fetch: (u, i) => fetch(u, i), now });
}
serve({ fetch: app.fetch, port }, () => {
  console.log(`[web] listening on port ${port}${bootProblem ? ` (setup problem: ${bootProblem})` : ''}`);
});
