# ADR-0007: Split documents into chunks before embedding

- Status: Accepted
- Date: 2026-11-30

## Context
Each document was stored as one vector. Short documents (about 120-140 characters) worked well, but long ones did not. In the `before-chunking` evaluation (see [benchmarks](../benchmarks.md)), question q13 ("Which products cannot be shipped internationally?") failed. Its answer is one sentence in the middle of an 830-character shipping guide. The whole-document vector was too far from the question (over the 0.45 threshold), so no source was retrieved and the service answered `No relevant documents found.`

One vector for a long text averages many topics together, so a question about one detail matches it weakly. Long documents can also go over the embedding model's input limit, and they send a lot of unrelated text to the chat model as context.

The same run also showed that the retrieval metric was wrong: `Retrieval hit` compared expected database ids (1-12) with real ids, which depend on what was inserted before. Every on-topic case counted as a retrieval miss even when the answer was right.

## Decision
- Add a `Chunk` table in the docs database: `documentId`, `chunkIndex`, `content`, `source`, `embedding vector(1024)`. Retrieval searches chunks, not documents.
- Chunking is sentence-aware (`src/ai/chunker.ts`):
  - Text up to `RAG_CHUNK_SIZE` characters (default 500) stays one chunk.
  - Longer text is split into sentences, which are packed into chunks of at most `RAG_CHUNK_SIZE` characters.
  - The last `RAG_CHUNK_OVERLAP` sentences (default 1) are repeated at the start of the next chunk, so a fact on a boundary is not cut off from its context.
  - A single sentence longer than the limit is split on word boundaries.
- All chunks of a document are embedded in one request to the embedding server, before anything is written to the database.
- Add an optional `source` key to `POST /ai/documents` (for example `refund-policy`). It is stored on the document and copied to each chunk, so retrieval needs no join.
- `sources` in responses now carries `{ id, chunkId, chunkIndex, source, distance }`. `id` is still the document id, so existing clients keep working.
- The evaluation dataset uses `expectedSources` (document keys) instead of `expectedDocIds`. `scripts/seed.ts` sends each document's key as `source`.

## Consequences
- Measured on 2026-11-30 (see [benchmarks](../benchmarks.md)): eval went from 19/20 to 20/20, q13 now passes, retrieval hit is 15/15, and all off-topic questions are still rejected. In the stream baseline the average cost rose from 0.000073 to 0.000098 USD per query, partly because the document set was larger.
- A question about one detail of a long document matches the chunk that holds it, not an average of the whole text.
- The prompt contains only the relevant chunks, not whole long documents.
- Retrieval results can be checked by stable keys, so the eval no longer depends on database ids.
- Several chunks of the same document can appear in `sources`. They are all sent as context. Deduplication or merging neighbouring chunks is possible later.
- Overlap stores some sentences twice. For the eval set this is 3 extra sentences per long document.
- `Document.embedding` is no longer written. Documents ingested before this change have no chunks and are not found until they are re-ingested.
- ~~The document and its chunks are inserted one by one, not in a transaction.~~ Done on 2026-12-01: the inserts run in one `db.transaction(...)`, so a failure leaves nothing behind ([ADR-0009](0009-document-ownership.md)).
- ~~There is no foreign key from `Chunk.documentId` to `Document.id` yet.~~ Done on 2026-12-01: foreign key with `ON DELETE CASCADE` ([ADR-0009](0009-document-ownership.md)).
- Character-based size is an approximation of tokens. 500 characters is about 100-130 tokens, far below the embedding model's limit.
- The chunk size, the overlap and the distance threshold depend on each other. Re-run the eval after changing any of them.
