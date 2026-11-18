# DEMO_DATA — Fictional agency, fixtures and expected results

Fictional agency **Harbor & Pine Media** (timezone `Africa/Algiers`; irrelevant to the maths). Five fictional clients, 15 ad sets, 90 days of data from **2026-08-18 to 2026-11-15** inclusive. The primary demo check date is **2026-11-16**.

Never present any of this as real. Every rendered output says "Sample data".

## 1. Generator rules

- PRNG: mulberry32 with seed `20261116`. One stream, consumed in a fixed order: clients in the table order, ad sets in the table order, dates ascending. Same seed gives byte-identical output.
- For each ad set and day, unless overridden by an event or a special case:
  - `spend = baseline_spend × (1 + u1)`, `u1` uniform in `[-0.08, 0.08]`, rounded to whole cents.
  - `conversions = round(baseline_conv × (1 + u2))`, `u2` uniform in `[-0.08, 0.08]`. For `baseline_conv ≤ 6` this always equals `baseline_conv`; keep it that way.
  - `impressions = round(spend / CPM × 1000)` with CPM $12 for meta, $15 for google_ads.
  - `clicks = round(impressions × ctr)`, with `ctr = base_ctr × (1 + u3)`, `u3` in `[-0.08, 0.08]`.
- Draw `u1, u2, u3` for every day even when an override replaces the values, so overrides never shift the stream.
- Event days use the exact values stated and no noise.
- Weekends are not special.

## 2. Clients and ad sets

`cap` = daily spend cap, `limit` = CPA limit, both per ad set. `ctr` = baseline click-through rate.

### Northwind Outdoor — e-commerce — monthly budget $9,000
| id | ad set | platform | base spend | base conv | cap | limit | ctr |
|---|---|---|---|---|---|---|---|
| nw-1 | Prospecting – Broad | meta | $140 | 5 | $200 | $45 | 1.2% |
| nw-2 | Retargeting – 14d | meta | $60 | 4 | $90 | $30 | 1.6% |
| nw-3 | Shopping – All | google_ads | $100 | 4 | $150 | $40 | 2.4% |

### Bright Dental Group — dental — monthly budget $7,000
| id | ad set | platform | base spend | base conv | cap | limit | ctr |
|---|---|---|---|---|---|---|---|
| bd-1 | Implants – Broad | meta | $112 | 2 | $160 | $70 | 1.1% |
| bd-2 | Whitening – Local | google_ads | $60 | 3 | $90 | $35 | 2.6% |
| bd-3 | Hygiene Check-up | meta | $45 | 2 | $70 | $40 | 1.1% |

### Nova Analytics — SaaS — monthly budget $14,000
| id | ad set | platform | base spend | base conv | cap | limit | ctr |
|---|---|---|---|---|---|---|---|
| nv-1 | Trial – Prospecting | google_ads | $180 | 3 | $260 | $95 | 2.2% |
| nv-2 | Trial – Retargeting | meta | $210 | 6 | $300 | $60 | 1.4% |
| nv-3 | Brand Search | google_ads | $40 | 4 | $60 | $20 | 3.0% |

### Peak Gyms — gym chain — monthly budget $6,000
| id | ad set | platform | base spend | base conv | cap | limit | ctr |
|---|---|---|---|---|---|---|---|
| pg-1 | Jan Offer – LAL | meta | $90 | 4 | $130 | $40 | 1.3% |
| pg-2 | Free Trial – Local | meta | $70 | 5 | $100 | $25 | 1.5% |
| pg-3 | Brand Search | google_ads | $30 | 3 | $45 | $20 | 2.8% |

### Ledger & Co — B2B consultancy — monthly budget $5,000
| id | ad set | platform | base spend | base conv | cap | limit | ctr |
|---|---|---|---|---|---|---|---|
| lc-1 | Lead Magnet – LAL | meta | $120 | 3 | $170 | $65 | 1.0% |
| lc-2 | Podcast Sponsorship Test | meta | see trap T1 | 0 | $30 | $65 | 0.3% |
| lc-3 | Old Q2 Promo | meta | see trap T2 | 0 | $60 | $65 | 1.0% |

## 3. Agency default rules (all clients)

| rule | severity | params |
|---|---|---|
| `daily_spend_over` | high | `tolerance_pct` 5; `entity_caps_cents` from the `cap` column above; `cap_cents` 10000 as fallback |
| `cpa_over` | high | `window_days` 5; `min_spend_cents` 20000; `entity_limits_cents` from the `limit` column; `limit_cents` 5000 as fallback |
| `no_delivery` | medium | `days` 3 |
| `ctr_under` | medium | `floor_pct` 0.6; `window_days` 7; `min_impressions` 2000 |
| `budget_pace` | medium | `tolerance_pct` 10 |

One client override to seed, to test the override path: **Nova Analytics** has its own `no_delivery` rule with `days` 2. (No Nova ad set has a delivery gap, so this changes no expected result; the test asserts the override is selected.)

## 4. Planted events

Dates are inclusive. "Yesterday" is 2026-11-15.

**E1 — Bright Dental, bd-1 "Implants – Broad": CPA drift.**
2026-11-11 to 2026-11-15: `spend = $112.00`, `conversions = 1` each day. Before 11-11 the ad set follows the baseline (about 2 conversions per day). Window of 5 days on 11-16: spend $560, conversions 5, CPA $112.
Expected: `cpa_over`, high. Headline `CPA $112 over 5 days (limit $70, spend $560)`.

**E2 — Peak Gyms, pg-1 "Jan Offer – LAL": delivery stopped.**
2026-11-13 to 2026-11-15: `spend 0, impressions 0, clicks 0, conversions 0`; status stays `active`. 2026-11-12 is a normal baseline day.
Expected: `no_delivery`, medium. Headline `Active, no spend for 3 days`.

**E3 — Nova Analytics, nv-2 "Trial – Retargeting": spend over cap.**
2026-11-14 and 2026-11-15: `spend = $420.00`, `conversions = 12`. CPA stays $35.
Expected: `daily_spend_over`, high. Headline `Spent $420 yesterday (cap $300)`. CPA must not fire (window CPA is $35).

**E4 — Northwind Outdoor, all three ad sets: budget pace.**
2026-11-09 to 2026-11-15: spend is exactly `baseline × 1.4` (nw-1 $196.00, nw-2 $84.00, nw-3 $140.00), conversions exactly 7, 6, 6. These stay under their caps (nw-1: $196 against $200 × 1.05 = $210).
Expected: one `budget_pace` alert for the client, medium. On 2026-11-16: `MTD` about $5,340 (11-01 to 11-08 follow the baseline with noise, so assert a range), `avg7 = $420`, `remaining = 15`, `projected` about $11,640 and must fall between $11,000 and $12,300, `over_pct` between 22 and 36. Headline starts `On pace for $11,`.

**E5 — Bright Dental, bd-3 "Hygiene Check-up": CTR collapse.**
2026-11-09 to 2026-11-15: `ctr = 0.35%` exactly (clicks = round(impressions × 0.0035)); spend and conversions follow the baseline. 7-day impressions are far above 2,000.
Expected: `ctr_under`, medium. Headline starts `CTR 0.35% over 7 days (floor 0.60%)`. CPA must not fire.

**Expected digest on 2026-11-16, fresh store: exactly 5 alerts**, in 4 of 5 accounts:
1. Bright Dental — `cpa_over` bd-1 (high)
2. Bright Dental — `ctr_under` bd-3 (medium)
3. Nova Analytics — `daily_spend_over` nv-2 (high)
4. Northwind Outdoor — `budget_pace` (medium)
5. Peak Gyms — `no_delivery` pg-1 (medium)

Ledger & Co is clear. Footer: `1 account clear.` Header: `Morning check · 5 accounts · 5 alerts across 4 accounts`.

## 5. Traps (must NOT fire)

**T1 — lc-2 "Podcast Sponsorship Test", volume guards.**
Started 2026-11-09. No rows before that date. 2026-11-09 to 2026-11-15: `spend $6.00`, `impressions 114`, `clicks` round(114 × 0.003) = 0 on most days (use the formula), `conversions 0`. 5-day spend $30 is under `min_spend` $200, so no `cpa_over`. 7-day impressions 798 are under 2,000, so no `ctr_under`. Not 3 days of zero spend, so no `no_delivery`.
**T2 — lc-3 "Old Q2 Promo", paused ad set.**
Status `paused`. Normal baseline of $40/day with 1 conversion until 2026-10-15, then zero spend and impressions every day to 2026-11-15. A paused ad set must never produce `no_delivery`.
**T3 — noise.** On every day from 2026-09-01 to 2026-11-10 (before any event), a check evaluated on that date produces no alert from any rule for any client. A test loops over these dates.
**T4 — Ledger & Co is clean on 2026-11-16.** Budget pace: baseline about $126/day gives a projection well under $5,000 × 1.1.
**T5 — near-miss.** nw-1 on 2026-11-15 spends $196 against a $200 cap with 5% tolerance (threshold $210): no `daily_spend_over`.

## 6. Dedupe scenario for tests

Run checks on consecutive dates with a persistent store (no `--fresh`):

- On the first date where E3's alert fires (the day after the first $420 day), the alert is new.
- On the next date (second $420 day): the same alert exists, spend is unchanged, so it is suppressed (not in the digest, counted in the footer).
- Take a copy of the store, raise `nv-2`'s yesterday spend by 25% on that copy, run again: the alert reappears in the digest (worsened by at least 20%).
- With the data back to normal for 2 consecutive check dates, the alert becomes `resolved`.
- `ack` on an open alert hides it while it keeps firing; `snooze --days 3` hides it for 3 days, then it reappears.

## 7. Failure scenarios for tests

- F1: connector throws for Peak Gyms: digest starts `Could not check: Peak Gyms.`, lists the other alerts, and does not contain `all clear`.
- F2: connector throws for every client: digest is exactly the `did not run` wording, no alerts, no clear counts.
- F3: a client with no rows for 2026-11-15 and no error: reported as `No data for 2026-11-15`, counted as failed.
- F4: a rule with a missing guard param: skipped, an `error` event is stored, and the digest owner line says `1 rule skipped: <rule>`.
