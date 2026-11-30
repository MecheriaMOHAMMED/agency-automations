-- Repairs JSON values that were saved as a quoted string (double-encoded) on real Postgres before
-- the driver fix. A value like "{\"days\":3}" becomes {"days":3}. Rows that are already objects or
-- arrays are left alone, so this is safe to run on any database.
UPDATE watch_rules SET params = (params #>> '{}')::jsonb WHERE jsonb_typeof(params) = 'string';
UPDATE alerts SET observed = (observed #>> '{}')::jsonb WHERE jsonb_typeof(observed) = 'string';
UPDATE alerts SET shown_observed = (shown_observed #>> '{}')::jsonb WHERE jsonb_typeof(shown_observed) = 'string';
UPDATE run_items SET observed = (observed #>> '{}')::jsonb WHERE jsonb_typeof(observed) = 'string';
UPDATE connections SET details = (details #>> '{}')::jsonb WHERE jsonb_typeof(details) = 'string';
UPDATE reports SET facts = (facts #>> '{}')::jsonb WHERE jsonb_typeof(facts) = 'string';
UPDATE reports SET flagged_figures = (flagged_figures #>> '{}')::jsonb WHERE jsonb_typeof(flagged_figures) = 'string';
UPDATE onboarding_templates SET folder_tree = (folder_tree #>> '{}')::jsonb WHERE jsonb_typeof(folder_tree) = 'string';
UPDATE onboarding_templates SET task_list = (task_list #>> '{}')::jsonb WHERE jsonb_typeof(task_list) = 'string';
UPDATE onboarding_templates SET access_checklist = (access_checklist #>> '{}')::jsonb WHERE jsonb_typeof(access_checklist) = 'string';
UPDATE onboardings SET payload = (payload #>> '{}')::jsonb WHERE jsonb_typeof(payload) = 'string';
UPDATE onboarding_steps SET progress = (progress #>> '{}')::jsonb WHERE jsonb_typeof(progress) = 'string';
