-- Core schema for build 1. Money in integer cents. Dates are YYYY-MM-DD text and timestamps are
-- ISO-8601 UTC text, so no driver ever shifts them by a time zone. `seq` columns keep insertion order.

CREATE TABLE agency (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  check_time TEXT NOT NULL DEFAULT '07:00',
  contact_line_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_sample BOOLEAN NOT NULL DEFAULT FALSE,
  seq SERIAL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
  theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('system', 'light', 'dark')),
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX users_one_owner ON users (role) WHERE role = 'owner';

CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE invites (
  token_hash TEXT PRIMARY KEY,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  used_at TEXT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_encrypted TEXT NOT NULL,
  last4 TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE clients (
  id TEXT PRIMARY KEY,
  agency_id TEXT NOT NULL REFERENCES agency(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  monthly_budget_cents INTEGER NOT NULL,
  owner TEXT NOT NULL DEFAULT '',
  owner_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active',
  is_sample BOOLEAN NOT NULL DEFAULT FALSE,
  seq SERIAL
);

CREATE TABLE entities (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('account', 'campaign', 'adset')),
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'paused')),
  watched BOOLEAN NOT NULL DEFAULT TRUE,
  seq SERIAL
);
CREATE INDEX entities_by_client ON entities (client_id, level);

CREATE TABLE metrics_daily (
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  level TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  date TEXT NOT NULL CHECK (date ~ '^\d{4}-\d{2}-\d{2}$'),
  spend_cents INTEGER NOT NULL,
  impressions INTEGER NOT NULL,
  clicks INTEGER NOT NULL,
  conversions INTEGER NOT NULL,
  conversion_value_cents INTEGER NOT NULL DEFAULT 0,
  sessions INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (client_id, source, level, entity_id, date)
);
CREATE INDEX metrics_by_entity ON metrics_daily (entity_id, level, date);

CREATE TABLE watch_rules (
  id TEXT PRIMARY KEY,
  agency_id TEXT NOT NULL REFERENCES agency(id) ON DELETE CASCADE,
  client_id TEXT NULL REFERENCES clients(id) ON DELETE CASCADE,
  rule_type TEXT NOT NULL,
  params JSONB NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('high', 'medium')),
  active BOOLEAN NOT NULL,
  seq SERIAL
);

CREATE TABLE alerts (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  adset_id TEXT NULL,
  rule_id TEXT NOT NULL,
  rule_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'acknowledged', 'snoozed', 'resolved')),
  observed JSONB NOT NULL,
  shown_observed JSONB NOT NULL,
  headline TEXT NOT NULL,
  snoozed_until TEXT NULL,
  clean_days INTEGER NOT NULL DEFAULT 0,
  acknowledged_by TEXT NULL,
  seq SERIAL
);
CREATE INDEX alerts_live ON alerts (status, client_id);

CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  workflow TEXT NOT NULL DEFAULT 'watcher',
  client_id TEXT NULL,
  period_key TEXT NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'manual' CHECK (trigger IN ('schedule', 'manual')),
  check_date TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  status TEXT NOT NULL,
  clients_checked INTEGER NOT NULL,
  clients_failed INTEGER NOT NULL,
  error TEXT NULL,
  seq SERIAL
);
-- A scheduled run happens once per workflow, client and period. Manual runs ("Run check now", CLI) may repeat.
CREATE UNIQUE INDEX runs_scheduled_once ON runs (workflow, COALESCE(client_id, ''), period_key) WHERE trigger = 'schedule';

CREATE TABLE run_events (
  id SERIAL PRIMARY KEY,
  run_id TEXT NOT NULL,
  level TEXT NOT NULL,
  message TEXT NOT NULL,
  detail TEXT NULL
);

CREATE TABLE run_items (
  run_id TEXT NOT NULL,
  alert_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('new', 'reshown', 'suppressed')),
  client_id TEXT NOT NULL,
  adset_id TEXT NULL,
  rule_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  headline TEXT NOT NULL,
  observed JSONB NOT NULL,
  seq SERIAL,
  PRIMARY KEY (run_id, alert_id)
);
