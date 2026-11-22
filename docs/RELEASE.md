# RELEASE — what the owner (TheDarkHorse) does to publish build 1

These steps need the owner's own accounts, so they can't be done from the code. Do them in order and tick each box.

## 1. Decide who can deploy

- [ ] The GitHub repository is **private** today. A Railway template that other people deploy needs access to the code, so either:
  - make the repository **public** (simplest; secrets are never in the repo), or
  - keep it private and deploy only into Railway workspaces you're a member of (for paid pilots you set up yourself).

## 2. Create the Railway template (about 10 minutes)

1. In Railway, click **New project**, then **Deploy from GitHub repo**, and pick `agency-automations`.
2. In the same project, click **+ New**, then **Database**, then **PostgreSQL**.
3. Open the app service, then **Variables**:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (Railway offers it as a reference).
   - `APP_SECRET` = `${{secret(48)}}` (a generated secret).
4. Open the app service, then **Settings**, then **Networking**, then **Generate domain**.
5. Open the domain. You should see "Create the owner account". Check `/health` answers `{"ok":true,...}`.
6. In the project menu, click **Create template** (or open Templates, then **New template** from this project). Keep the variables as references (not fixed values) and publish it.
7. Copy the template link (`https://railway.com/template/<code>`) and put the `<code>` into the README's **Deploy on Railway** button, replacing `REPLACE_WITH_TEMPLATE_CODE`.

## 3. Check everything on real accounts (the open gate items)

Use test accounts where possible. Note every place where you hesitated or a message wasn't clear: each one becomes a better message.

- [ ] **Phase 7:** a fresh deploy from the template reaches "Create the owner account" with nothing typed.
- [ ] **Phase 9:**
  - [ ] Meta: a real ad account gives a digest whose numbers match Ads Manager for yesterday.
  - [ ] Google Ads: the generated script runs in Google Ads and data arrives.
  - [ ] Slack: the "Create Slack app" link opens with everything filled in, the digest posts, and Acknowledge and Snooze work from Slack.
- [ ] **Phase 10:**
  - [ ] GA4: a live property (thedarkhorse.dev) gives sessions in a report.
  - [ ] Email: a real SMTP account (Gmail app password) sends the report.
  - [ ] AI: a real key (Groq) writes a summary that passes the number check.
- [ ] **Phase 11:** one real onboarding on a test Shared drive, ClickUp Space and Slack workspace.
- [ ] **Phase 12:** a person who is not a developer, with no help, deploys a fresh copy and connects Meta and Slack using only the in-app steps, then gets a real digest. Time it.
- [ ] Re-read every step in `docs/SETUP_FLOW.md` against today's Meta, Google, Slack and ClickUp screens. Platforms rename buttons; update the app's wording and this file together.

## 4. Before sharing

- [ ] Set `CONTACT_URL` in `src/web/contact.ts` if you want a booking link next to your email.
- [ ] Record the three demos in `docs/DEMO_SCRIPT.md`.
- [ ] Re-check the Meta Graph API version (`src/connectors/meta.ts`, `v23.0`) and the AI preset model names (`src/outputs/ai.ts`). Both age.
