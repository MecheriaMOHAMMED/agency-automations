-- Phase 10: client reporting.

-- GA4 property read for a client's sessions (optional).
ALTER TABLE clients ADD COLUMN ga4_property_id TEXT NULL;

CREATE TABLE report_configs (
  client_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  cadence TEXT NOT NULL DEFAULT 'weekly' CHECK (cadence IN ('weekly', 'monthly')),
  -- Weekly: ISO weekday 1 (Monday) to 7. Monthly: the report goes out on the 1st.
  send_day INTEGER NOT NULL DEFAULT 1 CHECK (send_day BETWEEN 1 AND 7),
  send_time TEXT NOT NULL DEFAULT '08:00',
  recipients TEXT[] NOT NULL DEFAULT '{}',
  tone TEXT NOT NULL DEFAULT 'plain' CHECK (tone IN ('plain', 'friendly', 'formal')),
  kpis TEXT[] NOT NULL DEFAULT ARRAY['conversions', 'cpa', 'spend'],
  active BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  facts JSONB NOT NULL,
  draft_text TEXT NOT NULL DEFAULT '',
  final_text TEXT NULL,
  status TEXT NOT NULL CHECK (status IN ('drafting', 'drafted', 'needs_review', 'edited', 'approved', 'sent', 'skipped', 'failed')),
  numbers_only BOOLEAN NOT NULL DEFAULT FALSE,
  flagged_figures JSONB NOT NULL DEFAULT '[]'::jsonb,
  note TEXT NULL,
  created_at TEXT NOT NULL,
  reminded_at TEXT NULL,
  approved_by TEXT NULL,
  approved_at TEXT NULL,
  sent_at TEXT NULL,
  error TEXT NULL,
  seq SERIAL,
  -- One report per client and period: a retry never makes a second report or a second message.
  UNIQUE (client_id, period_start, period_end)
);

-- The app's public address, remembered from the owner's own visits, for links in Slack messages.
ALTER TABLE agency ADD COLUMN app_url TEXT NULL;
