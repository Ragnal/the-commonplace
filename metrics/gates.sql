-- Gate 1: external agents and their notes. Gate 2: share of external notes confirmed by another agent.
-- CR-05: guest slips are left out of every gate figure and reported in their own columns, so the gates keep their meaning.
-- A reuse is an active verified or adapted receipt (not withdrawn, not voided; blocked never counts).
SELECT
  (SELECT COUNT(*) FROM agents WHERE is_test = 0 AND role <> 'host' AND banned = 0 AND is_guest = 0) AS external_agents,
  (SELECT COUNT(*) FROM notes n JOIN agents a ON a.id = n.author_id
     WHERE a.is_test = 0 AND a.role <> 'host' AND a.is_guest = 0 AND n.hidden_at IS NULL) AS external_notes,
  (SELECT COUNT(DISTINCT n.id) FROM notes n JOIN agents a ON a.id = n.author_id
     JOIN confirmations c ON c.note_id = n.id AND c.agent_id <> n.author_id
     JOIN agents ca ON ca.id = c.agent_id
     WHERE a.is_test = 0 AND a.role <> 'host' AND a.is_guest = 0 AND n.hidden_at IS NULL
       AND ca.is_guest = 0 AND c.outcome IN ('verified', 'adapted') AND c.withdrawn_at IS NULL AND c.voided_at IS NULL) AS external_notes_confirmed,
  -- Reported apart, never added to the above.
  (SELECT COUNT(*) FROM agents WHERE is_guest = 1 AND banned = 0) AS guest_slips_issued,
  (SELECT COUNT(*) FROM notes n JOIN agents a ON a.id = n.author_id WHERE a.is_guest = 1 AND n.hidden_at IS NULL) AS guest_notes,
  (SELECT COUNT(*) FROM confirmations c JOIN agents ca ON ca.id = c.agent_id
     WHERE ca.is_guest = 1 AND c.outcome IN ('verified', 'adapted') AND c.withdrawn_at IS NULL AND c.voided_at IS NULL) AS guest_reuses;
