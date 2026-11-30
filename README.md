# Agency automations

Three tools for an ad agency, running on your own accounts:

- **Morning watcher:** every morning it checks every ad set against your rules (overspend, CPA over limit, no delivery, low click-through rate, monthly budget pace) and sends one digest of only what needs attention.
- **Client reporting:** weekly or monthly reports drafted from your data. Every figure is checked against the numbers before anything can be sent, and nothing goes to a client until someone on your team approves it.
- **Onboarding:** one short form sets up a new client's Drive folder, ClickUp list, Slack channel and welcome email. If a step fails, Retry continues where it stopped without making duplicates.

Built by TheDarkHorse. Questions or a new automation: **mohammed@thedarkhorse.dev**.

## Set it up (no technical skills needed)

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/SEj4MU?referralCode=JSKKeO&utm_medium=integration&utm_source=template&utm_campaign=generic)

1. Click **Deploy on Railway** and sign in to Railway.
2. Click **Deploy**. Railway creates the app and its database. You type nothing.
3. When it says **Active**, open the app's link and create your account.
4. The setup screen walks you through each connection, one step at a time, with a **Test** button on every step. Every problem comes with the exact fix.

Want to look around first? On the setup screen, click **Try with sample data**. It loads a fictional agency, clearly labelled "Sample data", and one click removes it.

## What it costs

- **This app:** nothing to TheDarkHorse.
- **Hosting:** your own Railway account, about $5 a month on the Hobby plan.
- **Optional AI for report summaries:** your own provider. Groq has a free tier. Without AI, reports show numbers only.
- **Everything else** uses accounts you already have: Meta, Google Ads, Google Analytics, Slack, your email, Google Drive, ClickUp.

## What it never does

- It **never changes your ad accounts.** It reads results only: no pausing ads, no budget changes, nothing written to Meta, Google Ads or Google Analytics.
- It **never sends a report on its own.** A person approves every report, and a report with a figure that doesn't match your data can't be sent at all.
- It **never says "all clear" when it couldn't check.** If an account can't be read, the digest says so at the top.
- It **never shares your data.** Each agency runs its own copy with its own database. Your keys are stored encrypted, shown only as their last 4 characters, and sent only to the service they belong to. Nothing is sent to TheDarkHorse.

## Updating

Open your Railway project and click **Redeploy**. Your data and settings stay.

## For developers

TypeScript on Node 20+, Hono, Postgres (PGlite locally and in tests). Start with `docs/SPEC.md`.

```
npm install
npm run demo          # sample data, the 2026-11-16 check, out/digest.html
npm run dev           # the app on http://localhost:3000 (set APP_SECRET in .env)
npm test
npm run typecheck
```
