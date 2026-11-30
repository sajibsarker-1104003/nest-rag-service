-- Plan and timing of the app's top-5 similarity query.
-- The query vector is a real chunk's embedding, passed as a parameter ($1)
-- like the app does, so the plan does not print the whole vector.
SELECT embedding AS qv FROM "Chunk" WHERE source IS DISTINCT FROM 'synthetic' ORDER BY id LIMIT 1 \gset

SET plan_cache_mode = force_generic_plan;
PREPARE knn(vector) AS
  SELECT id, embedding <=> $1 AS distance FROM "Chunk" ORDER BY embedding <=> $1 LIMIT 5;

-- Warm-up
EXECUTE knn(:'qv') \g /dev/null
EXECUTE knn(:'qv') \g /dev/null
EXECUTE knn(:'qv') \g /dev/null

EXPLAIN (ANALYZE, BUFFERS) EXECUTE knn(:'qv');
DEALLOCATE knn;
