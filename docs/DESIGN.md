# DESIGN — Agency Automations UI

A Swiss-style instrument: warm paper and ink with one cobalt accent, light and dark mode. Archivo for words and big numerals, JetBrains Mono for labels and values. Structure comes from thick ink rules, not boxes or shadows. Quiet by default: the accent marks what to do next and the numbers that matter, and nothing else. Signed-in pages use a left sidebar (a top bar under 900px); signed-out pages are one ruled card.

## Tokens

Define these as CSS custom properties on `:root`. Dark values go under `@media (prefers-color-scheme: dark)` (when no manual choice is set) and under `[data-theme="dark"]` (manual choice).

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#ECECE8` | `#0E0E0C` | Page (paper) |
| `--surface` | `#F6F6F3` | `#171714` | Cards, inputs, row hover |
| `--text` | `#111111` | `#EDEDE6` | Body text, headings, current nav item fill |
| `--muted` | `#5C5C56` | `#9C9C94` | Secondary text, metadata |
| `--rule` | `#111111` | `#EDEDE6` | 2px structural rules, outline buttons |
| `--hair` | `#C8C8C1` | `#2F2F2B` | 1px row dividers |
| `--field` | `#8E8E86` | `#55554F` | Input borders |
| `--accent` | `#2448D8` | `#7B9BFF` | Primary button, figures, the key numeral, category labels, links, focus, sparkline limit |
| `--accent-soft` | `#DCE2F7` | `#1B2347` | Test result box |
| `--on-accent` | `#FFFFFF` | `#0E0E0C` | Text on an accent fill |

Contrast: the accent is 5.9:1 on the light paper and 7.3:1 on the dark page; muted text is 5.7:1 and 7:1; input borders are 3:1 (the non-text minimum).

Type (bundled with the app, SIL Open Font License, files and licenses in `src/web/fonts/`, served at `/fonts/*`; no page loads anything from another site):
- `--font: "Archivo"`, then system fonts. Body 15px/400. Page titles 34px/800 with tight tracking. Client names 20px/800 uppercase. Watcher numerals 68px/800, two digits ("05").
- `--mono: "JetBrains Mono"`, then system mono. Labels, nav, status, values, ids, code: 11–12.5px, uppercase with letter spacing for labels.

Shape and space:
- Square corners everywhere (0px). No shadows.
- 2px rules for structure (sidebar edge, section tops, numeral grid), 1px `--hair` between rows.
- Spacing on a 4px grid. Page max width 1120px, 36px gutter on desktop and 16px on mobile. Sidebar 232px.

## Rules

- **Accent:** only on primary actions, figures, the key numeral, category labels, links, focus and the sparkline limit line. One accent-filled button per screen at most; every other button is an ink outline.
- **Severity:** a word ("High", "Medium") with a filled square for High and an empty square for Medium. High is bold ink, Medium is muted. No red, yellow or green.
- **Connection status:** a filled accent square plus "Connected", or an empty square plus the state in words. Status never relies on colour alone.
- **Failure notices** ("Could not check: …"): a 1.5px ink box with a square "!" mark. Plain text, never red.
- **Sparklines:** 14 days of the metric the rule checked (month to date for budget pace), ink line, dashed accent limit line, a square on the last point. Decorative (`aria-hidden`): the value and limit are always written next to them.
- **Not allowed:** gradients, background images, glow, purple, rounded corners and shadows.
- **Mode:** follows the system by default, with a system/light/dark toggle in the footer, remembered per user.
- **Responsive:** works at 375px wide with no sideways scrolling. Numerals become 2 by 2, alert rows stack, tables become stacked rows below 640px.

## Components

| Component | Spec |
|---|---|
| Primary button | `--accent` fill, `--on-accent` text, 38px tall, square; hover turns ink |
| Secondary button | Transparent, 1.5px `--rule` border, ink text; hover fills ink |
| Field | Mono uppercase label above, `--surface` fill, 1px `--field` border, 40px tall, help text below in `--muted` |
| Card | `--surface`, 1px `--hair` border with a 2px `--rule` top, padding 22px |
| Sidebar | Two-line uppercase wordmark, numbered nav groups ("01 Tools", "02 Workspace") in mono uppercase with square markers, the current item filled ink; contact, the user and Sign out at the bottom |
| Watcher strip | Mono line above the title: "Morning check" and "Check for date · ran time", 2px rule below |
| Numerals | Four cells between 2px rules: Alerts (accent), Clear, Checked, and Hidden or Not checked |
| Client block | 2px rule, client name in 800 uppercase, alert count in mono, then alert rows |
| Alert row | Severity, category label + id + ad set + headline, value against limit in mono, sparkline, actions or current state |
| Step (wizard) | Number, title and estimate. Numbered actions, one per line. Generated values in a mono block with a Copy button. A Test button and the result line. |
| Table | 2px rules top and bottom, mono uppercase header, 1px `--hair` rows |
| Footer | Mono: "Built by TheDarkHorse" · "Contact TheDarkHorse" (mohammed@thedarkhorse.dev) · mode toggle |

## Copy

- Sentence case everywhere. No exclamation marks, no emoji, no "successfully", no "please", no "simply/just/easy".
- Buttons are verb first, 1–3 words: "Run check now", "Test connection", "Copy script".
- Errors give what happened, then what to do, with the exact screen names from `docs/SETUP_FLOW.md`.
- Anything from sample data shows the label "Sample data".

## Digest HTML and email

The in-app digest and the HTML digest use the same tokens. Email clients may not load the bundled fonts, so emails name them first and fall back to system fonts; there are no sparklines in email. The accent is used for figures and the primary link only.
