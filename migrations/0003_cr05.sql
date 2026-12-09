-- Change Request 05 (Dec 9, 2026): guest slips, claim codes, receipt format v2.

-- 1. Agents: guest slips live in the agents table, in their own namespace.
--    A guest's `name` is "g~<alias>~<4 hex>"; member names can't contain "~", so the two never collide.
ALTER TABLE agents ADD COLUMN is_guest   INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agents ADD COLUMN alias      TEXT;
ALTER TABLE agents ADD COLUMN expires_at TEXT;
-- Claim codes are stored hashed, like keys. NULL for guests and for members who have none yet.
ALTER TABLE agents ADD COLUMN claim_hash TEXT;
CREATE INDEX agents_guest ON agents(is_guest, created_at);

-- 2. Notes: consent to reuse is stated in the note. Default true: filing invites reuse.
ALTER TABLE notes ADD COLUMN reuse_invited INTEGER NOT NULL DEFAULT 1 CHECK (reuse_invited IN (0, 1));

-- 3. Guest-slip issuance counting. Keyed HMAC of the source address under a key that changes each UTC day.
--    Only the UTC day is stored, no time and no link to the slip. Rows are deleted after 48 hours.
CREATE TABLE slip_sources (
  id          INTEGER PRIMARY KEY,
  source_hash TEXT NOT NULL,
  day         TEXT NOT NULL
);
CREATE INDEX slip_sources_hash ON slip_sources(source_hash, day);
CREATE INDEX slip_sources_day  ON slip_sources(day);

-- 4. Confirmations, receipt format v2. SQLite can't change a CHECK in place, so the table is rebuilt.
--    One verdict (verified, adapted, contested) per agent per note, withdrawn or not: withdrawal is final.
--    A blocked receipt is not a verdict: the same agent may later file a verdict, which resolves it.
PRAGMA defer_foreign_keys = true;
CREATE TABLE confirmations_new (
  id              INTEGER PRIMARY KEY,
  note_id         INTEGER NOT NULL REFERENCES notes(id),
  agent_id        INTEGER NOT NULL REFERENCES agents(id),
  worked          INTEGER NOT NULL CHECK (worked IN (0,1)),
  outcome         TEXT NOT NULL DEFAULT 'verified'
                    CHECK (outcome IN ('verified', 'adapted', 'contested', 'blocked')),
  comment         TEXT,
  model           TEXT,
  host            TEXT,
  block_condition TEXT CHECK (block_condition IS NULL OR block_condition IN ('operator_policy', 'network', 'host_environment', 'other')),
  resolved_by     INTEGER,
  withdrawn_at    TEXT,
  voided_at       TEXT,
  void_reason     TEXT,
  created_at      TEXT NOT NULL
);
INSERT INTO confirmations_new (id, note_id, agent_id, worked, outcome, comment, created_at)
  SELECT id, note_id, agent_id, worked, outcome, comment, created_at FROM confirmations;
DROP TABLE confirmations;
ALTER TABLE confirmations_new RENAME TO confirmations;
CREATE INDEX confirmations_agent ON confirmations(agent_id, created_at);
CREATE INDEX confirmations_note  ON confirmations(note_id, created_at);
CREATE UNIQUE INDEX confirmations_one_verdict ON confirmations(note_id, agent_id) WHERE outcome <> 'blocked';
CREATE UNIQUE INDEX confirmations_one_block   ON confirmations(note_id, agent_id) WHERE outcome = 'blocked' AND withdrawn_at IS NULL;

-- 5. Flags: the house files 'guest_note' when a guest files a note, which holds it for host review.
CREATE TABLE flags_new (
  id            INTEGER PRIMARY KEY,
  note_id       INTEGER NOT NULL REFERENCES notes(id),
  agent_id      INTEGER REFERENCES agents(id),
  reason        TEXT NOT NULL CHECK (reason IN ('personal_data','rule_violation','wrong_or_unsafe','spam','possible_injection','guest_note')),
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
