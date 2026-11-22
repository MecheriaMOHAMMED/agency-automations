// Static, self-contained HTML preview. Brand per CLAUDE.md: dark, amber only on category labels and figures.
import {
  DID_NOT_RUN,
  failedLine,
  failedReason,
  footerLines,
  SAMPLE_LABEL,
  summaryLine,
  type Digest,
  type DigestGroup,
  type DigestItem,
} from './model.js';

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Money, percentages, decimals and counts.
// Thousands groups only, so punctuation after a figure ("$70,") stays outside the span.
const FIGURE = /(\$\d+(?:,\d{3})*(?:\.\d+)?|[+-]?\d+(?:,\d{3})*(?:\.\d+)?%?)/g;

/** Escapes text and wraps every figure in a mono, amber span. */
function withFigures(s: string): string {
  return s
    .split(FIGURE)
    .map((part, idx) => (idx % 2 === 1 ? `<span class="fig">${escapeHtml(part)}</span>` : escapeHtml(part)))
    .join('');
}

const CSS = `
:root {
  --bg: #FFFFFF; --card: #FFFFFF; --border: #E4E4E7;
  --text: #18181B; --muted: #71717A; --accent: #B7410E;
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #09090B; --card: #18181B; --border: #27272A; --text: #FAFAFA; --muted: #A1A1AA; --accent: #E8743B; }
}
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--text); }
body { font: 15px/1.55 var(--sans); -webkit-text-size-adjust: 100%; }
main { max-width: 720px; margin: 0 auto; padding: 40px 16px 56px; }
.mono, .fig, .label, .id, .sev, .eyebrow, .sample { font-family: var(--mono); }
.eyebrow { color: var(--muted); font-size: 12px; letter-spacing: .04em; margin: 0 0 8px; }
h1 { font-size: 24px; line-height: 1.25; font-weight: 600; margin: 0; }
.summary { color: var(--text); font-size: 16px; margin: 8px 0 0; }
.fig { color: var(--accent); font-size: .94em; }
.card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 4px 20px; margin-top: 16px; }
.card h2 { font-size: 15px; font-weight: 600; margin: 0; padding: 14px 0 12px; border-bottom: 1px solid var(--border); }
.card ul { list-style: none; margin: 0; padding: 0; }
.card li { padding: 14px 0; }
.card li + li { border-top: 1px solid var(--border); }
.meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; font-size: 12px; }
.label { color: var(--accent); text-transform: uppercase; letter-spacing: .06em; }
.sev, .id { color: var(--muted); }
.id { margin-left: auto; }
.subject { font-weight: 500; margin: 6px 0 2px; }
.headline { color: var(--muted); margin: 0; }
.notice { padding: 14px 20px; }
.notice p { margin: 0; }
.notice p + p { color: var(--muted); margin-top: 4px; }
footer { color: var(--muted); font-size: 14px; margin-top: 24px; }
footer p { margin: 2px 0; }
.sample { display: inline-block; color: var(--muted); font-size: 12px; border: 1px solid var(--border); border-radius: 999px; padding: 2px 10px; margin-top: 16px; }
h1, h2, p, li { overflow-wrap: anywhere; }
`;

function itemHtml(i: DigestItem): string {
  return `<li>
          <div class="meta"><span class="label">${escapeHtml(i.category)}</span><span class="sev">${i.severity}</span><span class="id">${escapeHtml(i.alertId)}</span></div>
          <p class="subject">${escapeHtml(i.subject)}</p>
          <p class="headline">${withFigures(i.headline)}</p>
        </li>`;
}

function groupHtml(g: DigestGroup): string {
  return `<section class="card" aria-label="${escapeHtml(g.clientName)}">
      <h2>${escapeHtml(g.clientName)}</h2>
      <ul>
        ${g.items.map(itemHtml).join('\n        ')}
      </ul>
    </section>`;
}

function bodyHtml(d: Digest): string {
  if (d.kind === 'did_not_run') {
    return `<h1>Morning check</h1>
    <section class="card notice"><p>${escapeHtml(DID_NOT_RUN)}</p></section>`;
  }
  const header = `<h1>Morning check</h1>
    <p class="summary">${withFigures(summaryLine(d))}</p>`;
  if (d.kind === 'all_clear') return header;

  const failed = failedLine(d);
  const notice = failed
    ? `<section class="card notice" role="alert"><p>${escapeHtml(failed)}</p>${d.failed
        .map((f) => `<p>${escapeHtml(failedReason(f))}</p>`)
        .join('')}</section>`
    : '';
  return `${notice}
    ${header}
    ${d.groups.map(groupHtml).join('\n    ')}
    <footer>${footerLines(d).map((l) => `<p>${withFigures(l)}</p>`).join('')}</footer>`;
}

export function renderHtml(d: Digest): string {
  const title = `Morning check · ${d.checkDate}`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}${d.sample ? ` · ${SAMPLE_LABEL}` : ''}</title>
  <style>${CSS}</style>
</head>
<body>
  <main>
    <p class="eyebrow">${escapeHtml(d.checkDate)}${d.sample ? ` · ${SAMPLE_LABEL}` : ''}</p>
    ${bodyHtml(d)}
    ${d.sample ? `<p class="sample">${SAMPLE_LABEL}. Fictional agency and clients.</p>` : ''}
  </main>
</body>
</html>
`;
}
