-- Remove the synthetic chunks added by scale-seed.sql.
DELETE FROM "Chunk" WHERE source = 'synthetic';
ANALYZE "Chunk";
SELECT count(*) AS chunks_left FROM "Chunk";
