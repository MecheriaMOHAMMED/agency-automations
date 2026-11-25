// App stylesheet. Tokens and rules from docs/DESIGN.md: cool slate neutrals plus one cobalt accent,
// light and dark, system fonts. Severity is shown in words and weight, never colour.
export const CSS = `
:root {
  --bg: #F8FAFC; --surface: #FFFFFF; --subtle: #F1F5F9; --border: #E2E8F0; --border-strong: #CBD5E1;
  --text: #0F172A; --muted: #64748B; --accent: #2F5BEA; --accent-soft: #EAF0FF; --on-accent: #FFFFFF;
  --side: #FFFFFF; --shadow: 0 1px 2px rgba(15, 23, 42, .04), 0 1px 3px rgba(15, 23, 42, .06);
  --font: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --radius: 12px;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #0B1020; --surface: #121A2E; --subtle: #18223A; --border: #1F2A44; --border-strong: #2C3A5A;
    --text: #E2E8F0; --muted: #94A3B8; --accent: #6E8BFF; --accent-soft: #1A2650; --on-accent: #0B1020;
    --side: #0E1526; --shadow: 0 1px 2px rgba(0, 0, 0, .3); color-scheme: dark;
  }
}
:root[data-theme="dark"] {
  --bg: #0B1020; --surface: #121A2E; --subtle: #18223A; --border: #1F2A44; --border-strong: #2C3A5A;
  --text: #E2E8F0; --muted: #94A3B8; --accent: #6E8BFF; --accent-soft: #1A2650; --on-accent: #0B1020;
  --side: #0E1526; --shadow: 0 1px 2px rgba(0, 0, 0, .3); color-scheme: dark;
}
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--text); }
body { font: 15px/1.55 var(--font); -webkit-text-size-adjust: 100%; -webkit-font-smoothing: antialiased; min-height: 100vh; }
a { color: var(--accent); text-underline-offset: 3px; text-decoration-thickness: 1px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
svg.icon { width: 18px; height: 18px; flex: none; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }

/* ---------- Shell: sidebar + content ---------- */
.shell { display: grid; grid-template-columns: 248px minmax(0, 1fr); min-height: 100vh; }
.side { background: var(--side); border-right: 1px solid var(--border); position: sticky; top: 0; height: 100vh;
  display: flex; flex-direction: column; padding: 20px 14px; gap: 20px; overflow-y: auto; }
.brand { display: flex; align-items: center; gap: 10px; color: var(--text); text-decoration: none; font-weight: 650; letter-spacing: -.01em; padding: 0 8px; }
.brand-mark { width: 30px; height: 30px; border-radius: 8px; background: var(--accent); color: var(--on-accent);
  display: grid; place-items: center; font-size: 13px; font-weight: 700; letter-spacing: 0; flex: none; }
.brand small { display: block; font-size: 12px; font-weight: 400; color: var(--muted); letter-spacing: 0; }
nav.main { display: flex; flex-direction: column; gap: 2px; }
nav.main .nav-head { font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); padding: 14px 10px 6px; }
nav.main a { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 8px; color: var(--muted); text-decoration: none; font-size: 14px; font-weight: 500; }
nav.main a:hover { background: var(--subtle); color: var(--text); }
nav.main a[aria-current="page"] { background: var(--accent-soft); color: var(--accent); }
.side-foot { margin-top: auto; display: flex; flex-direction: column; gap: 12px; border-top: 1px solid var(--border); padding-top: 16px; font-size: 13px; }
.side-foot a { color: var(--muted); text-decoration: none; display: flex; align-items: center; gap: 8px; padding: 0 10px; }
.side-foot a:hover { color: var(--text); }
.who { display: flex; align-items: center; gap: 10px; padding: 0 8px; }
.avatar { width: 30px; height: 30px; border-radius: 50%; background: var(--subtle); border: 1px solid var(--border);
  display: grid; place-items: center; font-size: 12px; font-weight: 600; color: var(--text); flex: none; }
.who-name { font-weight: 600; font-size: 13px; line-height: 1.3; }
.who form { margin: 0; }
.content { display: flex; flex-direction: column; min-width: 0; }
main { flex: 1; padding: 36px 0 56px; }
.wrap { width: 100%; max-width: 1080px; margin: 0 auto; padding: 0 32px; }
.narrow { max-width: 480px; }
footer.bottom { font-size: 12px; color: var(--muted); }
footer.bottom .wrap { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; min-height: 52px; border-top: 1px solid var(--border); }
footer.bottom a { color: var(--muted); }
.theme { margin-left: auto; display: inline-flex; gap: 2px; padding: 2px; background: var(--subtle); border: 1px solid var(--border); border-radius: 8px; }
.theme button { font: inherit; font-size: 12px; color: var(--muted); background: none; border: 0; border-radius: 6px; padding: 3px 10px; cursor: pointer; }
.theme button[aria-pressed="true"] { color: var(--text); background: var(--surface); box-shadow: var(--shadow); }

/* Signed-out pages: centered card */
.auth { min-height: 100vh; display: flex; flex-direction: column; }
.auth header.top { padding: 24px 0; }
.auth header.top .wrap { display: flex; }
.auth main { padding-top: 24px; }
.auth-card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 32px; box-shadow: var(--shadow); }

/* ---------- Type ---------- */
h1 { font-size: 26px; line-height: 1.25; font-weight: 650; letter-spacing: -.02em; margin: 0 0 6px; }
h2 { font-size: 16px; line-height: 1.35; font-weight: 600; letter-spacing: -.01em; margin: 0 0 8px; }
p { margin: 0 0 12px; }
.muted { color: var(--muted); }
.lead { color: var(--muted); margin-bottom: 24px; max-width: 68ch; }
.label { color: var(--accent); font-size: 11px; font-weight: 650; letter-spacing: .07em; text-transform: uppercase; }
.fig { font-variant-numeric: tabular-nums; font-weight: 600; color: var(--accent); }
.small, .help-line { font-size: 13px; }
code { font-family: var(--mono); font-size: 12.5px; background: var(--subtle); border: 1px solid var(--border); border-radius: 5px; padding: 1px 5px; }

/* ---------- Building blocks ---------- */
.card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 22px; box-shadow: var(--shadow); }
.card h2 { margin-bottom: 4px; }
.grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); }
.stack > * + * { margin-top: 18px; }
.row-between { display: flex; justify-content: space-between; align-items: center; gap: 12px 16px; flex-wrap: wrap; }
.row-gap { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.page-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
.page-head h1 { margin: 0; }
.page-head .lead { flex-basis: 100%; margin: 0; }

/* Forms */
form.stack { display: flex; flex-direction: column; gap: 18px; }
form.stack > * + * { margin-top: 0; }
.field { display: flex; flex-direction: column; gap: 6px; }
.field label { font-weight: 600; font-size: 14px; }
.field .help { color: var(--muted); font-size: 13px; }
input, select, textarea { font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border-strong);
  border-radius: 8px; height: 40px; padding: 0 12px; width: 100%; transition: border-color .15s, box-shadow .15s; }
textarea { height: auto; padding: 10px 12px; line-height: 1.55; }
input:focus, select:focus, textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
input[type="checkbox"] { width: 16px; height: 16px; accent-color: var(--accent); padding: 0; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 38px; padding: 0 16px;
  border-radius: 8px; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; text-decoration: none; white-space: nowrap;
  border: 1px solid var(--border-strong); background: var(--surface); color: var(--text); transition: background .15s, border-color .15s; }
.btn:hover { background: var(--subtle); }
.btn.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
.btn.primary:hover { filter: brightness(1.08); background: var(--accent); }
.btn.link { border: 0; height: auto; padding: 0; font-weight: 500; font-size: 13px; color: var(--muted); background: none; text-decoration: none; }
.btn.link:hover { color: var(--text); background: none; }
.small-btn { height: 30px; padding: 0 12px; font-size: 13px; }
.small-select { height: 30px; width: auto; padding: 0 8px; font-size: 13px; }

/* Notices: bordered with an icon mark, never red */
.notice, .error { position: relative; background: var(--surface); border: 1px solid var(--border-strong); border-radius: 10px; padding: 14px 16px 14px 44px; }
.notice::before, .error::before { content: "!"; position: absolute; left: 14px; top: 14px; width: 20px; height: 20px; border-radius: 50%;
  border: 1.5px solid var(--text); font-size: 12px; font-weight: 700; display: grid; place-items: center; line-height: 1; }
.notice strong { display: block; margin-bottom: 2px; }
.notice span { display: block; color: var(--muted); }
.result-ok { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; background: var(--accent-soft); border: 1px solid var(--border); border-radius: 10px; padding: 12px 16px; }
.result-ok .plain-list { flex-basis: 100%; }
.plain-list { margin: 4px 0 0; padding-left: 18px; color: var(--muted); font-size: 14px; }
.mono-block { font-family: var(--mono); font-size: 12.5px; background: var(--subtle); border: 1px solid var(--border);
  border-radius: 8px; padding: 10px 12px; overflow-wrap: anywhere; }
pre.script { white-space: pre; overflow: auto; max-height: 320px; margin: 0; }

/* Status */
.status { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; color: var(--muted); font-weight: 500; }
.dot { width: 8px; height: 8px; border-radius: 50%; border: 1.5px solid var(--muted); display: inline-block; }
.dot.on { background: var(--accent); border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.pill { display: inline-flex; align-items: center; height: 22px; padding: 0 9px; border-radius: 999px; font-size: 12px; font-weight: 600;
  border: 1px solid var(--border-strong); color: var(--muted); background: var(--surface); }
.sample-tag { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: var(--muted);
  border: 1px dashed var(--border-strong); border-radius: 999px; padding: 3px 11px; }

/* Tables */
table { width: 100%; border-collapse: separate; border-spacing: 0; background: var(--surface); border: 1px solid var(--border);
  border-radius: var(--radius); overflow: hidden; box-shadow: var(--shadow); }
td, th { text-align: left; padding: 12px 14px; border-bottom: 1px solid var(--border); font-size: 14px; vertical-align: middle; }
tbody tr:last-child td { border-bottom: 0; }
th { color: var(--muted); font-weight: 600; font-size: 12px; letter-spacing: .04em; text-transform: uppercase; background: var(--subtle); }
tbody tr:hover td { background: color-mix(in srgb, var(--subtle) 55%, transparent); }
.card table { box-shadow: none; }
.actions { white-space: nowrap; text-align: right; }
.actions .btn { height: 32px; padding: 0 12px; font-size: 13px; }
td.nowrap { overflow-wrap: normal; white-space: nowrap; }

/* Steps */
.steps { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 10px; }
.steps li > span { display: block; font-size: 14px; }
.steps.numbered li { padding-left: 4px; }
.steps li::marker { color: var(--accent); font-weight: 600; }

/* ---------- Home tools ---------- */
.tool { display: flex; flex-direction: column; gap: 12px; }
.tool-icon { width: 40px; height: 40px; border-radius: 10px; background: var(--accent-soft); color: var(--accent); display: grid; place-items: center; }
.tool-icon svg.icon { width: 20px; height: 20px; }
.tool h2 { margin: 0; }
.tool p { color: var(--muted); margin: 0; flex: 1; }
.tool .row-between { border-top: 1px solid var(--border); padding-top: 12px; }
.tool a.open { font-weight: 600; text-decoration: none; }

/* ---------- Watcher digest ---------- */
.summary { font-size: 15px; font-weight: 500; color: var(--muted); }
.stats { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); }
.stat { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px 18px; box-shadow: var(--shadow); }
.stat-label { font-size: 12px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
.stat-value { font-size: 30px; font-weight: 650; letter-spacing: -.02em; line-height: 1.2; margin-top: 4px; font-variant-numeric: tabular-nums; }
.stat.key .stat-value { color: var(--accent); }
.stat-note { font-size: 13px; color: var(--muted); }
.client-card { padding: 0; overflow: hidden; }
.client-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 14px 20px; border-bottom: 1px solid var(--border); background: var(--subtle); }
.client-head h2 { margin: 0; font-size: 15px; }
.alerts { list-style: none; margin: 0; padding: 0; }
.alert-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 24px; align-items: center; padding: 16px 20px; }
.alert-row + .alert-row { border-top: 1px solid var(--border); }
.alert-meta { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; font-size: 12px; }
.sev { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 999px; font-size: 11px; font-weight: 600;
  letter-spacing: .03em; text-transform: uppercase; border: 1px solid var(--border-strong); color: var(--muted); }
.sev.high { background: var(--text); border-color: var(--text); color: var(--bg); }
.alert-id { font-family: var(--mono); color: var(--muted); font-size: 11px; }
.alert-subject { font-weight: 600; margin: 6px 0 2px; }
.alert-headline { margin: 0; font-size: 14px; }
.alert-actions { margin: 0; justify-self: end; }
.alert-actions form { margin: 0; }
p.status.alert-actions { background: var(--subtle); border-radius: 999px; padding: 4px 12px; }
.digest-foot { font-size: 13px; }
.digest-foot p { margin: 0 0 4px; }

/* Rules sentences */
.sentence { line-height: 2.5; margin: 0; }
input.inline { display: inline-block; width: 6.5em; height: 32px; margin: 0 4px; padding: 0 8px; font-variant-numeric: tabular-nums; font-weight: 600; }
.toggle { display: inline-flex; gap: 8px; align-items: center; font-size: 14px; font-weight: 500; }

.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
h1, h2, p, td, li { overflow-wrap: anywhere; }

/* ---------- Small screens: sidebar becomes a top bar ---------- */
@media (max-width: 900px) {
  .shell { grid-template-columns: minmax(0, 1fr); }
  .side { position: static; height: auto; display: grid; grid-template-columns: 1fr auto; grid-template-areas: "brand foot" "nav nav";
    align-items: center; padding: 12px 16px; gap: 10px; border-right: 0; border-bottom: 1px solid var(--border); }
  .side .brand { grid-area: brand; padding: 0; }
  nav.main { grid-area: nav; }
  nav.main { flex-direction: row; overflow-x: auto; gap: 4px; margin: 0 -16px; padding: 0 16px 2px; scrollbar-width: none; }
  nav.main .nav-head { display: none; }
  nav.main a { white-space: nowrap; padding: 6px 10px; }
  nav.main a svg.icon { display: none; }
  .side-foot { grid-area: foot; margin: 0; padding: 0; border: 0; }
  .side-foot > a { display: none; }
  .who { padding: 0; }
  .who .avatar { display: none; }
  .who-name { display: none; }
  .wrap { padding: 0 16px; }
  main { padding-top: 24px; }
  .theme { margin-left: 0; }
}
@media (max-width: 640px) {
  h1 { font-size: 22px; }
  .alert-row { grid-template-columns: minmax(0, 1fr); }
  .alert-actions { justify-self: start; }
  table.connections, table.clients { border: 0; box-shadow: none; background: none; }
  table.connections thead, table.clients thead { display: none; }
  table.connections tr, table.clients tr { display: block; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 10px 14px; margin-bottom: 10px; }
  table.connections td, table.clients td { display: block; border: 0; padding: 4px 0; text-align: left; }
  .actions { text-align: left; }
  .auth-card { padding: 22px; }
}
`;
