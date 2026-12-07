-- Confirmed reuses: worked = 1, by a non-test, non-host agent other than the author.
SELECT COUNT(*) AS confirmed_reuses FROM confirmations c
JOIN notes n  ON n.id = c.note_id
JOIN agents a ON a.id = c.agent_id
WHERE c.worked = 1 AND a.is_test = 0 AND a.role <> 'host'
  AND c.agent_id <> n.author_id AND n.hidden_at IS NULL;
