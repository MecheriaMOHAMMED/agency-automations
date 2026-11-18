# 03 · Client Onboarding Autopilot

Depends on: `00-foundation.md` (Slack app, `runs` logging). Does not use the metrics connectors.

## Problem

When an agency signs a client, someone creates the folders, the project board, the Slack channel, the welcome email and the access requests by hand. It takes one to three hours, steps get missed, and the client's first week feels slow.

## What it does

One trigger (a submitted intake form or a signed contract) sets up everything for a new client in a few minutes, the same way every time, and tells the team it is done.

## Who uses it

- **Account manager or ops lead:** fills the intake form, or it fires from the contract tool.
- **Team:** finds the channel, board and folders ready.
- **Client:** gets a welcome email with a clear checklist and a kickoff link.

## Scope

In:
- Trigger from a Tally form or a generic webhook
- Google Drive folder structure from a template
- Project board from a template (ClickUp first; Trello as the alternative)
- Slack channel with the team invited
- Welcome email with access checklist and kickoff booking link
- Team summary in Slack
- Resume after a failed step

Out (for now):
- Contract generation and e-signature
- Invoicing and payment setup
- Requesting ad account access through platform APIs
- Offboarding

## Intake fields

| Field | Required | Used for |
|---|---|---|
| Client name | Yes | Folder, board, channel names |
| Primary contact name and email | Yes | Welcome email |
| Services (multi-select) | Yes | Which task template and checklist |
| Account manager | Yes | Board owner, channel invite |
| Team members | No | Channel invites |
| Start date | Yes | Task due dates |
| Notes | No | Pinned in the channel |

## Flow

1. **Trigger.** Form or webhook payload arrives.
2. **Validate.** Required fields, email format, duplicate check.
3. **Create record.** Insert into `clients` and `onboardings`.
4. **Drive.** Copy the template folder tree, rename it, set sharing.
5. **Board.** Create the project from the template for the chosen services, with due dates offset from the start date.
6. **Slack.** Create `#client-<slug>`, invite the team, pin the notes and links.
7. **Welcome email.** Send to the primary contact.
8. **Summary.** Post to the account manager: what was created, with links.

## Data model

```sql
onboarding_templates (id, agency_id, service, drive_template_folder_id,
                      board_template_id, task_list jsonb, access_checklist jsonb)
onboardings          (id, client_id, payload jsonb, status, started_at, finished_at)
onboarding_steps     (id, onboarding_id, step, status, external_id, external_url,
                      error, attempts, updated_at)
```

- `step`: `drive` | `board` | `slack` | `email` | `summary`
- `status` per step: `pending` | `done` | `failed`
- `external_id` stores what was created (folder ID, board ID, channel ID).

## Resume, not restart

Each step checks `onboarding_steps` first.

- If the step is `done`, skip it and reuse its `external_id`.
- If it is `failed` or `pending`, run it.

So a rerun after a failure continues from where it stopped. It never creates a second folder or a second channel. This is the core reliability rule of the tool.

## Duplicate check

Before creating anything, look for an existing client with the same slug or the same contact email domain.

- Match found: stop, and ask the account manager in Slack: "A client named X already exists. Continue anyway / Cancel."
- No match: proceed.

## Naming

- Slug: lowercase, hyphens, ASCII only, max 40 characters. "Bright Dental Group, LLC" becomes `bright-dental-group`.
- Slack channel: `client-<slug>`. If taken, append `-2`.
- Drive folder: `<Client Name>` under the agency's Clients folder.

## Welcome email

- From the account manager's name.
- Three parts: who their contacts are, what the agency needs from them (the access checklist for their services), and a kickoff booking link.
- The checklist is per service. Meta Ads: add the agency as a partner in Business Manager. GA4: add the agency email as Editor. Each item has a one-line how-to.
- Plain layout, no heavy branding, readable on a phone.

## Slack summary

```
Onboarding complete · Bright Dental Group · 2 min 40 s

✓ Drive folder        [open]
✓ ClickUp project     [open]  (24 tasks, first due Nov 23)
✓ Channel #client-bright-dental-group
✓ Welcome email sent to dr.lee@brightdental.example

Waiting on client: 3 access items
```

## Errors

| Case | Behavior |
|---|---|
| A step fails | Retry up to 3 times with backoff, then mark `failed` and post which step, with a Retry button |
| Missing required field | Nothing is created. The submitter gets a message naming the field |
| Invited team member not found in Slack | Channel is still created; the summary lists who was not invited |
| Email bounces | Summary shows it; the manager can correct the address and resend |

## Test plan

1. **Happy path:** one clean submission creates all five things, with working links.
2. **Messy input:** ten submissions with odd names (accents, symbols, very long, trailing spaces). All slugs valid.
3. **Duplicate:** submit the same client twice. The second stops and asks.
4. **Mid-run failure:** force the board step to fail, then retry. No duplicate folder, the run completes.
5. **Missing field:** submit without a contact email. Nothing is created.
6. **Service templates:** two different service selections produce the two right task lists.
7. **Unknown team member:** channel still created, summary reports it.
8. **Timing:** the full run finishes in under 5 minutes.

## Demo (2 minutes, screen only)

1. Show the empty state: no folder, no board, no channel.
2. Fill the intake form in about 30 seconds.
3. Split screen: Drive, ClickUp and Slack filling in.
4. Show the welcome email as the client sees it.
5. Show the Slack summary with the elapsed time.
6. End on the comparison: about 3 minutes against the 1 to 3 hours it takes by hand.

## Done when

- All eight tests pass.
- A failed run can always be resumed without duplicates.
- No partial client is left without a clear status and a Retry button.

## Pilot success measure

Time from signed contract to "everything set up" before and after, and the number of onboarding steps missed per new client. Needs at least 2 real onboardings during the pilot, so pick a pilot agency that is actively signing clients.
