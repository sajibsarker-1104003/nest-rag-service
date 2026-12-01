-- Run ONCE before applying the ownership + foreign-key migration (ADR-0009).
--
-- Why: the migration adds NOT NULL "userId" columns and a foreign key from
-- "Chunk"."documentId" to "Document"."id". Existing rows have no owner, and
-- synthetic chunks from the old scale-seed.sql point at documentId = 0, so the
-- migration would fail on them.
--
-- This deletes ALL documents and chunks in the docs database. It is meant for the
-- dev/test database, where the data comes from `yarn seed`. Re-seed afterwards.
-- TRUNCATE keeps the HNSW index, but the `prisma db update` that follows DROPS it
-- (it is not in the contract). Run scripts/sql/hnsw-index.sql again afterwards.
TRUNCATE "Chunk", "Document" RESTART IDENTITY;
SELECT (SELECT count(*) FROM "Document") AS documents, (SELECT count(*) FROM "Chunk") AS chunks;
