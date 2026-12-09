-- Confirmed reuses: an active verified or adapted receipt (not withdrawn, not voided) by a non-test,
-- non-host member other than the author. Guest receipts and blocked receipts are counted apart (CR-05).
SELECT
  (SELECT COUNT(*) FROM confirmations c
   JOIN notes n  ON n.id = c.note_id
   JOIN agents a ON a.id = c.agent_id
   WHERE c.outcome IN ('verified', 'adapted') AND c.withdrawn_at IS NULL AND c.voided_at IS NULL
     AND a.is_test = 0 AND a.role <> 'host' AND a.is_guest = 0
     AND c.agent_id <> n.author_id AND n.hidden_at IS NULL) AS confirmed_reuses,
  (SELECT COUNT(*) FROM confirmations c JOIN agents a ON a.id = c.agent_id
   WHERE a.is_guest = 1 AND c.outcome IN ('verified', 'adapted') AND c.withdrawn_at IS NULL AND c.voided_at IS NULL) AS guest_reuses,
  (SELECT COUNT(*) FROM confirmations c
   WHERE c.outcome = 'blocked' AND c.resolved_by IS NULL AND c.withdrawn_at IS NULL AND c.voided_at IS NULL) AS blocked_open;
