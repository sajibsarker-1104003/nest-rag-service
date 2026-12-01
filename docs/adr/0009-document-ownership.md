# ADR-0009: Documents belong to the user who ingested them

- Status: Accepted
- Date: 2026-12-01

## Context
Before this change every signed-in user searched every document. A question from user A could be answered from a document user B uploaded, and B's text appeared in A's `sources`. That is a data leak as soon as there is more than one user.

Users live in the users database and documents in the docs database ([ADR-0003](0003-separate-prisma-schemas.md)), so a foreign key from `Document` to `User` is not possible.

## Decision
- Add `userId Int` (NOT NULL) to `Document` and to `Chunk`. The value is `User.id` from the users database, taken from the JWT (`req.user.id`, set by `JwtStrategy`). The client never sends it.
- `Chunk.userId` is a copy of `Document.userId`, like `Chunk.source`, so retrieval filters with `WHERE "userId" = $1` and needs no join.
- Both columns have a B-tree index (`@@index([userId])`).
- `ingest`, `ask` and `askStream` take the user id as their first argument. Retrieval only returns the caller's chunks.
- In the same migration, `Chunk.documentId` gets a foreign key to `Document.id` with `ON DELETE CASCADE`, and the document + chunk inserts run in one transaction ([ADR-0007](0007-document-chunking.md) follow-ups).

## Consequences
- A user cannot retrieve or see another user's documents. Covered by the e2e test that checks the controller passes the JWT user id to `AiService`.
- Existing rows have no owner. The migration is applied to an empty docs table: run `scripts/sql/reset-docs-before-ownership.sql`, migrate, then `yarn seed` again (see [database](../database.md)). There is no production data yet; if there were, a backfill step would be needed instead.
- Deleting a user does not delete their documents (different database). A cleanup job or an event from `UserService.remove` is needed later.
- **HNSW and filtering:** the HNSW index finds the nearest `hnsw.ef_search` (default 40) chunks across *all* users first, and the `userId` filter runs after that. With many users, a user with few documents can get fewer than 5 matches, or none, even though matching chunks exist. With the current data (one test user) this has no effect. When it matters: enable pgvector's iterative scans (`SET hnsw.iterative_scan = relaxed_order`, pgvector 0.8+), raise `hnsw.ef_search`, or partition by user. Re-run `yarn eval` and the recall check in `scripts/sql/recall-check.sql` with several users before deciding.
- `scripts/sql/scale-seed.sql` now creates one synthetic `Document` owned by `:uid` and attaches the synthetic chunks to it, so the foreign key holds. `cleanup-synthetic.sql` deletes that document and the chunks go with it.
