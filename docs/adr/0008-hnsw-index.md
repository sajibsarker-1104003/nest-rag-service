# ADR-0008: Add an HNSW index for vector search

- Status: Accepted (measurements below filled in on 2026-11-30)
- Date: 2026-11-30

## Context
Retrieval runs `ORDER BY embedding <=> $query LIMIT 5` on the `Chunk` table. Without a vector index, PostgreSQL computes the distance to every row and sorts them (sequential scan). With the 18 chunks of the eval set this is fast, but the cost grows linearly with the number of chunks.

pgvector offers two index types:
- **HNSW**: a graph index. Good speed/recall trade-off, no training step, can be built on an empty table. Uses more memory and builds more slowly.
- **IVFFlat**: clusters the vectors into lists. Builds faster and uses less memory, but has to be built after the data is loaded and re-built when the data changes a lot.

Both are approximate: they can miss a true nearest neighbour, so recall has to be measured.

## Decision
- Add an HNSW index on `"Chunk"."embedding"` with `vector_cosine_ops`, because the app uses cosine distance (`<=>`).
- Use pgvector's default parameters: `m = 16`, `ef_construction = 64`, and the default `hnsw.ef_search = 40` at query time (well above `LIMIT 5`).
- Create it with `CREATE INDEX CONCURRENTLY` so writes are not blocked (`scripts/sql/hnsw-index.sql`).
- Build it serially (`max_parallel_maintenance_workers = 0`), because a parallel build needs more shared memory than Docker gives by default.
- Measure on a larger table: `scripts/sql/scale-seed.sql` adds synthetic chunks (`source = 'synthetic'`). Record query time before and after, recall@5 against exact search, and the eval score.

Open item: if the Prisma pgvector extension supports declaring the index in `contract.prisma`, move it there so `db verify` knows about it. Until then the index is created with SQL and documented in [database](../database.md).

## Measurements
Filled in from `explain-knn.sql`, `recall-check.sql`, `yarn eval` and `yarn baseline` (see [testing](../testing.md#vector-index-checks)).

| Metric | Without index | With HNSW |
| ------ | ------------- | --------- |
| Chunks in table | 20,018 (18 real + 20,000 synthetic) | 20,018 |
| Plan | Seq Scan + Sort | Index Scan using `Chunk_embedding_hnsw_idx` |
| Top-5 query execution time | 66.1 ms | 1.9 ms |
| recall@5, real queries | 1.000 (exact) | 1.000 (18 queries, top-1 the same for all 18) |
| recall@5, random queries | 1.000 (exact) | 0.156 (50 queries, top-1 the same for 9) |
| Index build time / size | n/a | 38.3 s / 156 MB |
| Eval | 20/20 | 19/20 recorded, 20/20 after the scorer fix (q02 was a non-breaking hyphen, not a retrieval error) |
| Stream baseline P50 / P95 | 1058 ms / 1594 ms | 851 ms / 2522 ms (the slow query is chat model time) |

How to read the recall numbers:
- Real queries (recall 1.000) are the ones the app will see. Only 18 real chunks exist, so this says the index does not break the small eval set; it does not prove recall at real scale.
- Random queries (recall 0.156) are a worst case. Random 1024-dimension vectors are almost equally far from each other, so an approximate graph index has no real neighbourhood to follow. This does not predict recall on real text embeddings. Re-measure recall when the table holds a few thousand real chunks.

## Consequences
- Similarity search no longer scans the whole table, so query time grows much more slowly with the number of chunks.
- Results are approximate. Recall must stay close to 1.0; re-check it when the data or the parameters change. Raising `hnsw.ef_search` trades speed for recall.
- Inserts are slower and the index uses disk and memory. The build time and size are recorded above.
- A filter in the same query (per-user document ownership, added in [ADR-0009](0009-document-ownership.md)) is applied after the index returns candidates. A selective filter can then return fewer than 5 rows. pgvector 0.8+ has `hnsw.iterative_scan` for this; check it now that ownership exists, with several users.
- The synthetic chunks are for measurement only. Remove them with `scripts/sql/cleanup-synthetic.sql`.
- The index is not in the Prisma contract yet (see the open item above), so a new database has no index until `scripts/sql/hnsw-index.sql` is run.
