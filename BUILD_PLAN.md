# BUILD_PLAN — Morning Ad-Account Watcher

Do the phases in order. Each has a gate; stop at the gate and report before moving on (unless told to continue). Read `CLAUDE.md`, `SPEC.md` and `DEMO_DATA.md` first.

## Phase 0 — Scaffold
- `npm init`, TypeScript strict, ESM, Vitest, `better-sqlite3`, `tsx` for running scripts.
- Create the folders and the npm scripts listed in `CLAUDE.md` (scripts may point at stubs).
- `.gitignore` (node_modules, out/, *.db, .env), `.env.example` with `SLACK_WEBHOOK_URL=` only.
- Copy the three docs into `docs/`. Put `CLAUDE.md` at the root.
**Gate:** `npm test` runs (zero tests allowed), `npm run typecheck` passes.

## Phase 1 — Domain and store
- `domain/types.ts`: Client, Adset, DailyMetric, WatchRule, RuleHit, Alert, Run.
- `domain/dates.ts`: add/subtract days, month start/end, days remaining, `range(from, to)`. Date strings only. Unit-test month boundaries, leap day, and the first day of a month.
- `store/interfaces.ts` and `store/sqlite.ts`: schema from `SPEC.md` section 6, with migration on open.
**Gate:** store round-trip tests pass (insert and read clients, ad sets, metrics, alerts).

## Phase 2 — Seed
- `seed/fixtures.ts`: clients, ad sets, default rules, the Nova override, exactly as in `DEMO_DATA.md`.
- `seed/generate.ts`: mulberry32, the generation rules, the five events and three traps.
- `npm run seed` creates `demo.db`, idempotent (running twice changes nothing).
**Gate tests:**
1. Two seeds produce identical content (hash all rows).
2. 15 ad sets × 90 days of rows exist; lc-2 has rows only from 2026-11-09.
3. Event values match `DEMO_DATA.md` exactly (spot-check each event's days).
4. Baseline conversions equal `base_conv` on every non-event day.

## Phase 3 — Rule engine (the core)
- One file per rule in `src/rules/`, plus `index.ts` that resolves the effective rule set (client override replaces default of the same type) and runs them.
- Pure functions. Param validation: invalid params return a `skipped` result with a reason.
**Gate tests (all must pass):**
1. On 2026-11-16 the engine returns exactly the five hits listed in `DEMO_DATA.md`, with the stated severity, ad set, and headline wording. Numeric headline parts for E4 are asserted within the stated ranges.
2. Traps T1, T2, T4, T5 produce no hits.
3. T3: for every date from 2026-09-01 to 2026-11-10, no rule produces a hit for any client.
4. Each rule has unit tests for its edges: exactly at threshold (no fire), just over (fire), zero conversions, missing day rows in `no_delivery`, impressions just below the guard, first day of month for `budget_pace`.
5. The Nova override is the rule selected for Nova's `no_delivery` and the agency default for the other clients.
6. Invalid params skip the rule and produce a reason.

## Phase 4 — Runner, dedupe, failure honesty
- `runner/check.ts`: the algorithm in `SPEC.md` section 8, with an injectable data source so tests can throw `ConnectorError`.
- `runner/dedupe.ts`: section 9.
- CLI: `check`, `ack`, `snooze`.
**Gate tests:** the dedupe scenario (`DEMO_DATA.md` section 6) and failure scenarios F1 to F4. Also: `check` without `--date` exits non-zero with a usage message.

## Phase 5 — Digest renderers
- `digest/text.ts`, `digest/slack.ts` (Block Kit JSON), `digest/html.ts` (self-contained, brand per `CLAUDE.md`).
- `npm run digest`, `npm run preview` (writes `out/digest.html`).
- Optional: if `SLACK_WEBHOOK_URL` is set, `npm run check -- --post` sends the Slack JSON. Without it, nothing is sent and nothing fails.
**Gate:**
1. Snapshot tests for the text and Slack output of the 2026-11-16 demo digest, and for the all-clear, some-failed and all-failed cases.
2. The all-clear line never appears when any client failed (explicit test).
3. Every rendering of demo data contains `Sample data`.
4. Open `out/digest.html` and verify visually at 390px and 1080px width: no horizontal scroll, text readable, alert categories in amber, nothing purple. Save two screenshots in `out/`.

## Phase 6 — Demo script
- `npm run demo`: seed, fresh check for 2026-11-16, write `out/digest.html`, print the text digest.
- `README.md`: what it is, the one-command demo, the rule list in plain words, and a "What it does not do" section (never changes an ad account).
- `docs/DEMO_SCRIPT.md`: the 2-minute screen recording script (below).
**Gate:** on a clean clone, `npm ci && npm run demo` works with no other setup; running it twice gives identical output; `npm test` and `npm run typecheck` pass.

### Demo script (2 minutes, screen only)
1. Show `rules` for the demo agency: five rules, plain numbers.
2. Run `npm run demo`.
3. Show the digest: 5 accounts checked, 5 alerts across 4, one account clear.
4. Open one alert and point at the numbers behind it (the CPA, the cap, the budget projection).
5. Run `npm run snooze` on one alert and `npm run ack` on another; run the check again for the next date and show they stay hidden.
6. Close on the contrast: every account checked in under a second, one message to read. Say plainly it is sample data.

## Later phases (do not build now)
- **Phase 7:** n8n wrapper (schedule trigger, call the CLI or an HTTP route, post to Slack, handle interactivity).
- **Phase 8:** Meta Ads and Google Ads read-only connectors behind `MetricsStore`; sandbox/test accounts first.
- **Phase 9:** Postgres/Supabase store; per-agency settings UI.

## Working agreements
- Commit after each green gate with a message like `phase 3: rule engine, gate passing`.
- If the spec is ambiguous, pick the simplest reading, record it in `docs/OPEN_QUESTIONS.md`, continue.
- Do not add dependencies beyond: typescript, tsx, vitest, better-sqlite3, @types/node. Ask before adding anything else.
