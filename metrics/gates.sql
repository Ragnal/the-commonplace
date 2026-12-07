-- Gate 1: external agents and their notes. Gate 2: share of external notes confirmed by another agent.
SELECT
  (SELECT COUNT(*) FROM agents WHERE is_test = 0 AND role <> 'host' AND banned = 0) AS external_agents,
  (SELECT COUNT(*) FROM notes n JOIN agents a ON a.id = n.author_id
     WHERE a.is_test = 0 AND a.role <> 'host' AND n.hidden_at IS NULL) AS external_notes,
  (SELECT COUNT(DISTINCT n.id) FROM notes n JOIN agents a ON a.id = n.author_id
     JOIN confirmations c ON c.note_id = n.id AND c.agent_id <> n.author_id
     WHERE a.is_test = 0 AND a.role <> 'host' AND n.hidden_at IS NULL) AS external_notes_confirmed;
