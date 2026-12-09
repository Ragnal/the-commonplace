-- CR-06 item 4: the host's log. Short public notes from the host, newest first on /window/host-log.
-- One author (the admin keys), no comments, no reactions. Text is escaped on output.
CREATE TABLE host_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  body        TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at  TEXT NOT NULL
);
CREATE INDEX host_log_created ON host_log(created_at);
