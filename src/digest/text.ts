// Plain-text digest, monospace friendly. SPEC section 10.
import { plural, SAMPLE_LABEL, type Digest } from './model.js';

export const DID_NOT_RUN = 'Morning check did not run. Could not reach any account.';

export function renderText(d: Digest): string {
  const lines: string[] = [];

  if (d.kind === 'did_not_run') {
    lines.push(DID_NOT_RUN);
  } else if (d.kind === 'all_clear') {
    lines.push(`Morning check · ${plural(d.accounts, 'account')} · all clear.`);
  } else {
    if (d.failed.length > 0) {
      lines.push(`Could not check: ${d.failed.map((f) => f.clientName).join(', ')}.`);
      for (const f of d.failed) lines.push(`  ${f.clientName}: ${f.reason}.`);
      lines.push('');
    }
    const across = d.alertCount === 0 ? '' : ` across ${plural(d.groups.length, 'account')}`;
    lines.push(`Morning check · ${plural(d.accounts, 'account')} · ${plural(d.alertCount, 'alert')}${across}`);

    for (const g of d.groups) {
      lines.push('', g.clientName);
      for (const i of g.items) {
        lines.push(`  [${i.alertId}] ${i.category} · ${i.subject}`);
        lines.push(`  ${' '.repeat(i.alertId.length + 2)} ${i.headline}`);
      }
    }

    lines.push('', `${plural(d.clearCount, 'account')} clear.`);
    if (d.suppressedCount > 0) lines.push(`${plural(d.suppressedCount, 'repeat alert')} not shown.`);
    if (d.skippedRules.length > 0) {
      const list = d.skippedRules.map((r) => `${r.ruleType} (${r.reason})`).join(', ');
      lines.push(`${plural(d.skippedRules.length, 'rule')} skipped: ${list}.`);
    }
  }

  if (d.sample) lines.push('', SAMPLE_LABEL);
  return lines.join('\n') + '\n';
}
