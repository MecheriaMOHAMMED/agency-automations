# SPEC — Morning Ad-Account Watcher

## 1. Problem

A media buyer opens every ad account each morning to check the same things: has anything overspent, has a CPA drifted, is an ad set dead. Most accounts are fine. The check still costs the same time, and it grows with every client added.

## 2. What it does

Each morning it checks every ad set of every client against the agency's rules and produces one digest of only the exceptions. The buyer starts the day with the exceptions, not with the accounts. It flags. It does not pause ads, change budgets or touch an account in any way.

## 3. Users

- **Media buyer:** reads the digest and acts on flagged items.
- **Agency owner:** sets default rules and per-client overrides.

## 4. Scope

In (this build):
- Fictional demo agency with deterministic data
- Five rule types, agency defaults and per-client overrides
- Dedupe, self-resolve, acknowledge, snooze
- Digest as plain text, Slack Block Kit JSON, and a static HTML preview
- CLI to run everything locally

Out (later, not in this build):
- Real Meta Ads / Google Ads connectors
- Posting to Slack and Slack interactivity (the JSON is produced, a webhook sender is optional in Phase 5)
- n8n workflows
- Automatic actions on ad accounts, intraday checks, creative-level analysis, AI text

## 5. Terms

- **Check date `C`**: the date the check runs. Data is evaluated through `C-1` (yesterday), inclusive.
- **Window `W`**: the `W` days ending `C-1`.
- **Entity**: an ad set (Meta) or ad group (Google), stored as `adset`.
- **Client**: one ad account owner. Each client has a monthly budget.

## 6. Data model

SQLite. Money in integer cents.

```sql
agencies   (id TEXT PK, name TEXT, timezone TEXT)
clients    (id TEXT PK, agency_id TEXT, name TEXT, slug TEXT,
            monthly_budget_cents INTEGER, owner TEXT)
adsets     (id TEXT PK, client_id TEXT, name TEXT, platform TEXT,   -- 'meta' | 'google_ads'
            status TEXT)                                              -- 'active' | 'paused'
metrics_daily (adset_id TEXT, date TEXT, spend_cents INTEGER, impressions INTEGER,
               clicks INTEGER, conversions INTEGER,
               PRIMARY KEY (adset_id, date))
watch_rules (id TEXT PK, agency_id TEXT, client_id TEXT NULL, rule_type TEXT,
             params TEXT,        -- JSON
             severity TEXT,      -- 'high' | 'medium'
             active INTEGER)
alerts     (id TEXT PK, client_id TEXT, adset_id TEXT NULL, rule_id TEXT,
            first_seen TEXT, last_seen TEXT, status TEXT,   -- open|acknowledged|snoozed|resolved
            observed TEXT,       -- JSON, latest observed values
            snoozed_until TEXT NULL, clean_days INTEGER DEFAULT 0)
runs       (id TEXT PK, check_date TEXT, started_at TEXT, finished_at TEXT, status TEXT,
            clients_checked INTEGER, clients_failed INTEGER)
run_events (id INTEGER PK AUTOINCREMENT, run_id TEXT, level TEXT, message TEXT, detail TEXT)
```

`client_id NULL` on a rule means agency default. A client rule of the same `rule_type` overrides the default for that client, entirely (no merging of params).

### Store interfaces

```ts
interface MetricsStore {
  listClients(): Client[];
  listAdsets(clientId: string): Adset[];
  getMetrics(adsetId: string, from: string, to: string): DailyMetric[]; // inclusive
}
interface AlertStore { /* open alerts, upsert, resolve, ack, snooze, list by run */ }
```

The runner depends only on these interfaces. A connector that fails throws `ConnectorError(clientId, message)`; the runner catches it per client.

## 7. Rules

All rules are pure: `(input) => Alert[]`. Alert shape:

```ts
type RuleHit = {
  ruleType: RuleType; severity: 'high' | 'medium';
  clientId: string; adsetId: string | null;
  headline: string;          // one line, plain wording
  observed: Record<string, number | string>;
  worseningKey: string;      // which observed key is compared for re-alerting
};
```

### 7.1 `daily_spend_over` (severity high)
Params: `cap_cents`, `tolerance_pct`, optional `entity_caps_cents: {adsetId: cents}`.
Fires when spend on `C-1` is greater than `cap × (1 + tolerance_pct/100)` for an **active** ad set. Cap = entity cap if present, else `cap_cents`.
Observed: `spend_cents`, `cap_cents`. Worsening key: `spend_cents`.
Headline: `Spent $420 yesterday (cap $300)`.

### 7.2 `cpa_over` (severity high)
Params: `limit_cents`, `window_days`, `min_spend_cents`, optional `entity_limits_cents`.
Over the window: `spend` and `conversions` are sums. Evaluate only if `spend >= min_spend_cents`. Fires if `conversions == 0`, or `spend/conversions > limit`. Active ad sets only.
Observed: `spend_cents`, `conversions`, `cpa_cents` (null when zero conversions), `limit_cents`. Worsening key: `cpa_cents`, or `spend_cents` when there are no conversions.
Headline: `CPA $112 over 5 days (limit $70, spend $560)` or `No conversions in 5 days (spend $240, limit $70)`.

### 7.3 `no_delivery` (severity medium)
Params: `days`.
Fires when the ad set is **active** and has a metrics row for each of the last `days` days, all with `spend == 0` and `impressions == 0`. If any of those days has no row (ad set too new), do not evaluate. Paused ad sets never fire.
Observed: `days`. Worsening: not applicable (never re-alerts for worsening).
Headline: `Active, no spend for 3 days`.

### 7.4 `ctr_under` (severity medium)
Params: `floor_pct`, `window_days`, `min_impressions`.
Over the window, evaluate only if `impressions >= min_impressions`. Fires if `clicks/impressions*100 < floor_pct`. Active ad sets only.
Observed: `ctr_pct` (2 decimals), `floor_pct`, `impressions`. Worsening key: `ctr_pct`, where lower is worse.
Headline: `CTR 0.35% over 7 days (floor 0.60%)`.

### 7.5 `budget_pace` (severity medium, client level, `adsetId = null`)
Params: `tolerance_pct`.
Let `MTD` = sum of the client's spend from the first of the month of `C` through `C-1`. Let `avg7` = the client's total spend over the 7 days ending `C-1`, divided by 7. Let `remaining` = days from `C` to the month's last day, inclusive. `projected = MTD + avg7 × remaining`. Fires when `projected > monthly_budget × (1 + tolerance_pct/100)`. If `C` is the first day of its month, skip this rule.
Observed: `mtd_cents`, `projected_cents`, `budget_cents`, `over_pct`. Worsening key: `projected_cents`.
Headline: `On pace for $11,640 against a $9,000 budget (+29%)`.

### 7.6 Mandatory guards
Volume guards (`min_spend_cents`, `min_impressions`) are required params. A rule with missing or invalid params is skipped and reported in `run_events` at level `error`; the digest tells the owner.

## 8. Run algorithm

```
run(C):
  for each client:
     try: load adsets + metrics through C-1
          evaluate all active rules (client override replaces default of same type)
          collect hits
     catch ConnectorError: record failure, continue
  reconcile hits with stored alerts (section 9)
  record run
  render digest
```

A client with no data rows at all for `C-1` and no connector error is reported as `No data for <date>` and counted as failed, not as clear.

## 9. Dedupe, resolve, acknowledge, snooze

Key: `(rule_type, adset_id)` within a client (`adset_id` null for budget pace).

For each hit:
- No stored alert with this key in status open, acknowledged or snoozed: create an open alert. It is **new**; it appears in the digest.
- Stored alert in status open, acknowledged or snoozed: update `last_seen`, `observed`, reset `clean_days` to 0. It appears in the digest again **only if** it is open and has worsened, meaning the worsening key moved at least 20% in the bad direction compared with the value stored when it was last shown. A snoozed alert whose `snoozed_until` is in the past becomes open and is shown. Acknowledged and snoozed alerts never appear while their state holds, except through the worsening rule for open ones.

For each stored open/acknowledged/snoozed alert with no hit today: `clean_days += 1`; at 2, status becomes `resolved` and it never appears.

A resolved alert that fires again creates a new alert.

Digest content on a run = new alerts + re-shown (worsened or snooze-expired) alerts. Suppressed alerts are counted in the footer line only.

## 10. Digest

Header: `Morning check · <N> accounts · <A> alerts across <K> accounts`.
Group by client in order of highest severity, then by alert count. Within a client: high before medium. Each item shows: category label, ad set name (or `Monthly budget` for pace), the headline, and the client name. Footer: `<M> accounts clear.` and, if any, `<S> repeat alerts not shown.`

If nothing fires and nothing failed: one line, `Morning check · <N> accounts · all clear.`

Failure wording (mandatory):
- Some failed: first line `Could not check: <client names>.`, then the normal digest for the rest. The `all clear` line is never shown when anything failed.
- All failed: `Morning check did not run. Could not reach any account.` No other claims.

Every digest ends with `Sample data` when the run uses the demo agency.

Formats: `text` (monospace-friendly), `slack` (Block Kit JSON with section blocks and a divider between clients; buttons are included as `action_id`s `ack:<id>`, `snooze1:<id>`, `snooze3:<id>`, `snooze7:<id>`, but nothing handles them in this build), `html` (single self-contained file, brand in `CLAUDE.md`).

## 11. CLI behaviour

- `check --date D` runs `run(D)`, stores results, prints the text digest. `--fresh` clears alerts, runs and run events first. Without a date, the command fails with a usage message (no hidden now).
- `digest --date D` re-renders the last run for that date without evaluating.
- `ack`, `snooze` update an alert by id. Alert ids are short stable strings, printed in the text digest as `[a3f9]`.

## 12. Non-goals worth repeating

No AI text. No writes to ad accounts. No auto-pausing. No real credentials in this build.
