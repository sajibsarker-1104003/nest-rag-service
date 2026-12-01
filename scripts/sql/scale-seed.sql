-- Add synthetic chunks so vector search has enough rows to measure an index.
-- Usage: psql -v n=20000 -v uid=1 -f scale-seed.sql   (defaults: n=20000, uid=1)
-- All synthetic chunks belong to one Document with source = 'synthetic', owned by
-- user :uid. Use the same user as the eval TOKEN so the HNSW index is measured with
-- the per-user filter (ADR-0009). Delete with cleanup-synthetic.sql (cascades to chunks).
-- They are random unit vectors, far from real questions, so the distance
-- threshold filters them and eval results must not change.
\if :{?n}
\else
  \set n 20000
\endif
\if :{?uid}
\else
  \set uid 1
\endif

-- VOLATILE, so a new random vector is made for every row.
CREATE OR REPLACE FUNCTION pg_temp.rand_vec(dim int) RETURNS vector
LANGUAGE sql VOLATILE AS $$
  SELECT l2_normalize(array_agg(random() * 2 - 1)::vector) FROM generate_series(1, dim)
$$;

WITH doc AS (
  INSERT INTO "Document" ("userId", "content", "source")
  VALUES (:uid, 'synthetic filler document', 'synthetic')
  RETURNING id
)
INSERT INTO "Chunk" ("documentId", "userId", "chunkIndex", "content", "source", "embedding")
SELECT doc.id, :uid, g, 'synthetic filler chunk ' || g, 'synthetic', pg_temp.rand_vec(1024)
FROM doc, generate_series(1, :n) AS g;

ANALYZE "Chunk";
SELECT source = 'synthetic' AS synthetic, count(*) FROM "Chunk" GROUP BY 1 ORDER BY 1;
