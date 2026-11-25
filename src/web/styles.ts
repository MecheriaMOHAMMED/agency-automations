// App stylesheet. Tokens and rules from docs/DESIGN.md: warm paper and ink with one cobalt accent,
// Archivo for words and numerals, JetBrains Mono for labels and values, thick rules, square corners.
// Severity is shown with a word and a filled or empty square, never colour.
import { FONT_FACES } from './fonts.js';

export const CSS = `${FONT_FACES}
:root {
  --bg: #ECECE8; --surface: #F6F6F3; --text: #111111; --muted: #5C5C56; --rule: #111111; --hair: #C8C8C1;
  --field: #8E8E86; --accent: #2448D8; --accent-soft: #DCE2F7; --on-accent: #FFFFFF;
  --font: "Archivo", system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #0E0E0C; --surface: #171714; --text: #EDEDE6; --muted: #9C9C94; --rule: #EDEDE6; --hair: #2F2F2B;
    --field: #55554F; --accent: #7B9BFF; --accent-soft: #1B2347; --on-accent: #0E0E0C; color-scheme: dark;
  }
}
:root[data-theme="dark"] {
  --bg: #0E0E0C; --surface: #171714; --text: #EDEDE6; --muted: #9C9C94; --rule: #EDEDE6; --hair: #2F2F2B;
  --field: #55554F; --accent: #7B9BFF; --accent-soft: #1B2347; --on-accent: #0E0E0C; color-scheme: dark;
}
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--text); }
body { font: 400 15px/1.55 var(--font); -webkit-text-size-adjust: 100%; -webkit-font-smoothing: antialiased; min-height: 100vh; }
a { color: var(--accent); text-underline-offset: 3px; text-decoration-thickness: 1px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
svg.icon { width: 16px; height: 16px; flex: none; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: square; stroke-linejoin: miter; }
.mono, .label, .kicker { font-family: var(--mono); }

/* ---------- Shell ---------- */
.shell { display: grid; grid-template-columns: 232px minmax(0, 1fr); min-height: 100vh; }
.side { border-right: 2px solid var(--rule); position: sticky; top: 0; height: 100vh; display: flex; flex-direction: column; padding: 22px 0 18px; overflow-y: auto; }
.brand { display: block; color: var(--text); text-decoration: none; padding: 0 20px 18px; border-bottom: 2px solid var(--rule); }
.brand-word { display: block; font-weight: 800; font-size: 19px; line-height: .95; letter-spacing: -.03em; text-transform: uppercase; }
.brand-sub { display: block; font-family: var(--mono); font-size: 11px; color: var(--muted); margin-top: 8px; letter-spacing: .04em; }
nav.main { display: flex; flex-direction: column; padding: 8px 0; }
nav.main .nav-head { font-family: var(--mono); font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); padding: 16px 20px 6px; }
nav.main a { display: flex; align-items: center; gap: 10px; padding: 7px 20px; color: var(--text); text-decoration: none;
  font-family: var(--mono); font-size: 12.5px; letter-spacing: .04em; text-transform: uppercase; }
nav.main a::before { content: ""; width: 8px; height: 8px; border: 1.5px solid var(--hair); flex: none; }
nav.main a:hover::before { border-color: var(--text); }
nav.main a[aria-current="page"] { background: var(--text); color: var(--bg); }
nav.main a[aria-current="page"]::before { background: var(--bg); border-color: var(--bg); }
.side-foot { margin-top: auto; border-top: 2px solid var(--rule); padding: 14px 20px 0; display: flex; flex-direction: column; gap: 12px; font-size: 13px; }
.side-foot a { color: var(--muted); text-decoration: none; font-family: var(--mono); font-size: 11.5px; letter-spacing: .03em; }
.side-foot a:hover { color: var(--text); }
.who { display: flex; align-items: center; gap: 10px; }
.avatar { width: 30px; height: 30px; background: var(--text); color: var(--bg); display: grid; place-items: center; font-family: var(--mono); font-size: 11px; font-weight: 600; flex: none; }
.who-name { font-weight: 600; font-size: 13px; line-height: 1.3; }
.who form { margin: 0; }
.content { display: flex; flex-direction: column; min-width: 0; }
main { flex: 1; padding: 0 0 64px; }
.wrap { width: 100%; max-width: 1120px; margin: 0 auto; padding: 0 36px; }
.narrow { max-width: 480px; }
main > .wrap { padding-top: 32px; }
footer.bottom { font-family: var(--mono); font-size: 11px; color: var(--muted); letter-spacing: .03em; }
footer.bottom .wrap { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; min-height: 52px; border-top: 1px solid var(--hair); }
footer.bottom a { color: var(--muted); }
.theme { margin-left: auto; display: inline-flex; border: 1.5px solid var(--rule); }
.theme button { font: inherit; font-size: 11px; color: var(--text); background: none; border: 0; padding: 3px 10px; cursor: pointer; text-transform: uppercase; letter-spacing: .04em; }
.theme button + button { border-left: 1.5px solid var(--rule); }
.theme button[aria-pressed="true"] { background: var(--text); color: var(--bg); }

/* Signed-out pages: one ruled card */
.auth { min-height: 100vh; display: flex; flex-direction: column; }
.auth header.top { padding: 28px 0 8px; }
.auth .brand { padding: 0; border: 0; }
.auth main { padding-top: 16px; }
.auth-card { background: var(--surface); border: 1px solid var(--hair); border-top: 3px solid var(--rule); padding: 30px; }

/* ---------- Type ---------- */
h1 { font-size: 34px; line-height: 1.05; font-weight: 800; letter-spacing: -.035em; margin: 0 0 8px; }
h2 { font-size: 17px; line-height: 1.3; font-weight: 700; letter-spacing: -.01em; margin: 0 0 8px; }
p { margin: 0 0 12px; }
.muted { color: var(--muted); }
.lead { color: var(--muted); margin-bottom: 24px; max-width: 66ch; }
.label { color: var(--accent); font-size: 11px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; }
.kicker { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
.fig { font-family: var(--mono); font-variant-numeric: tabular-nums; font-weight: 500; color: var(--accent); }
.small, .help-line { font-size: 13px; }
code { font-family: var(--mono); font-size: 12.5px; background: var(--surface); border: 1px solid var(--hair); padding: 1px 5px; }

/* ---------- Building blocks ---------- */
.card { background: var(--surface); border: 1px solid var(--hair); border-top: 2px solid var(--rule); padding: 22px; }
.card h2 { margin-bottom: 4px; }
.grid { display: grid; gap: 0; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); border-top: 2px solid var(--rule); border-left: 1px solid var(--hair); }
.grid > .card { border: 0; border-right: 1px solid var(--hair); border-bottom: 1px solid var(--hair); }
.stack > * + * { margin-top: 20px; }
.row-between { display: flex; justify-content: space-between; align-items: center; gap: 12px 16px; flex-wrap: wrap; }
.row-gap { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.page-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; }
.page-head h1 { margin: 0; }
.page-head .lead { flex-basis: 100%; margin: 0; }

/* Forms */
form.stack { display: flex; flex-direction: column; gap: 18px; }
form.stack > * + * { margin-top: 0; }
.field { display: flex; flex-direction: column; gap: 6px; }
.field label { font-family: var(--mono); font-weight: 500; font-size: 11.5px; letter-spacing: .06em; text-transform: uppercase; }
.field .help { color: var(--muted); font-size: 13px; }
input, select, textarea { font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--field);
  border-radius: 0; height: 40px; padding: 0 12px; width: 100%; }
textarea { height: auto; padding: 10px 12px; line-height: 1.55; }
input:focus, select:focus, textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
input[type="checkbox"] { width: 16px; height: 16px; accent-color: var(--text); padding: 0; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 38px; padding: 0 16px; border-radius: 0;
  font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; text-decoration: none; white-space: nowrap;
  border: 1.5px solid var(--rule); background: transparent; color: var(--text); }
.btn:hover { background: var(--text); color: var(--bg); }
.btn.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
.btn.primary:hover { background: var(--text); border-color: var(--text); color: var(--bg); }
.btn.link { border: 0; height: auto; padding: 0; font-family: var(--mono); font-weight: 400; font-size: 11.5px; color: var(--muted); background: none; text-decoration: underline; text-transform: uppercase; letter-spacing: .04em; }
.btn.link:hover { color: var(--text); background: none; }
.small-btn { height: 30px; padding: 0 10px; font-size: 13px; }
.small-select { height: 30px; width: auto; padding: 0 8px; font-size: 13px; }

/* Notices: ruled box with a square mark, never red */
.notice, .error { position: relative; background: var(--surface); border: 1.5px solid var(--rule); padding: 14px 16px 14px 46px; }
.notice::before, .error::before { content: "!"; position: absolute; left: 14px; top: 14px; width: 20px; height: 20px; background: var(--text); color: var(--bg);
  font-family: var(--mono); font-size: 12px; font-weight: 700; display: grid; place-items: center; line-height: 1; }
.notice strong { display: block; margin-bottom: 2px; }
.notice span { display: block; color: var(--muted); }
.result-ok { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; background: var(--accent-soft); border: 1.5px solid var(--accent); padding: 12px 16px; }
.result-ok .plain-list { flex-basis: 100%; }
.plain-list { margin: 4px 0 0; padding-left: 18px; color: var(--muted); font-size: 14px; }
.mono-block { font-family: var(--mono); font-size: 12.5px; background: var(--surface); border: 1px solid var(--hair); padding: 10px 12px; overflow-wrap: anywhere; }
pre.script { white-space: pre; overflow: auto; max-height: 320px; margin: 0; }

/* Status: squares, filled when on */
.status { display: inline-flex; align-items: center; gap: 8px; font-family: var(--mono); font-size: 11.5px; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
.dot { width: 9px; height: 9px; border: 1.5px solid var(--muted); display: inline-block; }
.dot.on { background: var(--accent); border-color: var(--accent); }
.pill { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; font-family: var(--mono); font-size: 11px; letter-spacing: .04em; text-transform: uppercase; border: 1.5px solid var(--rule); }
.sample-tag { display: inline-flex; align-items: center; gap: 6px; font-family: var(--mono); font-size: 11px; letter-spacing: .06em; text-transform: uppercase;
  border: 1.5px dashed var(--rule); padding: 3px 10px; }

/* Tables: ruled, no box */
table { width: 100%; border-collapse: collapse; border-top: 2px solid var(--rule); border-bottom: 2px solid var(--rule); }
td, th { text-align: left; padding: 12px 10px; border-bottom: 1px solid var(--hair); font-size: 14px; vertical-align: middle; }
tbody tr:last-child td { border-bottom: 0; }
th { font-family: var(--mono); color: var(--muted); font-weight: 500; font-size: 11px; letter-spacing: .07em; text-transform: uppercase; border-bottom: 1.5px solid var(--rule); }
tbody tr:hover td { background: var(--surface); }
.actions { white-space: nowrap; text-align: right; }
.actions .btn { height: 30px; padding: 0 10px; font-size: 13px; }
td.nowrap { overflow-wrap: normal; white-space: nowrap; }

/* Steps */
.steps { margin: 0; padding-left: 26px; display: flex; flex-direction: column; gap: 10px; }
.steps li > span { display: block; font-size: 14px; }
.steps.numbered li { padding-left: 4px; }
.steps li::marker { font-family: var(--mono); font-weight: 600; color: var(--accent); }

/* ---------- Home tools ---------- */
.tool { display: flex; flex-direction: column; gap: 12px; }
.tool-num { font-weight: 800; font-size: 44px; line-height: .9; letter-spacing: -.04em; }
.tool h2 { margin: 0; text-transform: uppercase; font-size: 15px; letter-spacing: .02em; }
.tool p { color: var(--muted); margin: 0; flex: 1; }
.tool .row-between { border-top: 1px solid var(--hair); padding-top: 12px; }
.tool a.open { font-family: var(--mono); font-size: 12px; letter-spacing: .05em; text-transform: uppercase; font-weight: 600; text-decoration: none; }

/* ---------- Watcher ---------- */
.strip { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; font-family: var(--mono); font-size: 11.5px; letter-spacing: .06em; text-transform: uppercase;
  border-bottom: 2px solid var(--rule); padding-bottom: 10px; margin-bottom: 22px; }
.summary { font-family: var(--mono); font-size: 12px; letter-spacing: .02em; color: var(--muted); margin: 0; }
.numerals { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-top: 2px solid var(--rule); border-bottom: 2px solid var(--rule); }
.numeral { padding: 12px 16px 14px; }
.numeral + .numeral { border-left: 2px solid var(--rule); }
.numeral-value { font-weight: 800; font-size: 68px; line-height: .88; letter-spacing: -.05em; font-variant-numeric: tabular-nums; }
.numeral.key .numeral-value { color: var(--accent); }
.numeral-label { font-family: var(--mono); font-size: 11.5px; letter-spacing: .08em; text-transform: uppercase; margin-top: 8px; }
.numeral-note { font-size: 12.5px; color: var(--muted); }
.client-block { border-top: 2px solid var(--rule); }
.client-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 12px 0 10px; }
.client-head h2 { margin: 0; font-size: 20px; font-weight: 800; letter-spacing: -.02em; text-transform: uppercase; }
.client-head .kicker { color: var(--text); }
.alerts { list-style: none; margin: 0; padding: 0; }
.alert-row { display: grid; grid-template-columns: 104px minmax(0, 1fr) 150px 150px auto; gap: 8px 20px; align-items: center; padding: 14px 0; border-top: 1px solid var(--hair); }
.sev { font-family: var(--mono); font-size: 11.5px; letter-spacing: .06em; text-transform: uppercase; display: inline-flex; align-items: center; gap: 8px; color: var(--muted); }
.sev::before { content: ""; width: 11px; height: 11px; border: 1.5px solid currentColor; flex: none; }
.sev.high { color: var(--text); font-weight: 700; }
.sev.high::before { background: currentColor; }
.alert-meta { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; }
.alert-id { font-family: var(--mono); color: var(--muted); font-size: 11px; }
.alert-subject { font-weight: 600; margin: 3px 0 2px; font-size: 15px; }
.alert-headline { margin: 0; font-size: 13px; }
.alert-value { font-family: var(--mono); font-variant-numeric: tabular-nums; }
.alert-value b { display: block; font-size: 20px; font-weight: 600; color: var(--accent); letter-spacing: -.02em; line-height: 1.1; }
.alert-value span { font-size: 11px; letter-spacing: .05em; text-transform: uppercase; color: var(--muted); }
.spark { display: block; width: 150px; height: 40px; overflow: visible; }
.spark .ln { fill: none; stroke: var(--text); stroke-width: 1.6; stroke-linejoin: round; stroke-linecap: round; }
.spark .th { fill: none; stroke: var(--accent); stroke-width: 1.2; stroke-dasharray: 3 3; }
.spark .pt { fill: var(--accent); }
.spark-cap { font-family: var(--mono); font-size: 10.5px; letter-spacing: .05em; text-transform: uppercase; color: var(--muted); margin-top: 2px; }
.alert-actions { margin: 0; justify-self: end; }
.alert-actions form { margin: 0; }
p.status.alert-actions { border: 1.5px solid var(--hair); padding: 4px 10px; }
.digest-foot { font-family: var(--mono); font-size: 12px; border-top: 2px solid var(--rule); padding-top: 12px; }
.digest-foot p { margin: 0 0 4px; }

/* Rules sentences */
.sentence { line-height: 2.5; margin: 0; }
input.inline { display: inline-block; width: 6.5em; height: 32px; margin: 0 4px; padding: 0 8px; font-family: var(--mono); font-weight: 600; }
.toggle { display: inline-flex; gap: 8px; align-items: center; font-family: var(--mono); font-size: 12px; letter-spacing: .05em; text-transform: uppercase; }

.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
h1, h2, p, td, li { overflow-wrap: anywhere; }

/* ---------- Narrower screens ---------- */
@media (max-width: 1100px) {
  .alert-row { grid-template-columns: 96px minmax(0, 1fr) 130px 130px; }
  .alert-row .alert-actions { grid-column: 2 / -1; justify-self: start; }
  .spark { width: 130px; }
}
@media (max-width: 900px) {
  .shell { grid-template-columns: minmax(0, 1fr); }
  .side { position: static; height: auto; display: grid; grid-template-columns: 1fr auto; grid-template-areas: "brand foot" "nav nav";
    align-items: center; padding: 12px 16px 0; border-right: 0; border-bottom: 2px solid var(--rule); }
  .side .brand { grid-area: brand; padding: 0; border: 0; }
  .brand-sub { display: none; }
  nav.main { grid-area: nav; flex-direction: row; overflow-x: auto; margin: 8px -16px 0; padding: 0; scrollbar-width: none; border-top: 1px solid var(--hair); }
  nav.main .nav-head { display: none; }
  nav.main a { white-space: nowrap; padding: 9px 12px; }
  nav.main a::before { display: none; }
  .side-foot { grid-area: foot; margin: 0; padding: 0; border: 0; }
  .side-foot > a, .who .avatar, .who-name { display: none; }
  .wrap { padding: 0 16px; }
  main > .wrap { padding-top: 24px; }
  .theme { margin-left: 0; }
}
@media (max-width: 640px) {
  h1 { font-size: 28px; }
  .numerals { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .numeral:nth-child(3) { border-left: 0; }
  .numeral:nth-child(n+3) { border-top: 2px solid var(--rule); }
  .numeral-value { font-size: 52px; }
  .alert-row { grid-template-columns: minmax(0, 1fr) auto; }
  .alert-row > .sev { grid-column: 1 / -1; }
  .alert-row > .alert-main { grid-column: 1 / -1; }
  .alert-row .alert-actions { grid-column: 1 / -1; }
  .spark { width: 120px; }
  table.connections, table.clients { border-bottom: 0; }
  table.connections thead, table.clients thead { display: none; }
  table.connections tr, table.clients tr { display: block; border-bottom: 1px solid var(--hair); padding: 10px 0; }
  table.connections td, table.clients td { display: block; border: 0; padding: 3px 0; text-align: left; }
  .actions { text-align: left; }
  .auth-card { padding: 22px; }
}
`;
