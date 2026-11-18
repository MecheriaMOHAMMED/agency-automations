# DESIGN — Agency Automations UI

Two neutrals and one accent, light and dark mode, system fonts. Quiet by default: the accent marks what to do next and the numbers that matter, and nothing else.

## Tokens

Define these as CSS custom properties on `:root`. Dark values go under `@media (prefers-color-scheme: dark)` (when no manual choice is set) and under `[data-theme="dark"]` (manual choice). Light values are repeated under `[data-theme="light"]`.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#FFFFFF` | `#09090B` | Page |
| `--surface` | `#F4F4F5` | `#18181B` | Cards, table header, inputs |
| `--border` | `#E4E4E7` | `#27272A` | 1px hairlines |
| `--text` | `#18181B` | `#FAFAFA` | Body text, headings |
| `--muted` | `#71717A` | `#A1A1AA` | Secondary text, metadata |
| `--accent` | `#B7410E` | `#E8743B` | Primary button, figures, category labels, focus ring, links |
| `--on-accent` | `#FFFFFF` | `#1A0A03` | Text on an accent fill |

Contrast: the accent is 5.5:1 on white and 6.6:1 on the dark background. Muted text passes AA for normal text on both backgrounds.

Type:
- `--font: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`.
- `--mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`, used for figures, ids and code (scripts, manifests).
- Sizes: 13 (meta), 15 (body), 17 (section), 22 (page title). Weights 400 and 600 only.

Shape and space:
- Radius 8px on controls and 12px on cards.
- Spacing on a 4px grid.
- Page max width 1040px, with a 16px gutter on mobile.

## Rules

- **Accent:** only on primary actions, figures, category labels, links and focus. One accent-filled button per screen at most; every other button is outline.
- **Severity:** in words ("High", "Medium") and weight. High is 600 and medium is 400. No red, yellow or green.
- **Connection status:** a filled dot in `--text` plus "Connected", or a hollow dot plus "Needs attention" with the reason underneath. Status never relies on colour alone.
- **Failure notices** ("Could not check: …"): a bordered box with a 2px `--accent` left border (square corners) and an info icon. Plain text.
- **Not allowed:** gradients, background images, glow, purple, and shadows other than the focus ring.
- **Mode:** follows the system by default, with a light/dark/system toggle in the footer, remembered per user.
- **Responsive:** works at 390px wide with no sideways scrolling. Tables become stacked rows below 640px.

## Components

| Component | Spec |
|---|---|
| Primary button | `--accent` fill, `--on-accent` text, 36px tall, radius 8px |
| Secondary button | Transparent, 1px `--border`, `--text` text |
| Field | `--surface` fill, 1px `--border`, 36px tall. Label above, help text below in `--muted`, error text below in `--text` with an icon. |
| Card | `--bg` with a 1px `--border`, radius 12px, padding 16–20px |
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
