# SPEC — Agency Automations, build 1 (self-setup)

This merges `docs/specs/00-foundation.md`, `01-automated-client-reporting.md`, `02-morning-ad-account-watcher.md` and `03-client-onboarding-autopilot.md` with the watcher already built (Phases 0–5). The reference specs still hold for detail and test plans, except where this document says otherwise. Section 13 lists every deviation.

## 1. Product

An agency deploys one copy of the app for itself, sets it up in the browser, and gets three automations on its own accounts:

| Tool | What it does | Trigger |
|---|---|---|
| Watcher | Flags ad sets that break the agency's rules; one digest of exceptions | Daily, early morning, agency timezone |
| Reporting | Facts in code, AI summary, number check, human approval, email to client | Weekly or monthly per client |
| Onboarding | Drive folder, ClickUp list, Slack channel, welcome email for a new client | Intake form submitted |

Users:
- **Owner** (agency owner or ops lead): deploys, runs the setup wizard, sets rules and templates, invites the team.
- **Member** (media buyer, account manager): reads digests, acknowledges and snoozes, approves reports, fills intake forms.

## 2. Deployment and setup model

- **One instance per agency.** A Railway template creates the app and a Postgres database. The template generates `APP_SECRET` and wires `DATABASE_URL`, so the user types no environment variables.
- **First visit:** the owner creates an account (email and password), then the setup wizard starts. The wizard can be left and resumed at any point.
- **Connections, not configuration files.** Every external service is a connection the user adds in the wizard or on the Connections page. Each one has a Test button.
- **Tools unlock** when their required connections pass their tests:

| Tool | Required | Optional |
|---|---|---|
| Watcher | One data source (Meta, Google Ads Script, CSV or sample data) | Slack (without it the digest is shown in the app and can be emailed) |
| Reporting | One data source, email (SMTP) | AI provider (without it: numbers-only draft), GA4, Slack (without it: approve in the app) |
| Onboarding | At least one of Drive, ClickUp, Slack, email | The rest of that list |

- **Try with sample data:** one click loads the fictional agency from `docs/DEMO_DATA.md` as sample clients (`is_sample = true`). Everything rendered from them says "Sample data". One click removes them.
- **Updates:** redeploy from the template repo; migrations run on boot.

## 3. Architecture

```
Browser (owner, members)  ─►  Web (Hono, server-rendered)
                                  │
Scheduler (croner, in process) ─► Tool engine: watcher · reporting · onboarding
                                  │
                                  ├─► Store (Postgres; settings vault encrypted)
                                  ├─► Connectors (read): meta, google-ads (script ingest), ga4, csv, sample
                                  └─► Outputs (write): slack, email, ai, drive, clickup
Slack buttons ─► /slack/actions   Google Ads Script ─► /ingest/google-ads   Tally ─► /hooks/intake
```

- One Node process. The scheduler takes a Postgres advisory lock per job so a duplicate process cannot double-run.
- Only `src/scheduler` and `src/cli.ts` read the wall clock. They compute the agency-local date and pass it to the tools.
- Every connector and output takes an injectable `fetch` (or transport for SMTP), so tests run on recorded fixtures.

## 4. Data model (Postgres, integer cents)

```sql
agency            (id, name, timezone, currency, contact_line_enabled bool)
users             (id, email unique, name, password_hash, role 'owner'|'member', created_at)
sessions          (id, user_id, expires_at)
settings          (key PK, value_encrypted bytea, last4 text, updated_at)

clients           (id, name, slug unique, monthly_budget_cents, owner_user_id null, status, is_sample bool, created_at)
connections       (id, kind, client_id null, external_account_id, status 'untested'|'ok'|'failing',
                   last_test_at, last_sync_at, last_error_code, last_error_text, settings_key)
entities          (id, client_id, source, level 'account'|'campaign'|'adset', name, status 'active'|'paused', watched bool)
metrics_daily     (client_id, source, level, entity_id, date, spend_cents, impressions, clicks,
                   conversions, conversion_value_cents, sessions,
                   PRIMARY KEY (client_id, source, level, entity_id, date))

runs              (id, workflow, client_id null, period_key, status, started_at, finished_at,
                   clients_checked, clients_failed, error,
                   UNIQUE (workflow, client_id, period_key))
run_events        (id, run_id, level, step, message, detail jsonb, created_at)
run_items         (run_id, alert_id, kind, client_id, adset_id, rule_type, severity, headline, observed jsonb)

watch_rules       (id, client_id null, rule_type, params jsonb, severity, active)
alerts            (id, client_id, adset_id null, rule_id, rule_type, severity, first_seen, last_seen,
                   status, observed jsonb, shown_observed jsonb, headline, snoozed_until, clean_days,
                   acknowledged_by null)

report_configs    (id, client_id, cadence, send_day, send_time, recipients text[], tone, kpis text[], active)
reports           (id, client_id, period_start, period_end, facts jsonb, draft_text, final_text,
                   status, flagged_figures jsonb, approved_by, approved_at, sent_at)

onboarding_templates (id, service, folder_tree jsonb, task_list jsonb, access_checklist jsonb)
onboardings       (id, client_id, payload jsonb, status, started_at, finished_at)
onboarding_steps  (id, onboarding_id, step, status, external_id, external_url, error, attempts, updated_at)
```

- `connections.kind`: `meta_ads` | `google_ads_script` | `ga4` | `csv` | `sample` | `slack` | `smtp` | `ai` | `google_drive` | `clickup`.
- `settings` keys hold every secret (tokens, keys, passwords). Connections point to a key; they never hold a secret themselves.
- The watcher reads `metrics_daily` at `level = 'adset'` (ad group for Google Ads) through `MetricsStore`, which maps rows into `DailyMetric`.

## 5. Connector contract

```ts
interface Connection {
  test(): Promise<{ ok: true; summary: string } | { ok: false; code: string; message: string; fix: string }>;
}
interface Connector extends Connection {
  discover(): Promise<{ clients: DiscoveredClient[]; entities: DiscoveredEntity[] }>;
  sync(range: { from: string; to: string }): Promise<SyncResult>;   // upserts metrics_daily
}
```

Rules:
- Connectors fetch and normalise only. No business logic.
- On an API error a connector throws `ConnectorError(clientId, code, message)`. The run records it and keeps going with the other clients. It never writes partial data silently.
- Every error code a connector can produce has an entry in the error catalogue (`docs/SETUP_FLOW.md`), with the plain message and the fix.

Sources:
- **Meta Ads:** system-user token with `ads_read`, for ad accounts in the agency's own Business Manager. Calls the Graph API `/act_{id}/insights` at `level=adset`, daily breakdown, plus the ad set list for names and status.
- **Google Ads (script ingest):** no developer token. The app generates a Google Ads Script that already contains this instance's URL and a per-instance ingest secret. The script runs daily in Google Ads, reads ad group stats for the last 7 days, and POSTs them to `/ingest/google-ads`. The endpoint checks the secret and upserts idempotently. A connection is "failing" if no ingest arrived for yesterday by the time the watcher runs.
- **GA4:** a service-account key file, uploaded in the wizard. The user adds the service-account email as a Viewer on the property. The app calls the Data API `runReport` with a JWT signed by `node:crypto` (RS256).
- **CSV:** the user uploads a file and maps its columns once. The mapping is saved and reused for later uploads.
- **Sample:** the deterministic generator from `src/seed`.

## 6. Outputs

- **Slack:**
  - The wizard builds a "Create Slack app" link (`api.slack.com/apps?new_app=1&manifest_json=…`). The manifest carries the bot scopes (`chat:write`, `channels:manage`, `channels:read`, `users:read`, `users:read.email`) and an interactivity URL pointing at this instance.
  - After installing, the user pastes the bot token and the signing secret.
  - Messages are sent with `chat.postMessage`. Button clicks arrive at `/slack/actions`, which verifies the signature (v0, with a 5-minute timestamp window).
- **Email:** SMTP. The guided default is a Gmail app password (`smtp.gmail.com:465`). Any other SMTP host also works.
- **AI:** any OpenAI-compatible `/chat/completions` endpoint. Presets for Groq, OpenAI, OpenRouter and Ollama fill in the base URL and a default model.
- **Google Drive:** the same service account as GA4, added as Content manager on a Shared Drive. The app creates each client's folder tree from the folder list in its onboarding template (stored in the app), so no Drive template is needed.
- **ClickUp:** a personal API token. The app creates the client's list in the chosen Space or Folder, then the tasks from the in-app task list with due dates offset from the start date. No ClickUp template is needed.

## 7. Control panel (screens)

| Screen | Purpose |
|---|---|
| Setup | Wizard, resumable; progress per tool |
| Connections | Every connection, green or red, last test, last sync; Test and Fix buttons |
| Clients | Discovered and manual clients; budget, owner, which entities are watched |
| Watcher · Rules | Agency defaults and per-client overrides, written as plain sentences with number fields |
| Watcher · Digest | Today's digest and history; acknowledge and snooze; "Run check now" |
| Reporting | Report settings per client; drafts with Approve / Edit / Skip; sent history |
| Onboarding | Intake form; templates per service; onboardings with step status and Retry |
| Settings | Agency name, timezone, currency, team members, contact line on/off, light/dark |

Every screen footer: "Built by TheDarkHorse" and "Contact TheDarkHorse" (`mohammed@thedarkhorse.dev`; `CONTACT_URL` when set).

## 8. Tool 1 — Morning watcher

The behaviour built in Phases 0–5 stays exactly as it is. The full definitions (rule params, headlines, dedupe, digest wording) are in `docs/specs/watcher-v0-spec.md`, refined by the decisions recorded in `docs/OPEN_QUESTIONS.md` (Phases 0–5) and enforced by the tests. Summary:

- **Check date `C`:** data is evaluated through `C-1`. Windows are the `W` days ending `C-1`.
- **Five rules:**
  - `daily_spend_over` (high)
  - `cpa_over` (high; `min_spend_cents` guard, and the "No conversions" wording when there are none)
  - `no_delivery` (medium; active ad sets only, every day in the window must have a row)
  - `ctr_under` (medium; `min_impressions` guard)
  - `budget_pace` (medium; client level, skipped on the 1st of the month)
- **Effective rules:** a client rule replaces the agency default of the same type entirely. Invalid params skip the rule, store an `error` event, and the digest says `N rule(s) skipped: …`.
- **Repeat alerts:** dedupe on `(client, rule_type, adset)`. An open alert is shown again only when it worsens by 20% against the value last shown. It resolves after 2 clean check dates. Ack hides an alert while it keeps firing. Snooze lasts 1, 3 or 7 days.
- **Digest:**
  - **Wording:** `Morning check · N accounts · A alerts across K accounts`, then grouped by client, worst first, then `M accounts clear.`
  - **Failures:** `Could not check: <clients>.` comes first. If everything failed, the digest reads only `Morning check did not run. Could not reach any account.` "All clear" never appears when anything failed or a rule was skipped.
  - **Formats:** Slack Block Kit (with buttons `ack:<id>`, `snooze1:<id>`, `snooze3:<id>`, `snooze7:<id>`, now handled), an in-app page, and plain text.

New in build 1:
- **Buttons:** the Slack buttons and the in-app buttons update alerts. `acknowledged_by` records who acknowledged.
- **"Run check now"** runs for the agency-local today and is stored as a normal run. A second scheduled run for the same date is rejected.
- **No ad sets:** a client with no watched ad sets is listed as "Nothing to check" in the app and is not counted as clear.
- **One digest per agency** for now. Per-buyer digests are noted in `OPEN_QUESTIONS`.

## 9. Tool 2 — Client reporting

As in `docs/specs/01-automated-client-reporting.md`, with these changes:
- **AI provider:** any OpenAI-compatible provider the user connects, not Groq only. Without one, the draft is numbers only and is labelled that way.
- **Approval:** in Slack (Approve / Edit modal / Skip) when Slack is connected, and always in the app.
- **No response:** one reminder after 24 hours. After 48 hours the report is marked `skipped` and the owner is notified.
- **Sending:** email over SMTP, as HTML. PDF is a print-ready page (`/reports/:id/print`); a true PDF attachment is out of scope for build 1.
- **Facts builder and number validator** are pure functions with the rules from spec 01:
  - Percent change is null on a zero baseline.
  - Ratios come from totals.
  - Top movers need a minimum volume.
  - Every number in the text must match a fact, within normal rounding.
- **Unverified numbers:** regenerate once. If a figure still doesn't match, the draft is marked "Needs review: unverified figure" with the figure highlighted, and it can never be sent until a person edits or approves the text explicitly.
- **Idempotency:** the run key is `(reporting, client_id, period_key)`.

## 10. Tool 3 — Onboarding autopilot

As in `docs/specs/03-client-onboarding-autopilot.md`, with these changes:
- **Trigger:** the intake form inside the app. A Tally webhook at `/hooks/intake` (shared secret in the URL) is optional.
- **Board:** ClickUp only. Trello is out of build 1.
- **Drive:** needs a Shared Drive. The wizard says so plainly and tests for it.
- **Duplicate prompt:** "Continue anyway / Cancel" is asked in the app, and in Slack when Slack is connected.
- **Steps:** `drive`, `board`, `slack`, `email` and `summary`. Each is skipped if its connection is not set up, and the summary says which ones were skipped and why.
- **Resume, not restart:**
  - A `done` step is skipped and its `external_id` reused.
  - A `failed` or `pending` step runs again, with 3 attempts and backoff.
  - A Retry button resumes the run.
- **Welcome email:** sent from the account manager's name over the agency's SMTP connection.

## 11. Contact

- The app menu shows "Contact TheDarkHorse" with `mohammed@thedarkhorse.dev`, and a booking link when `CONTACT_URL` is set in the code.
- Each Slack digest and each in-app digest ends with one line: `Built by TheDarkHorse · mohammed@thedarkhorse.dev`. The owner can switch it off in Settings.
- No tracking, no usage pings, no data leaves the instance except to the services the user connected.

## 12. Non-goals (build 1)

- Hosted multi-tenant version with OAuth "Connect" buttons (that's build 2).
- Writing to ad accounts: no pausing, no budget changes.
- Intraday checks, creative-level analysis, AI recommendations in the watcher.
- Contract generation, invoicing, offboarding, Trello, TikTok/LinkedIn ads, report builders.

## 13. Deviations from the reference specs

| Reference | Build 1 |
|---|---|
| n8n orchestration | Built-in scheduler and HTTP endpoints in the app |
| Supabase | Postgres on Railway (any Postgres works) |
| Groq only | Any OpenAI-compatible provider, or none |
| Google Ads API | Google Ads Script pushing to the app (no developer token) |
| Slack interactivity through n8n | `/slack/actions` in the app, signature-checked |
| Trello alternative | ClickUp only |
| PDF reports | Print-ready HTML page |
| Demo events in `00-foundation.md` | Sample data follows `docs/DEMO_DATA.md` (the watcher's tested dataset) |
| One digest per buyer | One digest per agency (per-buyer later) |
| Drive and ClickUp templates in those tools | Folder tree and task list stored in the app's onboarding templates |
