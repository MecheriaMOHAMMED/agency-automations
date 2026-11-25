# DESIGN — Agency Automations UI

Cool slate neutrals and one cobalt accent, light and dark mode, system fonts. Quiet by default: the accent marks what to do next and the numbers that matter, and nothing else. Signed-in pages use a left sidebar (a top bar under 900px); signed-out pages are one centered card.

## Tokens

Define these as CSS custom properties on `:root`. Dark values go under `@media (prefers-color-scheme: dark)` (when no manual choice is set) and under `[data-theme="dark"]` (manual choice). Light values are repeated under `[data-theme="light"]`.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#F8FAFC` | `#0B1020` | Page |
| `--surface` | `#FFFFFF` | `#121A2E` | Cards, tables, inputs |
| `--subtle` | `#F1F5F9` | `#18223A` | Table header, card header, hover |
| `--border` | `#E2E8F0` | `#1F2A44` | 1px hairlines |
| `--border-strong` | `#CBD5E1` | `#2C3A5A` | Inputs, outline buttons |
| `--text` | `#0F172A` | `#E2E8F0` | Body text, headings |
| `--muted` | `#64748B` | `#94A3B8` | Secondary text, metadata |
| `--accent` | `#2F5BEA` | `#6E8BFF` | Primary button, figures, category labels, focus ring, links, current nav item |
| `--accent-soft` | `#EAF0FF` | `#1A2650` | Current nav item, icon tiles, focus halo |
| `--on-accent` | `#FFFFFF` | `#0B1020` | Text on an accent fill |

Contrast: the accent is about 5.2:1 on white and 6:1 on the dark background. Muted text passes AA for normal text on both backgrounds.

Type:
- `--font: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`.
- `--mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`, used for ids and code (scripts, manifests). Figures use the body font with tabular numbers, weight 600, in `--accent`.
- Sizes: 12 (meta, uppercase labels), 15 (body), 16 (section), 26 (page title), 30 (stat tiles). Weights 400 to 650.

Shape and space:
- Radius 8px on controls and 12px on cards.
- Spacing on a 4px grid.
- Page max width 1080px, 32px gutter on desktop and 16px on mobile. Sidebar 248px.

## Rules

- **Accent:** only on primary actions, figures, category labels, links and focus. One accent-filled button per screen at most; every other button is outline.
- **Severity:** in words ("High", "Medium") and weight. High is 600 and medium is 400. No red, yellow or green.
- **Connection status:** a filled dot in `--accent` plus "Connected", or a hollow dot plus "Needs attention" with the reason underneath. Status never relies on colour alone.
- **Severity pills:** High is a filled `--text` pill, Medium an outline pill. Both say the word.
- **Failure notices** ("Could not check: …"): a bordered box (radius 10px) with a round "!" mark. Plain text, never red.
- **Not allowed:** gradients, background images, glow and purple. The only shadow is a very soft card shadow (`--shadow`) and the focus ring.
- **Mode:** follows the system by default, with a light/dark/system toggle in the footer, remembered per user.
- **Responsive:** works at 390px wide with no sideways scrolling. Tables become stacked rows below 640px.

## Components

| Component | Spec |
|---|---|
| Primary button | `--accent` fill, `--on-accent` text, 36px tall, radius 8px |
| Secondary button | Transparent, 1px `--border`, `--text` text |
| Field | `--surface` fill, 1px `--border`, 36px tall. Label above, help text below in `--muted`, error text below in `--text` with an icon. |
| Card | `--surface` with a 1px `--border`, `--shadow`, radius 12px, padding 22px |
| Stat tile | Uppercase label, 30px figure (the key one in `--accent`), one muted note line |
| Alert card | One card per client: header row in `--subtle` with an alert count pill, then rows of category label, severity pill, ad set, headline, and actions on the right |
| Sidebar | Brand mark, grouped nav (Tools, Workspace) with icons, contact, the user and Sign out at the bottom |
| Step (wizard) | Number, title and estimate. Numbered actions, one per line. Generated values in a mono block with a Copy button. A Test button and the result line. |
| Table row | 1px bottom border, 44px minimum height, figures right-aligned in mono |
| Notice | Bordered box, info icon, title in 600, fix in 400 |
| Footer | "Built by TheDarkHorse" · "Contact TheDarkHorse" (mohammed@thedarkhorse.dev) · mode toggle |

## Copy

- Sentence case everywhere. No exclamation marks, no emoji, no "successfully", no "please", no "simply/just/easy".
- Buttons are verb first, 1–3 words: "Run check now", "Test connection", "Copy script".
- Errors give what happened, then what to do, with the exact screen names from `docs/SETUP_FLOW.md`.
- Anything from sample data shows the label "Sample data".

## Digest HTML and email

The in-app digest and emailed reports use the same tokens. Emails are light mode only, with inline styles and system fonts. The accent is used for figures and the primary link only.
