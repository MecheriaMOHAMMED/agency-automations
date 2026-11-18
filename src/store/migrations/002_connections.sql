-- Connections: one row per connected service (agency-wide for now). Secrets live in `settings`;
-- a connection only points at its settings keys and records the last test result.
CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  client_id TEXT NULL REFERENCES clients(id) ON DELETE CASCADE,
  external_account_id TEXT NULL,
  status TEXT NOT NULL DEFAULT 'untested' CHECK (status IN ('untested', 'ok', 'failing')),
  summary TEXT NULL,
  last_test_at TEXT NULL,
  last_sync_at TEXT NULL,
  last_error_code TEXT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  seq SERIAL
);

-- Which agency a run belongs to (the instance's own agency or the sample agency).
ALTER TABLE runs ADD COLUMN agency_id TEXT NULL;
