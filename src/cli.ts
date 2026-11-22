// CLI entry point. Thin: parses arguments, opens the store, calls library code, prints.
// This is the only place that reads the wall clock, and only for run bookkeeping timestamps.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isValidDate } from './domain/dates.js';
import type { Run } from './domain/types.js';
import { renderHtml } from './digest/html.js';
import { digestForRun } from './digest/load.js';
import type { Digest } from './digest/model.js';
import { postToSlack } from './digest/post.js';
import { renderSlack } from './digest/slack.js';
import { renderText } from './digest/text.js';
import { acknowledge, snooze } from './runner/actions.js';
import { runCheck } from './runner/check.js';
import { AGENCY, DEMO_CHECK_DATE } from './seed/fixtures.js';
import { seedDemo } from './seed/generate.js';
import { openDb } from './store/db.js';
import { migrate } from './store/migrate.js';
import { createPostgresStore, type PostgresStore } from './store/postgres.js';

/** Where data lives: DATABASE_URL when set, otherwise this local folder. */
export const LOCAL_DB_DIR = '.data/pglite';
const dbLabel = (): string => (process.env.DATABASE_URL ? 'the database' : LOCAL_DB_DIR);
export const PREVIEW_PATH = 'out/digest.html';
const SAMPLE_LABEL = 'Sample data';

const USAGE = `Usage:
  npm run demo
  npm run seed
  npm run check -- --date YYYY-MM-DD [--fresh] [--post]
  npm run digest -- --date YYYY-MM-DD [--format text|slack|html]
  npm run preview [-- --date YYYY-MM-DD]
  npm run ack -- <alert-id>
  npm run snooze -- <alert-id> --days N`;

class UsageError extends Error {}

interface Args {
  positional: string[];
  flags: Record<string, string | true>;
}

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) {
      positional.push(a);
      continue;
    }
    const [name, inline] = a.slice(2).split('=', 2) as [string, string | undefined];
    const next = argv[i + 1];
    if (inline !== undefined) flags[name] = inline;
    else if (next !== undefined && !next.startsWith('--')) {
      flags[name] = next;
      i++;
    } else flags[name] = true;
  }
  return { positional, flags };
}

function dateFlag(args: Args, required: boolean): string | undefined {
  const date = args.flags.date;
  if (date === undefined) {
    if (required) throw new UsageError('--date is required (there is no default "today").');
    return undefined;
  }
  if (typeof date !== 'string' || !isValidDate(date)) {
    throw new UsageError(`--date "${String(date)}" is not a valid YYYY-MM-DD date.`);
  }
  return date;
}

async function withStore<T>(fn: (store: PostgresStore) => T | Promise<T>): Promise<T> {
  loadDotEnv();
  const db = await openDb(process.env, LOCAL_DB_DIR);
  try {
    await migrate(db);
    return await fn(createPostgresStore(db));
  } finally {
    await db.close();
  }
}

const isSample = async (store: PostgresStore): Promise<boolean> =>
  (await store.listAgencies()).some((a) => a.id === AGENCY.id);

const FORMATS = ['text', 'slack', 'html'] as const;
type Format = (typeof FORMATS)[number];

function render(d: Digest, format: Format): string {
  if (format === 'slack') return JSON.stringify(renderSlack(d), null, 2) + '\n';
  if (format === 'html') return renderHtml(d);
  return renderText(d);
}

async function storedRun(store: PostgresStore, date: string | undefined): Promise<Run> {
  const run = date ? await store.getLastRunForDate(date) : await store.getLatestRun();
  if (run) return run;
  throw new UsageError(
    date
      ? `No stored run for ${date}. Run "npm run check -- --date ${date}" first.`
      : 'No stored run yet. Run "npm run check -- --date YYYY-MM-DD" first.',
  );
}

function loadDotEnv(): void {
  // Node's built-in .env loader (Node 20.12+). Values are never printed.
  if (existsSync('.env') && typeof process.loadEnvFile === 'function') process.loadEnvFile('.env');
}

async function cmdSeed(): Promise<void> {
  await withStore(async (store) => {
    const s = await seedDemo(store);
    console.log(
      `Seeded ${dbLabel()} for ${AGENCY.name}: ${s.clients} clients, ${s.adsets} ad sets, ` +
        `${s.metricRows} metric rows, ${s.rules} rules.`,
    );
    console.log(SAMPLE_LABEL);
  });
}

async function cmdCheck(args: Args): Promise<void> {
  const date = dateFlag(args, true)!;
  await withStore(async (store) => {
    // The sample agency when it's loaded (the developer flow), otherwise the instance's own agency.
    const agencies = await store.listAgencies();
    const agency = agencies.find((a) => a.id === AGENCY.id) ?? agencies[0];
    if (!agency) throw new UsageError(`No agency in ${dbLabel()}. Run "npm run seed" first.`);
    if (args.flags.fresh) await store.clearHistory();
    const result = await runCheck(
      {
        source: store.forAgency(agency.id), alerts: store, rules: await store.listRules(agency.id),
        timestamp: () => new Date().toISOString(), agencyId: agency.id,
      },
      date,
    );
    const digest = await digestForRun(store, result.run, await isSample(store));
    process.stdout.write(renderText(digest));

    if (args.flags.post) {
      loadDotEnv();
      const posted = await postToSlack(renderSlack(digest), process.env);
      console.error(posted.sent ? 'Posted to Slack.' : posted.reason);
    }
  });
}

async function cmdDigest(args: Args): Promise<void> {
  const date = dateFlag(args, true);
  const format = (args.flags.format ?? 'text') as Format;
  if (!FORMATS.includes(format)) throw new UsageError(`--format must be one of ${FORMATS.join(', ')}.`);
  await withStore(async (store) => {
    const run = await storedRun(store, date);
    process.stdout.write(render(await digestForRun(store, run, await isSample(store)), format));
  });
}

async function cmdPreview(args: Args): Promise<void> {
  const date = dateFlag(args, false);
  await withStore(async (store) => {
    const run = await storedRun(store, date);
    mkdirSync(dirname(PREVIEW_PATH), { recursive: true });
    writeFileSync(PREVIEW_PATH, renderHtml(await digestForRun(store, run, await isSample(store))));
    console.log(`Wrote ${PREVIEW_PATH} for the ${run.checkDate} check.`);
    if (await isSample(store)) console.log(SAMPLE_LABEL);
  });
}

function alertIdArg(args: Args): string {
  const id = args.positional[1];
  if (!id) throw new UsageError('An alert id is required.');
  return id.replace(/^\[|\]$/g, '');
}

async function cmdAck(args: Args): Promise<void> {
  const id = alertIdArg(args);
  await withStore(async (store) => {
    const r = await acknowledge(store, id);
    if (!r.ok) throw new UsageError(r.reason);
    console.log(`Alert ${id} acknowledged. It stays hidden while it keeps firing.`);
    if (await isSample(store)) console.log(SAMPLE_LABEL);
  });
}

async function cmdSnooze(args: Args): Promise<void> {
  const id = alertIdArg(args);
  const raw = args.flags.days;
  if (typeof raw !== 'string') throw new UsageError('--days N is required.');
  const days = Number(raw);
  await withStore(async (store) => {
    const r = await snooze(store, id, days);
    if (!r.ok) throw new UsageError(r.reason);
    console.log(`Alert ${id} snoozed through ${r.alert.snoozedUntil}.`);
    if (await isSample(store)) console.log(SAMPLE_LABEL);
  });
}

/** The two-minute demo: sample data, a fresh check for the demo date, the HTML preview, the text digest. */
async function cmdDemo(): Promise<void> {
  await withStore(async (store) => {
    await seedDemo(store); // replaces the sample agency and its alerts and runs; real data is untouched
    const result = await runCheck(
      {
        source: store.forAgency(AGENCY.id), alerts: store, rules: await store.listRules(AGENCY.id),
        timestamp: () => new Date().toISOString(), agencyId: AGENCY.id,
      },
      DEMO_CHECK_DATE,
    );
    const digest = await digestForRun(store, result.run, true);
    mkdirSync(dirname(PREVIEW_PATH), { recursive: true });
    writeFileSync(PREVIEW_PATH, renderHtml(digest));
    process.stdout.write(renderText(digest));
    console.log(`
Wrote ${PREVIEW_PATH}.`);
  });
}

const COMMANDS: Record<string, (args: Args) => Promise<void>> = {
  demo: cmdDemo,
  seed: cmdSeed,
  check: cmdCheck,
  digest: cmdDigest,
  preview: cmdPreview,
  ack: cmdAck,
  snooze: cmdSnooze,
};

async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const name = args.positional[0];
  const command = name ? COMMANDS[name] : undefined;
  if (!command) {
    console.error(USAGE);
    return 1;
  }
  try {
    await command(args);
    return 0;
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(err.message);
      console.error(USAGE);
      return 1;
    }
    throw err;
  }
}

process.exitCode = await main(process.argv.slice(2));
