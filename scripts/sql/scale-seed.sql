-- Add synthetic chunks so vector search has enough rows to measure an index.
-- Usage: psql -v n=20000 -f scale-seed.sql   (default 20000)
-- Synthetic rows have source = 'synthetic' and documentId = 0 (no Document row).
-- They are random unit vectors, far from real questions, so the distance
-- threshold filters them and eval results must not change.
\if :{?n}
\else
  \set n 20000
\endif

-- VOLATILE, so a new random vector is made for every row.
CREATE OR REPLACE FUNCTION pg_temp.rand_vec(dim int) RETURNS vector
LANGUAGE sql VOLATILE AS $$
  SELECT l2_normalize(array_agg(random() * 2 - 1)::vector) FROM generate_series(1, dim)
$$;

INSERT INTO "Chunk" ("documentId", "chunkIndex", "content", "source", "embedding")
SELECT 0, g, 'synthetic filler chunk ' || g, 'synthetic', pg_temp.rand_vec(1024)
FROM generate_series(1, :n) AS g;

ANALYZE "Chunk";
SELECT source = 'synthetic' AS synthetic, count(*) FROM "Chunk" GROUP BY 1 ORDER BY 1;
