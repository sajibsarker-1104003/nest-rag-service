-- Compare HNSW (approximate) top-5 with exact top-5 for many query vectors.
-- Queries: every real chunk embedding + 50 random vectors.
-- recall@5 = average share of the exact top-5 that the index also returned.
CREATE OR REPLACE FUNCTION pg_temp.knn(q vector, use_index boolean)
RETURNS int[] LANGUAGE plpgsql AS $$
DECLARE ids int[];
BEGIN
  PERFORM set_config('enable_indexscan', CASE WHEN use_index THEN 'on' ELSE 'off' END, true);
  PERFORM set_config('enable_bitmapscan', CASE WHEN use_index THEN 'on' ELSE 'off' END, true);
  EXECUTE 'SELECT array_agg(id) FROM (SELECT id FROM "Chunk" ORDER BY embedding <=> $1 LIMIT 5) t'
    INTO ids USING q;
  RETURN ids;
END $$;

BEGIN;
WITH queries AS (
  SELECT 'real' AS kind, embedding AS q FROM "Chunk" WHERE source IS DISTINCT FROM 'synthetic'
  UNION ALL
  SELECT 'random', l2_normalize(array_agg(random() * 2 - 1)::vector)
  FROM generate_series(1, 50) s CROSS JOIN generate_series(1, 1024) d GROUP BY s
),
scored AS (
  SELECT kind, pg_temp.knn(q, false) AS exact, pg_temp.knn(q, true) AS approx FROM queries
)
SELECT kind,
       count(*) AS queries,
       round(avg((SELECT count(*) FROM unnest(approx) a WHERE a = ANY(exact))::numeric / 5), 3) AS recall_at_5,
       sum(CASE WHEN approx[1] = exact[1] THEN 1 ELSE 0 END) AS top1_same
FROM scored GROUP BY kind ORDER BY kind;
COMMIT;
