-- How far visitors read and where they act (secondary metrics; the verdict uses
-- events): one row per visitor per section reached, and per button kind clicked
-- in a section. Sections are the page's main headings, numbered top to bottom.
CREATE TABLE IF NOT EXISTS engagement (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  visitor_id    TEXT NOT NULL,
  arm           TEXT NOT NULL CHECK (arm IN ('A','B')),
  source        TEXT NOT NULL CHECK (source IN ('real','synthetic','check')),
  scenario      TEXT,
  kind          TEXT NOT NULL CHECK (kind IN ('section','click')),
  section       INTEGER NOT NULL,
  label         TEXT NOT NULL DEFAULT '',
  cta_kind      TEXT NOT NULL DEFAULT '' CHECK (cta_kind IN ('','platform','sales')),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (experiment_id, visitor_id, kind, section, cta_kind)
);

CREATE VIEW IF NOT EXISTS engagement_counts AS
SELECT experiment_id, source, coalesce(scenario, '') AS scenario, arm, kind, section, cta_kind,
       max(label) AS label, count(DISTINCT visitor_id) AS visitors
FROM engagement
GROUP BY experiment_id, source, coalesce(scenario, ''), arm, kind, section, cta_kind;
