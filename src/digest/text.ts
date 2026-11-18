// Plain-text digest, monospace friendly. SPEC section 10.
import {
  DID_NOT_RUN,
  failedLine,
  failedReason,
  footerLines,
  SAMPLE_LABEL,
  summaryLine,
  type Digest,
} from './model.js';

export { DID_NOT_RUN } from './model.js';

export function renderText(d: Digest): string {
  const lines: string[] = [];

  if (d.kind === 'did_not_run') {
    lines.push(DID_NOT_RUN);
  } else if (d.kind === 'all_clear') {
    lines.push(`Morning check · ${summaryLine(d)}`);
  } else {
    const failed = failedLine(d);
    if (failed) {
      lines.push(failed);
      for (const f of d.failed) lines.push(`  ${failedReason(f)}`);
      lines.push('');
    }
    lines.push(`Morning check · ${summaryLine(d)}`);

    for (const g of d.groups) {
      lines.push('', g.clientName);
      for (const i of g.items) {
        lines.push(`  [${i.alertId}] ${i.category} · ${i.subject}`);
        lines.push(`  ${' '.repeat(i.alertId.length + 2)} ${i.headline}`);
      }
    }

    lines.push('', ...footerLines(d));
  }

  if (d.sample) lines.push('', SAMPLE_LABEL);
  return lines.join('\n') + '\n';
}
