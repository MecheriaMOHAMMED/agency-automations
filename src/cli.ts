// CLI entry point. Thin: parses arguments, opens the store, calls library code, prints.
// This is the only place that reads the wall clock, and only for run bookkeeping timestamps.
import { isValidDate } from './domain/dates.js';
import { digestForRun } from './digest/load.js';
import { renderText } from './digest/text.js';
import { acknowledge, snooze } from './runner/actions.js';
import { runCheck } from './runner/check.js';
import { AGENCY } from './seed/fixtures.js';
import { seedDemo } from './seed/generate.js';
import { openSqliteStore, type SqliteStore } from './store/sqlite.js';

export const DEMO_DB = 'demo.db';
const SAMPLE_LABEL = 'Sample data';

const USAGE = `Usage:
  npm run seed
  npm run check -- --date YYYY-MM-DD [--fresh]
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

function requireDate(args: Args): string {
  const date = args.flags.date;
  if (typeof date !== 'string') throw new UsageError('--date is required (there is no default "today").');
  if (!isValidDate(date)) throw new UsageError(`--date "${date}" is not a valid YYYY-MM-DD date.`);
  return date;
}

function withStore<T>(fn: (store: SqliteStore) => T): T {
  const store = openSqliteStore(DEMO_DB);
  try {
    return fn(store);
  } finally {
    store.close();
  }
}

const isSample = (store: SqliteStore): boolean => store.listAgencies().some((a) => a.id === AGENCY.id);

function cmdSeed(): void {
  withStore((store) => {
    const s = seedDemo(store);
    console.log(
      `Seeded ${DEMO_DB} for ${AGENCY.name}: ${s.clients} clients, ${s.adsets} ad sets, ` +
        `${s.metricRows} metric rows, ${s.rules} rules.`,
    );
    console.log(SAMPLE_LABEL);
  });
}

function cmdCheck(args: Args): void {
  const date = requireDate(args);
  withStore((store) => {
    const agency = store.listAgencies()[0];
    if (!agency) throw new UsageError(`No agency in ${DEMO_DB}. Run "npm run seed" first.`);
    if (args.flags.fresh) store.clearHistory();
    const result = runCheck(
      { source: store, alerts: store, rules: store.listRules(agency.id), timestamp: () => new Date().toISOString() },
      date,
    );
    process.stdout.write(renderText(digestForRun(store, result.run, isSample(store))));
  });
}

function alertIdArg(args: Args): string {
  const id = args.positional[1];
  if (!id) throw new UsageError('An alert id is required.');
  return id.replace(/^\[|\]$/g, '');
}

function cmdAck(args: Args): void {
  const id = alertIdArg(args);
  withStore((store) => {
    const r = acknowledge(store, id);
    if (!r.ok) throw new UsageError(r.reason);
    console.log(`Alert ${id} acknowledged. It stays hidden while it keeps firing.`);
    if (isSample(store)) console.log(SAMPLE_LABEL);
  });
}

function cmdSnooze(args: Args): void {
  const id = alertIdArg(args);
  const raw = args.flags.days;
  if (typeof raw !== 'string') throw new UsageError('--days N is required.');
  const days = Number(raw);
  withStore((store) => {
    const r = snooze(store, id, days);
    if (!r.ok) throw new UsageError(r.reason);
    console.log(`Alert ${id} snoozed through ${r.alert.snoozedUntil}.`);
    if (isSample(store)) console.log(SAMPLE_LABEL);
  });
}

const COMMANDS: Record<string, (args: Args) => void> = {
  seed: cmdSeed,
  check: cmdCheck,
  ack: cmdAck,
  snooze: cmdSnooze,
};

function main(argv: string[]): number {
  const args = parseArgs(argv);
  const name = args.positional[0];
  const command = name ? COMMANDS[name] : undefined;
  if (!command) {
    if (name && ['digest', 'preview', 'demo'].includes(name)) {
      console.error(`"${name}" is not built yet.`);
    } else {
      console.error(USAGE);
    }
    return 1;
  }
  try {
    command(args);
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

process.exitCode = main(process.argv.slice(2));
