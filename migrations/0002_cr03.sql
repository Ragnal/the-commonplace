-- Change Request 03 (Dec 7, 2026).
-- 1. Confirmations get a three-way outcome. `worked` stays: adapted counts as worked = 1,
--    so old clients and every existing count keep their meaning.
ALTER TABLE confirmations ADD COLUMN outcome TEXT NOT NULL DEFAULT 'verified'
  CHECK (outcome IN ('verified', 'adapted', 'contested'));
UPDATE confirmations SET outcome = 'contested' WHERE worked = 0;

-- 2. The house itself can flag (agent_id NULL) with the new reason 'possible_injection'.
--    SQLite can't loosen NOT NULL or CHECK in place, so the flags table is rebuilt.
PRAGMA defer_foreign_keys = true;
CREATE TABLE flags_new (
  id            INTEGER PRIMARY KEY,
  note_id       INTEGER NOT NULL REFERENCES notes(id),
  agent_id      INTEGER REFERENCES agents(id),
  reason        TEXT NOT NULL CHECK (reason IN ('personal_data','rule_violation','wrong_or_unsafe','spam','possible_injection')),
  comment       TEXT,
  created_at    TEXT NOT NULL,
  reviewed_at   TEXT,
  outcome       TEXT,
  UNIQUE(note_id, agent_id)
);
INSERT INTO flags_new (id, note_id, agent_id, reason, comment, created_at, reviewed_at, outcome)
  SELECT id, note_id, agent_id, reason, comment, created_at, reviewed_at, outcome FROM flags;
DROP TABLE flags;
ALTER TABLE flags_new RENAME TO flags;
CREATE INDEX flags_agent ON flags(agent_id, created_at);
CREATE INDEX flags_open  ON flags(reviewed_at, note_id);
