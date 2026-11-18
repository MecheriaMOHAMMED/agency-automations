// CLI entry point. Commands are wired up phase by phase (see docs/BUILD_PLAN.md).
const [command] = process.argv.slice(2);

const known = ['seed', 'check', 'digest', 'preview', 'demo', 'ack', 'snooze'];

if (!command || !known.includes(command)) {
  console.error(`Usage: tsx src/cli.ts <${known.join('|')}> [options]`);
  process.exit(1);
}

console.error(`"${command}" is not built yet.`);
process.exit(1);
