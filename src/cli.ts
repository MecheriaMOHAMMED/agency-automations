// CLI entry point. Commands are wired up phase by phase (see docs/BUILD_PLAN.md).
import { seedDemo } from './seed/generate.js';
import { AGENCY } from './seed/fixtures.js';
import { openSqliteStore } from './store/sqlite.js';

export const DEMO_DB = 'demo.db';
const SAMPLE_LABEL = 'Sample data';

const known = ['seed', 'check', 'digest', 'preview', 'demo', 'ack', 'snooze'] as const;
type Command = (typeof known)[number];

function usage(): never {
  console.error(`Usage: tsx src/cli.ts <${known.join('|')}> [options]`);
  process.exit(1);
}

function runSeed(): void {
  const store = openSqliteStore(DEMO_DB);
  try {
    const s = seedDemo(store);
    console.log(
      `Seeded ${DEMO_DB} for ${AGENCY.name}: ${s.clients} clients, ${s.adsets} ad sets, ` +
        `${s.metricRows} metric rows, ${s.rules} rules.`,
    );
    console.log(SAMPLE_LABEL);
  } finally {
    store.close();
  }
}

const [arg] = process.argv.slice(2);
if (!arg || !(known as readonly string[]).includes(arg)) usage();
const command = arg as Command;

switch (command) {
  case 'seed':
    runSeed();
    break;
  default:
    console.error(`"${command}" is not built yet.`);
    process.exit(1);
}
