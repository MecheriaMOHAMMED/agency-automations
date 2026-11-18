# 01 · Automated Client Reporting

Depends on: `00-foundation.md`

## Problem

Account managers spend hours every week pulling numbers from ad platforms and analytics, then writing the same kind of summary for each client. The work is repetitive, and it gets done late or rushed.

## What it does

Every week, for every client, it pulls the numbers, works out what changed, writes a client-ready summary, and puts a draft in front of the account manager. The manager approves or edits it. The client gets the report. Nobody types numbers into anything.

## Who uses it

- **Account manager:** reviews and approves the draft in Slack.
- **Agency owner:** sees which reports went out and how long approvals took.
- **Client:** receives the report by email.

## Scope

In:
- Weekly and monthly reports
- Sources: GA4, Meta Ads, Google Ads
- Period-over-period comparison
- Written summary plus a metrics table
- Approval step in Slack
- Email delivery, HTML and PDF

Out (for now):
- Dashboards
- Custom report builders
- Sending without human approval
- Other sources (TikTok, LinkedIn Ads, SEO tools)

## Flow

1. **Trigger.** Schedule from `report_configs` (for example Monday 07:00 in the client's timezone).
2. **Sync.** Call each connector for the current and previous period.
3. **Compute.** Code builds a facts object. No AI is involved in arithmetic.
4. **Write.** The AI turns the facts into a summary.
5. **Validate.** Every number in the summary must exist in the facts object.
6. **Draft.** Post to the account manager in Slack with Approve / Edit / Skip.
7. **Send.** On approval, email the client and store the final version.
8. **Log.** Record timings and status in `runs`.

## Data model

```sql
report_configs (id, client_id, cadence, send_day, send_time, timezone,
                recipients text[], tone, kpis text[], active)
reports        (id, client_id, period_start, period_end, facts jsonb,
                draft_text, final_text, status, approved_by, approved_at, sent_at)
```

- `cadence`: `weekly` | `monthly`
- `kpis`: which metrics this client cares about, in order (for example `["conversions","cpa","spend"]`)
- `status`: `drafted` | `approved` | `edited` | `skipped` | `sent` | `failed`

## Facts object

Built in code from `metrics_daily`. This is the only thing the AI sees.

```json
{
  "client": "Harbor Dental Group",
  "period": { "start": "2026-11-09", "end": "2026-11-15" },
  "previous": { "start": "2026-11-02", "end": "2026-11-08" },
  "totals": {
    "spend":       { "current": 4210.50, "previous": 3980.00, "change_pct": 5.8 },
    "conversions": { "current": 96,      "previous": 71,      "change_pct": 35.2 },
    "cpa":         { "current": 43.86,   "previous": 56.06,   "change_pct": -21.8 }
  },
  "by_source": [ … ],
  "top_movers": [
    { "entity": "Implants – Lookalike 1%", "metric": "conversions", "change_pct": 62.0 }
  ],
  "flags": ["cpa_improved", "spend_within_budget"]
}
```

Rules for the compute step:
- Percent change is `null` when the previous value is 0. The summary then says "new this period", never a percentage.
- Ratios (CPA, CTR, ROAS) are recomputed from totals, never averaged.
- Top movers need a minimum volume, so a jump from 1 to 3 conversions is not a headline.

## AI step

- Input: the facts object, the client's tone setting, and the KPI order.
- Output: three short sections. What changed. Why it likely changed. What happens next week.
- Constraints given to the model:
  - Use only numbers present in the facts.
  - No invented causes. If the data doesn't show a reason, say what will be checked.
  - Plain language, no marketing filler, under 180 words.

## Validation step

After generation, code extracts every number from the text and checks each one against the facts object (allowing normal rounding). If any number has no match:

1. Regenerate once.
2. If it fails again, post the draft to Slack marked "Needs review: unverified figure", with the figure highlighted.

A report with an unverified number is never sent automatically.

## Slack draft

```
Weekly report ready · Harbor Dental Group · Nov 9–15
[summary text]
Spend $4,210 (+5.8%) · Conversions 96 (+35.2%) · CPA $43.86 (−21.8%)

[ Approve & send ]  [ Edit ]  [ Skip this week ]
```

- **Edit** opens a modal with the text. Saving stores `final_text` and sends.
- No response after 24 hours: one reminder. After 48 hours: mark as `skipped` and notify the owner.

## Errors

| Case | Behavior |
|---|---|
| A connector fails | No draft. Slack message to the manager naming the source that failed |
| A source returns no data | Report is drafted without it, with a visible note |
| AI call fails | Retry twice, then send a numbers-only draft |
| Email bounce | Mark `failed`, notify the manager |

## Test plan

1. **Arithmetic:** for each demo client, compare the facts object to hand-calculated values from the seed data.
2. **Seeded events:** events 1, 4 and 5 from the demo dataset must appear in the right client's summary.
3. **Zero baseline:** a client with no data in the previous period produces no percentages.
4. **Validation:** inject a wrong number into a generated summary and confirm the check catches it.
5. **Idempotency:** trigger the same period twice. One report, one Slack message.
6. **Approval paths:** Approve, Edit, Skip and timeout each end in the right status.
7. **Live source:** run one full report on thedarkhorse.dev GA4 data.

## Demo (2 minutes, screen only)

1. Show the schedule firing for the demo agency: 5 clients.
2. Show five drafts arriving in Slack within a minute.
3. Open one, point at the summary and the numbers.
4. Click Edit, change one sentence, send.
5. Show the email as the client sees it.
6. End on the run log: 5 reports, total human time under 5 minutes.

## Done when

- All seven tests pass on the demo dataset.
- A full run for 5 clients finishes in under 3 minutes.
- No report can be sent with an unverified number.

## Pilot success measure

Hours per week the agency spent on reporting before, against minutes spent approving after, measured over 4 weeks. Also track the share of drafts approved without edits.
