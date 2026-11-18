-- Phase 9: clients discovered from ad platforms, which ones are watched, and what counts as a conversion.
ALTER TABLE clients ADD COLUMN source TEXT NULL;
ALTER TABLE clients ADD COLUMN external_account_id TEXT NULL;
ALTER TABLE clients ADD COLUMN watched BOOLEAN NOT NULL DEFAULT TRUE;
-- Meta action type counted as a conversion for this client; NULL uses the default priority list.
ALTER TABLE clients ADD COLUMN conversion_action TEXT NULL;
CREATE UNIQUE INDEX clients_by_external ON clients (source, external_account_id) WHERE external_account_id IS NOT NULL;

ALTER TABLE entities ADD COLUMN external_id TEXT NULL;
ALTER TABLE entities ADD COLUMN started_on TEXT NULL;
