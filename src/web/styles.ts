// App stylesheet. Tokens and rules from docs/DESIGN.md: two neutrals plus one rust accent,
// light and dark, system fonts, no gradients, no shadows other than the focus ring.
export const CSS = `
:root {
  --bg: #FFFFFF; --surface: #F4F4F5; --border: #E4E4E7; --text: #18181B; --muted: #71717A;
  --accent: #B7410E; --on-accent: #FFFFFF;
  --font: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #09090B; --surface: #18181B; --border: #27272A; --text: #FAFAFA; --muted: #A1A1AA;
    --accent: #E8743B; --on-accent: #1A0A03; color-scheme: dark;
  }
}
:root[data-theme="dark"] {
  --bg: #09090B; --surface: #18181B; --border: #27272A; --text: #FAFAFA; --muted: #A1A1AA;
  --accent: #E8743B; --on-accent: #1A0A03; color-scheme: dark;
}
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--text); }
body { font: 15px/1.55 var(--font); -webkit-text-size-adjust: 100%; min-height: 100vh; display: flex; flex-direction: column; }
a { color: var(--accent); text-underline-offset: 2px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.wrap { width: 100%; max-width: 1040px; margin: 0 auto; padding: 0 16px; }
.narrow { max-width: 440px; }
header.top { border-bottom: 1px solid var(--border); }
header.top .wrap { display: flex; align-items: center; gap: 16px; min-height: 56px; flex-wrap: wrap; }
.brand { font-weight: 600; color: var(--text); text-decoration: none; margin-right: auto; }
nav.main { display: flex; gap: 4px 16px; flex-wrap: wrap; align-items: center; font-size: 14px; }
nav.main a { color: var(--muted); text-decoration: none; }
nav.main a[aria-current="page"], nav.main a:hover { color: var(--text); }
main { flex: 1; padding: 32px 0 48px; }
h1 { font-size: 22px; line-height: 1.3; font-weight: 600; margin: 0 0 8px; }
h2 { font-size: 17px; font-weight: 600; margin: 0 0 8px; }
p { margin: 0 0 12px; }
.muted { color: var(--muted); }
.lead { color: var(--muted); margin-bottom: 24px; }
.card { background: var(--bg); border: 1px solid var(--border); border-radius: 12px; padding: 20px; }
.grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
.stack > * + * { margin-top: 16px; }
.label { color: var(--accent); font-size: 12px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; }
.fig { font-family: var(--mono); color: var(--accent); }
form.stack { display: flex; flex-direction: column; gap: 16px; }
.field { display: flex; flex-direction: column; gap: 6px; }
.field label { font-weight: 600; font-size: 14px; }
.field .help { color: var(--muted); font-size: 13px; }
input, select { font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border);
  border-radius: 8px; height: 40px; padding: 0 12px; width: 100%; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 40px; padding: 0 16px;
  border-radius: 8px; font: inherit; font-weight: 600; cursor: pointer; text-decoration: none;
  border: 1px solid var(--border); background: transparent; color: var(--text); }
.btn.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
.btn.link { border: 0; height: auto; padding: 0; font-weight: 400; color: var(--muted); text-decoration: underline; }
.notice { border: 1px solid var(--border); border-left: 2px solid var(--accent); border-radius: 0; padding: 12px 16px; }
.notice strong { display: block; margin-bottom: 2px; }
.error { border: 1px solid var(--border); border-left: 2px solid var(--accent); border-radius: 0; padding: 10px 14px; }
.mono-block { font-family: var(--mono); font-size: 13px; background: var(--surface); border: 1px solid var(--border);
  border-radius: 8px; padding: 10px 12px; overflow-wrap: anywhere; }
.status { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--muted); }
.dot { width: 8px; height: 8px; border-radius: 50%; border: 1.5px solid var(--text); display: inline-block; }
.dot.on { background: var(--text); }
table { width: 100%; border-collapse: collapse; }
td, th { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--border); font-size: 14px; }
th { color: var(--muted); font-weight: 600; font-size: 13px; }
footer.bottom { border-top: 1px solid var(--border); font-size: 13px; color: var(--muted); }
footer.bottom .wrap { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; min-height: 56px; padding-top: 8px; padding-bottom: 8px; }
footer.bottom a { color: var(--muted); }
.theme { margin-left: auto; display: inline-flex; gap: 4px; }
.theme button { font: inherit; font-size: 13px; color: var(--muted); background: none; border: 1px solid transparent;
  border-radius: 6px; padding: 2px 8px; cursor: pointer; }
.theme button[aria-pressed="true"] { color: var(--text); border-color: var(--border); }
.row-between { display: flex; justify-content: space-between; align-items: baseline; gap: 8px 16px; flex-wrap: wrap; }
.row-gap { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.steps { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 10px; }
.steps li > span { display: block; font-size: 14px; }
.steps.numbered li { padding-left: 4px; }
code { font-family: var(--mono); font-size: 13px; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; padding: 0 4px; }
.result-ok { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; border: 1px solid var(--border); border-radius: 8px; padding: 12px 16px; }
.result-ok .plain-list { flex-basis: 100%; }
.plain-list { margin: 4px 0 0; padding-left: 18px; color: var(--muted); font-size: 14px; }
.help-line { font-size: 13px; }
.small { font-size: 13px; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.actions { white-space: nowrap; text-align: right; }
.actions .btn { height: 32px; padding: 0 12px; font-size: 14px; }
.summary { font-size: 17px; font-weight: 600; }
.alerts { list-style: none; margin: 0; padding: 0; }
.alert-row { padding: 12px 0; }
.alert-row + .alert-row { border-top: 1px solid var(--border); }
.alert-meta { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; font-size: 12px; }
.sev { color: var(--muted); font-weight: 400; }
.sev.high { color: var(--text); font-weight: 600; }
.alert-id { font-family: var(--mono); color: var(--muted); margin-left: auto; }
.alert-subject { font-weight: 600; margin: 4px 0 2px; }
.alert-headline { margin: 0; }
.sample-tag { display: inline-block; font-size: 12px; color: var(--muted); border: 1px solid var(--border); border-radius: 999px; padding: 2px 10px; }
.card h2 { margin-bottom: 4px; }
@media (max-width: 640px) {
  table.connections thead { display: none; }
  table.connections tr { display: block; border-bottom: 1px solid var(--border); padding: 8px 0; }
  table.connections td { display: block; border: 0; padding: 4px 0; text-align: left; }
  .actions { text-align: left; }
}
.alert-actions { margin-top: 8px; }
.alert-actions form { margin: 0; }
.small-btn { height: 30px; padding: 0 10px; font-size: 13px; }
.small-select { height: 30px; width: auto; padding: 0 8px; font-size: 13px; }
.sentence { line-height: 2.4; margin: 0; }
input.inline { display: inline-block; width: 6.5em; height: 32px; margin: 0 4px; padding: 0 8px; font-family: var(--mono); }
.toggle { display: inline-flex; gap: 6px; align-items: center; font-size: 14px; }
pre.script { white-space: pre; overflow: auto; max-height: 320px; margin: 0; }
@media (max-width: 640px) {
  table.clients thead { display: none; }
  table.clients tr { display: block; border-bottom: 1px solid var(--border); padding: 8px 0; }
  table.clients td { display: block; border: 0; padding: 4px 0; }
}
h1, h2, p, td, li { overflow-wrap: anywhere; }
td.nowrap { overflow-wrap: normal; white-space: nowrap; }
@media (max-width: 640px) { main { padding-top: 24px; } .theme { margin-left: 0; } }
`;
