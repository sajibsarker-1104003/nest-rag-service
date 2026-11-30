-- HNSW index for cosine distance (the <=> operator used by the app). See ADR-0008.
-- m = 16 and ef_construction = 64 are pgvector's defaults.
SET maintenance_work_mem = '512MB';
-- Serial build: a parallel build needs shared memory, and Docker's default /dev/shm (64 MB) is too small.
SET max_parallel_maintenance_workers = 0;
\timing on
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Chunk_embedding_hnsw_idx"
  ON "Chunk" USING hnsw ("embedding" vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);
\timing off
SELECT pg_size_pretty(pg_relation_size('"Chunk_embedding_hnsw_idx"')) AS index_size,
       pg_size_pretty(pg_total_relation_size('"Chunk"')) AS table_total_size;
