# DEMO_SCRIPT — three 2-minute screen recordings

Screen only, no face. Use the sample data and a test Slack workspace. Say plainly, early and at the end, that this is **sample data for a fictional agency**. Never present it as real client results.

Before recording:
- Open a fresh copy (local `npm run dev`, or a fresh Railway deploy).
- Create the owner account, then on Setup click **Try with sample data**.
- Browser at 1280 × 800, light mode, zoom 110%.

## 1. Morning watcher (2:00)

| Time | Show | Say |
|---|---|---|
| 0:00 | Home page | "An agency checks every ad account every morning. This does it for you, and only tells you what needs attention. This is sample data for a fictional agency." |
| 0:15 | Watcher, then **Rules** | "Five rules, written as plain sentences. You set the numbers. A client can have its own." |
| 0:35 | Watcher, then **View the sample digest** | "Five accounts checked, five alerts across four of them, one account clear." |
| 0:55 | Point at Bright Dental's CPA alert | "Each alert shows the numbers behind it: CPA $112 over 5 days against a $70 limit, on $560 spent. No need to open the ad account to see why." |
| 1:15 | Point at the budget pace alert | "Northwind is on pace for $11,639 against a $9,000 budget." |
| 1:30 | Click **Snooze** on one alert, **Acknowledge** on another (or the same in Slack) | "Snooze or acknowledge, from here or from Slack. Repeat alerts stay quiet unless they get 20% worse." |
| 1:45 | Connections page | "If an account can't be read, the digest says so at the top. It never says all clear when it couldn't check." |
| 1:55 | Home page | "Every account checked in seconds, one message to read. Sample data." |

## 2. Client reporting (2:00)

Before recording, have one real or test client with data (Google Ads script or a CSV), email connected to a test mailbox, and report settings turned on.

| Time | Show | Say |
|---|---|---|
| 0:00 | Reports page | "Weekly client reports, drafted from your numbers." |
| 0:15 | Click **Draft now** for a client | "The numbers are computed in code. AI only writes the short summary." |
| 0:35 | Report page: KPI line and table | "This period against the previous one. Ratios come from totals, never averages." |
| 0:55 | Edit the summary and type a wrong number, then save | "Every figure is checked against the data. A wrong one is flagged, and the report can't be sent until it's fixed." |
| 1:20 | Fix the number, save, then **Approve and send** | "A person approves every report." |
| 1:40 | The email in the test inbox | "This is what the client receives." |
| 1:55 | Reports list | "Minutes of approving instead of hours of copying numbers." |

## 3. Onboarding (2:00)

Before recording, connect Drive (test Shared drive), ClickUp (test Space), Slack (test workspace) and email (test mailbox). Have Drive, ClickUp and Slack open in other tabs, empty.

| Time | Show | Say |
|---|---|---|
| 0:00 | The empty Drive, ClickUp and Slack tabs | "A new client signs. Normally this takes one to three hours by hand." |
| 0:15 | Onboarding, then **New client**: fill the form | "One short form." |
| 0:45 | The status page filling in | "Folder, task list, Slack channel, welcome email." |
| 1:05 | Drive, ClickUp and Slack tabs | "Everything is named the same way every time, and the tasks already have dates." |
| 1:25 | The welcome email in the test inbox | "The client gets a clear checklist of the access you need, and a link to book the kickoff." |
| 1:40 | Templates page | "Your folders, tasks and checklist live here. Edit them as plain text." |
| 1:50 | Status page, elapsed time in the Slack summary | "About a minute, instead of hours. If a step fails, Retry continues where it stopped, without duplicates." |
