-- Phase 11: onboarding autopilot.

-- Per service: folders to create, tasks with day offsets, and the access checklist for the welcome email.
CREATE TABLE onboarding_templates (
  service TEXT PRIMARY KEY,
  folder_tree JSONB NOT NULL DEFAULT '[]'::jsonb,
  task_list JSONB NOT NULL DEFAULT '[]'::jsonb,
  access_checklist JSONB NOT NULL DEFAULT '[]'::jsonb,
  seq SERIAL
);

CREATE TABLE onboardings (
  id TEXT PRIMARY KEY,
  client_id TEXT NULL REFERENCES clients(id) ON DELETE SET NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('needs_confirmation', 'running', 'done', 'partial', 'cancelled')),
  duplicate_of TEXT NULL,
  -- A form tool's event id, so a webhook delivered twice never starts a second onboarding.
  source_event_id TEXT NULL UNIQUE,
  created_by TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT NULL,
  seq SERIAL
);

CREATE TABLE onboarding_steps (
  onboarding_id TEXT NOT NULL REFERENCES onboardings(id) ON DELETE CASCADE,
  step TEXT NOT NULL CHECK (step IN ('drive', 'board', 'slack', 'email', 'summary')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'done', 'failed', 'skipped')),
  external_id TEXT NULL,
  external_url TEXT NULL,
  detail TEXT NULL,
  error TEXT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  -- Partial progress inside a step (a created list id, created task names) so a retry continues.
  progress JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (onboarding_id, step)
);

-- The kickoff booking link in welcome emails.
ALTER TABLE agency ADD COLUMN kickoff_url TEXT NULL;
