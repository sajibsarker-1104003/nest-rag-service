-- Remove the synthetic data added by scale-seed.sql.
-- Deleting the Document cascades to its chunks (foreign key, ADR-0007).
DELETE FROM "Document" WHERE source = 'synthetic';
-- Rows from before the foreign key existed (documentId = 0, no Document row).
DELETE FROM "Chunk" WHERE source = 'synthetic';
ANALYZE "Chunk";
SELECT count(*) AS chunks_left FROM "Chunk";
