# SETUP_FLOW — Every step a user takes, and every error they can see

This is the source of truth for the wizard's wording, the Connections page and the error catalogue (`src/web/wizard/*`, `src/connectors/*`, `src/outputs/*`). It implements CLAUDE.md hard rule 7, "No debugging for users":

- Every step tells the user exactly where to click, one action per line.
- Everything they would otherwise copy by hand is generated for them, with their values filled in.
- Every step ends with a Test.
- Every failure has a plain message and the exact fix.
- No step needs a terminal or outside documentation.

Wording rules: sentence case, no exclamation marks, no jargon without a short explanation, "you/your" for the user. Links open in a new tab and point at the exact page, not a homepage. Screens show the user's own values (app URL, account names) wherever possible.

Platform screens change. When a step's wording no longer matches what the user sees, update this file and the wizard together. Each step shows "Stuck? Contact TheDarkHorse" with the email.

---

## 0. Deploy (outside the app, about 3 minutes)

What the README and the "Deploy on Railway" button lead to:
1. Click **Deploy on Railway**.
2. Sign in to Railway (with GitHub or email).
3. Click **Deploy**. Railway creates the app and its database. You type nothing.
4. When it says **Active**, click the app link (`https://<name>.up.railway.app`).

The template provides `DATABASE_URL`, a generated `APP_SECRET` and a public domain. Railway bills the user directly (about $5/month on the Hobby plan).

| Code | Message | Fix |
|---|---|---|
| `secret_missing` | This app is missing its secret key, so it can't protect your passwords. | In Railway, open the app → Variables → add `APP_SECRET` with "Generate". Then redeploy. |
| `secret_changed` | The secret key changed, so saved keys can't be read. | Put the old `APP_SECRET` back in Railway → Variables. If it's lost, open Connections and re-enter each key. |
| `db_unreachable` | The app can't reach its database. | In Railway, check that the Postgres service is running, then redeploy the app. |

## 1. Owner account and agency (in the app, 1 minute)

Screen: **Create the owner account**. Fields: name, email, password (shown rules: 10+ characters).
Then: **About your agency**. Fields: agency name, timezone (pre-filled from the browser), currency (default USD), and the morning check time (default 07:00).

## 2. Choose what to set up

Three cards, each listing what it needs, with a time estimate:

| Card | Needs | Estimate |
|---|---|---|
| Watcher | Ad data + Slack (optional) | about 10 minutes |
| Reporting | Ad data + email + AI (optional) + GA4 (optional) | about 15 minutes |
| Onboarding | Any of Drive, ClickUp, Slack, email | about 10 minutes |

There's also a **Try with sample data** button: "See every tool working on a fictional agency first. You can remove it in one click."

---

## 3. Meta Ads (about 8 minutes)

Intro: "The app reads your ad results. It can't change anything in your ad accounts."

Steps:
1. Open **Meta for Developers → Create app**. Choose **Other**, then **Business**. Name it `Agency automations`, pick your business portfolio, and create it.
2. Open **Business settings → Users → System users**. Click **Add**, name it `Agency automations`, and choose role **Admin**.
3. With that system user selected, click **Assign assets → Ad accounts**. Tick every ad account to watch and turn on **View performance**. Save.
4. Click **Generate new token**. Choose the app from step 1, set expiry to **Never**, tick **ads_read** only, then generate.
5. Copy the token and paste it here.

Test: the app reads the token's ad accounts and lists them by name ("Found 5 ad accounts: Northwind Outdoor, …"). The user ticks which ones become clients.

| Code | Message | Fix |
|---|---|---|
| `meta_token_invalid` | Meta didn't accept this token. | Generate a new token (step 4) and paste the whole thing. It's usually more than 150 characters. |
| `meta_token_expired` | This token has expired. | Generate a new token with expiry **Never** (step 4). |
| `meta_missing_ads_read` | This token can't read ad results. | Generate a new token and tick **ads_read** (step 4). |
| `meta_no_ad_accounts` | This token can't see any ad accounts. | In Business settings → System users → Assign assets, tick your ad accounts with **View performance** (step 3). |
| `meta_account_removed` | The app can no longer see *{account}*. | Re-assign *{account}* to the system user (step 3), or untick it on the Clients page. |
| `meta_rate_limited` | Meta asked the app to slow down. | Nothing to do. The app retries automatically within the hour. |

## 4. Google Ads (about 5 minutes, no developer token)

Intro: "Google Ads will send your results to this app once a day using a small script. You paste it once."

Generated for the user: the full script, with this instance's ingest URL and its secret already in it, plus a **Copy script** button. The script reads ad group results for the last 7 days and sends them to the app. For a manager (MCC) account, it covers every client account under it.

Steps:
1. In Google Ads, open **Tools → Bulk actions → Scripts**.
2. Click **+ → New script**, delete what's there, and paste the script.
3. Click **Authorize** and allow access.
4. Click **Run** once. The app shows the data arriving.
5. Click **Save**. In the scripts list, set **Frequency** to **Daily**, at a time before the morning check. The wizard shows the right hour.

Test: "Waiting for the first data…" changes to "Received 7 days for 3 accounts: …". The user ticks which accounts become clients.

| Code | Message | Fix |
|---|---|---|
| `gads_no_data_yet` | Nothing has arrived from Google Ads yet. | In the script, click **Run**. If it shows an error, click **Copy script** again and replace the script. |
| `gads_bad_secret` | Google Ads sent data with the wrong key. | Click **Copy script** again and replace the script. It contains this app's current key. |
| `gads_stale` | Google Ads hasn't sent yesterday's results. | In Google Ads → Scripts, check the script's **Frequency** is **Daily** and its last run has no errors. |

## 5. CSV upload (any other source)

Steps:
1. Click **Upload a file**.
2. Match each needed field (date, account, ad set, spend, impressions, clicks, conversions) to a column. The app guesses from the column names.
3. Save the mapping. Future uploads reuse it.

| Code | Message | Fix |
|---|---|---|
| `csv_missing_column` | The file has no column for *{field}*. | Pick the column for *{field}*, or add one to the file. |
| `csv_bad_date` | Row {n} has a date the app can't read: "{value}". | Use dates like 2026-11-15. |
| `csv_bad_number` | Row {n} has "{value}" where a number belongs. | Remove text from that cell. Plain numbers like 1234.50 work (currency signs and thousands commas are accepted). |
| `csv_empty` | This file has no rows. | Export the report again with at least one day of results, then upload it. |

## 6. Slack (about 3 minutes)

Generated for the user: a **Create Slack app** link. The manifest is pre-filled with the name `Agency automations`, the bot scopes (`chat:write`, `channels:join`, `channels:manage`, `channels:read`, `groups:read`, `users:read`, `users:read.email`, `pins:write`) and this instance's interactivity URL.

Steps:
1. Click **Create Slack app**, pick your workspace, then click **Next → Create**.
2. Click **Install to workspace → Allow**.
3. Open **OAuth & Permissions** and copy the **Bot User OAuth Token** (starts with `xoxb-`). Paste it here.
4. Open **Basic Information → App credentials**. Next to **Signing Secret**, click **Show** and copy it. Paste it here.
5. Pick the channel for the morning digest from the list.

Test: the app posts "Test message from your agency automations" in the chosen channel, joining it first if it's public.

| Code | Message | Fix |
|---|---|---|
| `slack_invalid_auth` | Slack didn't accept this token. | Copy the **Bot User OAuth Token** (starts with `xoxb-`) from OAuth & Permissions (step 3). |
| `slack_bad_signing_secret` | This doesn't look like a Slack signing secret (or, later, a Slack button click couldn't be verified). | Open Basic Information, then App credentials. Next to Signing Secret click **Show**, and copy all 32 characters (step 4). |
| `slack_channel_missing` | The channel #{channel} can't be found. | Pick the channel again from the list. |
| `slack_not_in_channel` | The app isn't in *#{channel}*, and it's private. | In Slack, open *#{channel}* and type `/invite @Agency automations`. |
| `slack_url_changed` | Slack buttons point to an old address for this app. | Click **Update Slack app link** and follow it. It replaces the address in one step. |
| `slack_missing_scope` | The Slack app is missing a permission: *{scope}*. | Click **Create Slack app** again to update it, then reinstall (step 2). |

## 7. Email (about 3 minutes)

Default path: Gmail or Google Workspace.

Steps:
1. Open **Google Account → Security** and make sure **2-Step Verification** is on.
2. Open **App passwords**, name it `Agency automations`, and click **Create**.
3. Copy the 16-letter password and paste it here with your email address.

There's also an **Other email provider** option: host, port, username and password, with the common providers pre-filled.

Test: the app sends "Test email from your agency automations" to your address.

| Code | Message | Fix |
|---|---|---|
| `smtp_auth_failed` | The email provider rejected the login. | For Gmail, use an app password (step 2), not your normal password. |
| `smtp_unreachable` | The app can't reach the email server. | Check the host and port. For Gmail they're filled in for you. |
| `smtp_2fa_off` | Gmail app passwords need 2-Step Verification. | Turn on 2-Step Verification (step 1), then create the app password. |

## 8. AI provider (optional, about 2 minutes)

Intro: "Used only to write the short summary in client reports. Every number is checked against your data before anything is sent. Skip this and reports will show numbers only."

Choices: Groq (free tier), OpenAI, OpenRouter, Ollama (your own machine), or Other (base URL plus model).

Steps for Groq:
1. Open **console.groq.com → API Keys → Create API Key**.
2. Copy it and paste it here.

Test: a one-line request ("Reply with OK").

| Code | Message | Fix |
|---|---|---|
| `ai_invalid_key` | The AI provider didn't accept this key. | Create a new key and paste the whole thing. |
| `ai_model_missing` | That model isn't available on your account. | Pick another model from the list. |
| `ai_quota` | Your AI account is out of credit or over its limit. | Add credit with your provider, or switch provider. Reports keep going as numbers only. |

## 9. Google (GA4 and Drive), one key for both (about 8 minutes)

Generated for the user: direct links to the right Google Cloud pages. After the key is uploaded, the app shows the service-account email with a **Copy** button.

Steps:
1. Open **Google Cloud → Create project**. Name it `Agency automations`.
2. Click **Enable Google Analytics Data API**, then **Enable Google Drive API**. Both are direct links.
3. Open **Service accounts → Create service account**, name it `agency-automations`, and click **Done**.
4. Open it → **Keys → Add key → JSON**. A file downloads. Drag it here.
5. **For GA4:** in Google Analytics, go to **Admin → Property access management → +**. Add the email shown here, with role **Viewer**. Then paste each client's **Property ID** (Admin → Property details) in that client's report settings and click **Save and test GA4**.
6. **For Drive:** open your **Shared drive → Manage members**. Add the email shown here as **Content manager**, then paste the shared drive link here.

If Google says **"Service account key creation is disabled"** (the organisation policy `iam.disableServiceAccountKeyCreation`, on by default in Google Workspace organisations), the step shows how to allow keys for this project only: grant yourself **Organization Policy Administrator** at the organisation, then in the project open **Organization policies → Disable service account key creation → Manage policy → Override parent's policy → Add rule → Enforcement Off**. Fallback: create the project with a personal Gmail account (no organisation); GA4 access still comes from step 5.

Tests: GA4 reads yesterday's sessions ("Read 1,284 sessions for yesterday"). Drive creates and deletes a test folder.

| Code | Message | Fix |
|---|---|---|
| `google_bad_key_file` | This isn't a Google service account key file. | Download it again from Keys → Add key → **JSON** (step 4). |
| `google_api_disabled` | The *{api}* is turned off in your Google Cloud project. | Click **Enable {api}** (step 2), wait a minute, and test again. |
| `ga4_no_access` | The app can't read this GA4 property. | Add the email shown here as **Viewer** in GA4 → Admin → Property access management (step 5). |
| `drive_not_shared_drive` | This link isn't a Shared drive. The app needs one to create files. | Use a Shared drive (Google Workspace). In Drive, open **Shared drives → New**, then share it (step 6). |
| `drive_no_access` | The app can't add files to this Shared drive. | Add the email shown here as **Content manager** (step 6). |

## 10. ClickUp (about 2 minutes)

Steps:
1. In ClickUp, click your avatar → **Settings → Apps → API Token → Generate**.
2. Copy it and paste it here.
3. Pick the Space (and Folder, optionally) where new client lists go.

Test: the app lists your Spaces. The task list itself lives in the app (Onboarding → Templates), so you don't need a ClickUp template.

| Code | Message | Fix |
|---|---|---|
| `clickup_invalid_token` | ClickUp didn't accept this token. | Generate a new token in Settings → Apps (step 1). |
| `clickup_no_space` | The token can't see the chosen Space. | Pick another Space, or ask a ClickUp admin to add you to it. |

---

## Generic error (anything not listed)

Message: "Something went wrong while {action}. Nothing was changed." Fix: "Try again in a minute. If it happens again, contact TheDarkHorse at mohammed@thedarkhorse.dev."

The technical detail goes to `run_events` only. Raw API errors, stack traces and secrets are never shown on screen.
