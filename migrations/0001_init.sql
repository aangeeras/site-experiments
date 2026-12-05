-- site-experiments on Cloudflare D1 (SQLite). The D1 counterpart of
-- supabase/init.sql: same tables, columns, checks and view.
--
-- Apply with: npx wrangler d1 migrations apply site-experiments --remote
--
-- SQLite differences from the Postgres schema:
--   uuid        -> TEXT, default is a random v4 UUID
--   timestamptz -> TEXT, ISO-8601 UTC (2026-01-31T12:00:00.000Z), so string
--                  order is time order and matches what the app writes
--   jsonb, text[] -> TEXT holding JSON (src/lib/d1-db.ts encodes and decodes)
--   boolean     -> INTEGER 0/1
--   bigserial   -> INTEGER PRIMARY KEY AUTOINCREMENT
-- The approval guards (activate_experiment, rollout_experiment, claim_step)
-- are single guarded UPDATE statements in src/lib/d1-db.ts, because SQLite
-- has no stored procedures. A single statement is atomic in D1.
-- There is no RLS: only the Worker can reach D1, and every write goes
-- through server routes, as with the service-role key on Supabase.

PRAGMA foreign_keys = ON;

-- ICPs offered as choices after a page is captured. Edit freely.
CREATE TABLE IF NOT EXISTS icps (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL,
  pains       TEXT NOT NULL DEFAULT '[]',
  goals       TEXT NOT NULL DEFAULT '[]',
  sort        INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);

INSERT OR IGNORE INTO icps (id, name, description, pains, goals, sort) VALUES
  ('growth-lending', 'Sales / growth leader, lending',
   'Sales, marketing or growth leader at a lender (bank, NBFC, fintech) in India handling high inbound lead volume across languages.',
   '["Leads go cold before a telecaller calls back","Missed calls during campaign spikes","Inconsistent qualification across agents","Language barriers with regional borrowers"]',
   '["More qualified pipeline","Faster speed-to-lead","Lower cost per qualified lead","Reps freed from cold leads"]', 1),
  ('growth-insurance', 'Sales / growth leader, insurance',
   'Sales, marketing or growth leader at an insurer or insurance distributor in India with high-volume policy enquiries.',
   '["Leads go cold before a call back","Missed calls at volume","Inconsistent qualification","Compliance risk on calls"]',
   '["More qualified pipeline","Faster speed-to-lead","Lower cost per qualified lead","Advisors talk only to ready buyers"]', 2),
  ('growth-real-estate', 'Sales / growth leader, real estate',
   'Sales or marketing head at an Indian real-estate developer or broker running project-launch campaigns.',
   '["Campaign spikes swamp the sales team","Leads go cold before a site-visit call","Unqualified site visits"]',
   '["More site visits booked with qualified buyers","Faster speed-to-lead","Lower cost per qualified lead"]', 3),
  ('growth-education', 'Admissions / growth leader, education',
   'Admissions, marketing or growth leader at an Indian education provider (ed-tech, university, coaching) with seasonal enquiry peaks.',
   '["Enquiry backlog during admission season","Counsellors spend time on ineligible leads","Language barriers"]',
   '["More counselling sessions with eligible students","Faster speed-to-lead","Lower cost per enrolment"]', 4),
  ('growth-healthcare', 'Patient acquisition lead, healthcare',
   'Marketing or patient-acquisition lead at an Indian hospital, clinic chain or diagnostics business.',
   '["Missed calls and slow callbacks","Front-desk overload","Appointment no-shows"]',
   '["More appointments booked","Faster response to enquiries","Front desk freed for in-person patients"]', 5),
  ('ops-contact-centre', 'Ops / contact-centre lead',
   'Operations or contact-centre leader at a high-lead-volume Indian business (lending, insurance, real estate, education, healthcare) responsible for calling capacity and quality.',
   '["Telecaller attrition and training cost","Missed calls at volume","Inconsistent scripts and QA","DND / TRAI compliance"]',
   '["Scale calling without adding headcount","Consistent qualification and QA","Compliant calling","Lower cost per call"]', 6);

-- Experiments. One row per workflow run. pending_step + lease_until form the
-- job queue: whoever calls advance() claims the lease atomically.
CREATE TABLE IF NOT EXISTS experiments (
  id                  TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by          TEXT,
  title               TEXT,
  input_kind          TEXT NOT NULL CHECK (input_kind IN ('url','html','text','image')),
  input_ref           TEXT,
  status              TEXT NOT NULL DEFAULT 'capturing' CHECK (status IN (
                        'capturing','needs_input','assessing','generating','verifying',
                        'awaiting_approval','rejected','active','completed',
                        'rollout_pending','rolled_out','rollout_rejected','failed')),
  pending_step        TEXT,
  lease_until         TEXT,
  attempts            INTEGER NOT NULL DEFAULT 0,
  error               TEXT,
  detected            TEXT,
  icp_id              TEXT REFERENCES icps(id),
  intended_action     TEXT,
  primary_cta_id      TEXT,
  assessment          TEXT,
  decision_rule       TEXT,
  current_revision_id TEXT,
  rollout_arm         TEXT CHECK (rollout_arm IN ('A','B')),
  findings            TEXT,
  teardown_request    TEXT
);
CREATE INDEX IF NOT EXISTS experiments_created_at_idx ON experiments (created_at DESC);
CREATE INDEX IF NOT EXISTS experiments_pending_idx ON experiments (pending_step, lease_until) WHERE pending_step IS NOT NULL;

CREATE TABLE IF NOT EXISTS page_snapshots (
  id             TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  experiment_id  TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  html           TEXT NOT NULL,
  blocks         TEXT NOT NULL,
  sha256         TEXT NOT NULL,
  source_note    TEXT,
  image_data_url TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS page_snapshots_experiment_uidx ON page_snapshots (experiment_id);

CREATE TABLE IF NOT EXISTS variant_revisions (
  id               TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  experiment_id    TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  rev_no           INTEGER NOT NULL,
  feedback         TEXT,
  changes          TEXT NOT NULL,
  variant_html     TEXT NOT NULL,
  content_hash     TEXT NOT NULL,
  claim_check      TEXT,
  functional_check TEXT,
  projection       TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (experiment_id, rev_no)
);

CREATE TABLE IF NOT EXISTS approvals (
  id            TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  revision_id   TEXT NOT NULL REFERENCES variant_revisions(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('activate','rollout')),
  content_hash  TEXT NOT NULL,
  decision      TEXT NOT NULL CHECK (decision IN ('approved','rejected','revision_requested')),
  approver      TEXT,
  note          TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS approvals_experiment_idx ON approvals (experiment_id, created_at DESC);

-- Visitor assignment and events. source keeps real traffic, synthetic
-- simulation and the functional check apart in analysis.
CREATE TABLE IF NOT EXISTS assignments (
  experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  visitor_id    TEXT NOT NULL,
  arm           TEXT NOT NULL CHECK (arm IN ('A','B')),
  source        TEXT NOT NULL CHECK (source IN ('real','synthetic','check')),
  scenario      TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (experiment_id, visitor_id)
);

CREATE TABLE IF NOT EXISTS events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  visitor_id    TEXT NOT NULL,
  arm           TEXT NOT NULL CHECK (arm IN ('A','B')),
  type          TEXT NOT NULL CHECK (type IN ('exposure','conversion')),
  source        TEXT NOT NULL CHECK (source IN ('real','synthetic','check')),
  scenario      TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (experiment_id, visitor_id, type)
);
CREATE INDEX IF NOT EXISTS events_rollup_idx ON events (experiment_id, source, scenario, arm, type);

-- Per-arm counts by source/scenario, used by the report.
CREATE VIEW IF NOT EXISTS experiment_counts AS
SELECT experiment_id, source, coalesce(scenario, '') AS scenario, arm,
       sum(CASE WHEN type = 'exposure'   THEN 1 ELSE 0 END) AS exposures,
       sum(CASE WHEN type = 'conversion' THEN 1 ELSE 0 END) AS conversions
FROM events
GROUP BY experiment_id, source, coalesce(scenario, ''), arm;

-- Every yes/no decision the workflow makes, with each layer's output.
CREATE TABLE IF NOT EXISTS decision_audits (
  id            TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  experiment_id TEXT REFERENCES experiments(id) ON DELETE CASCADE,
  revision_id   TEXT REFERENCES variant_revisions(id) ON DELETE CASCADE,
  decision      TEXT NOT NULL,
  input         TEXT NOT NULL,
  rules         TEXT,
  llm           TEXT,
  jev           TEXT,
  final         TEXT NOT NULL,
  expected      TEXT,
  run_label     TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS decision_audits_run_idx ON decision_audits (run_label, created_at DESC);
