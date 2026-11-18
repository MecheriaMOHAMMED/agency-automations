# 02 · Morning Ad-Account Watcher

Depends on: `00-foundation.md`

## Problem

A media buyer opens every ad account each morning to check the same things: is anything overspending, has a CPA drifted, is an ad set dead. Most accounts are fine. The check still takes the same time, and it grows with every client the agency adds.

## What it does

Every morning it checks every ad account against the agency's own rules and posts one Slack digest listing only the ad sets that need attention. The buyer starts the day with the exceptions, not with the accounts.

It flags. It does not change budgets, pause ads, or touch the accounts in any way.

## Who uses it

- **Media buyer:** reads the digest, acts on the flagged items.
- **Agency owner:** sets default rules and sees what was flagged across clients.

## Scope

In:
- Meta Ads and Google Ads, at ad set / ad group level
- Five rule types (below)
- Agency default rules with per-client overrides
- One daily Slack digest per buyer
- Acknowledge and snooze from Slack

Out (for now):
- Automatic actions on ad accounts
- Intraday or real-time checks
- Creative-level analysis
- AI-generated recommendations

## Flow

1. **Trigger.** Daily schedule, early morning in the agency's timezone.
2. **Sync.** Pull yesterday and the last 7 days per ad set.
3. **Evaluate.** Run each active rule against each entity. Plain code, no AI.
4. **Dedupe.** Drop alerts that are snoozed or unchanged since yesterday.
5. **Digest.** Post one message per buyer, grouped by client, worst first.
6. **Log.** Store every alert, including the suppressed ones.

## Data model

```sql
watch_rules (id, agency_id, client_id null, rule_type, params jsonb,
             severity, active)
alerts      (id, client_id, rule_id, entity_id, entity_name, date,
             observed jsonb, status, acknowledged_by, snoozed_until)
```

- `client_id null` means an agency-wide default. A client-level rule of the same type overrides it.
- `severity`: `high` | `medium`
- `status`: `open` | `acknowledged` | `snoozed` | `resolved`

## Rule types

| Type | Fires when | Params |
|---|---|---|
| `daily_spend_over` | Yesterday's spend exceeds the cap | `cap`, `tolerance_pct` |
| `cpa_over` | CPA over the window exceeds the limit, after minimum spend | `limit`, `window_days`, `min_spend` |
| `no_delivery` | Entity is active and has zero spend for N days | `days` |
| `ctr_under` | CTR over the window is below the floor, after minimum impressions | `floor`, `window_days`, `min_impressions` |
| `budget_pace` | Month-to-date spend projects past the monthly budget | `monthly_budget`, `tolerance_pct` |

Evaluation rules:
- Minimum-volume guards are mandatory on `cpa_over` and `ctr_under`. Without them, a new ad set with $8 spent triggers noise.
- An ad set with spend and zero conversions past `min_spend` counts as CPA over the limit, and the alert says "no conversions", not a number.
- `budget_pace` projects from the average daily spend of the last 7 days.

## Dedupe and noise control

The tool is only useful if buyers trust it, so repeat noise is treated as a bug.

- The same rule on the same entity does not alert again while its alert is `open` or `snoozed`, unless the observed value got at least 20% worse.
- An alert resolves itself when the rule stops firing for 2 days in a row.
- Snooze options: 1 day, 3 days, 7 days.

## Slack digest

```
Morning check · 14 accounts · 3 need attention

HIGH
• Bright Dental · "Implants – Broad" · CPA $112 over 5 days (limit $70, spend $560)
  [ Open in Ads Manager ]  [ Acknowledge ]  [ Snooze ]

• Nova SaaS · "Trial – Retargeting" · Spent $420 yesterday (cap $300)
  [ Open in Ads Manager ]  [ Acknowledge ]  [ Snooze ]

MEDIUM
• Peak Gyms · "Jan Offer – LAL" · Active, no spend for 3 days
  [ Open in Ads Manager ]  [ Acknowledge ]  [ Snooze ]

11 accounts clear.
```

When nothing fires: one line, "Morning check · 14 accounts · all clear."

Each alert states the rule and the numbers behind it, so the buyer never has to open the account just to understand why it was flagged.

## Errors

| Case | Behavior |
|---|---|
| An account fails to sync | Digest still posts, with "Could not check: [client]" at the top |
| All syncs fail | One message saying the check did not run. Never a false "all clear" |
| Rule has invalid params | Rule is skipped and reported to the owner |

The second row matters most. A silent failure that looks like "all clear" is worse than no tool.

## Test plan

1. **Seeded events:** events 1, 2, 3 and 6 from the demo dataset each produce exactly one alert, on the right entity.
2. **False positives:** the other demo entities produce no alerts.
3. **Volume guards:** a low-spend ad set with a terrible CPA does not fire.
4. **Dedupe:** run three days in a row on the same data. The alert appears once.
5. **Worsening:** increase the observed value by 25% and confirm it alerts again.
6. **Self-resolve:** remove the condition for 2 days and confirm the status becomes `resolved`.
7. **Failure honesty:** break one connector, then all of them, and check the digest wording.
8. **Overrides:** a client-level rule replaces the agency default.

## Demo (2 minutes, screen only)

1. Show the rules table: five rules, plain numbers.
2. Run the morning check for the demo agency.
3. Show the digest: 5 clients checked, the seeded problems listed, the rest clear.
4. Click through one alert to show the numbers behind it.
5. Snooze one, acknowledge one.
6. Close on the contrast: every account checked in under a minute, a person reads one message.

## Done when

- All eight tests pass.
- A full check of the demo agency runs in under 60 seconds.
- A sync failure can never produce an "all clear".

## Pilot success measure

Minutes per morning spent on account checks before and after, plus two counts over 4 weeks: problems the watcher caught, and alerts the buyer marked as not useful. The second number is what to tune.
