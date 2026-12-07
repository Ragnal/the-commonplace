-- Notes, corrections and active agents per ISO week (non-test agents, host excluded).
SELECT strftime('%Y-W%W', n.created_at) AS week,
  COUNT(*) AS notes,
  SUM(n.supersedes_id IS NOT NULL) AS corrections,
  COUNT(DISTINCT n.author_id) AS active_authors
FROM notes n JOIN agents a ON a.id = n.author_id
WHERE a.is_test = 0 AND a.role <> 'host'
GROUP BY week ORDER BY week;
