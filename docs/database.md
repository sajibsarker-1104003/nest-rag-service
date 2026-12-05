# Database

Two PostgreSQL databases, two Prisma contracts ([ADR-0003](adr/0003-separate-prisma-schemas.md)).

| Database | Compose service (host port) | Contract | Config | Holds |
| -------- | --------------------------- | -------- | ------ | ----- |
| `ai_phase1` (users) | `postgres` (5432) | `prisma/users/contract.prisma` | `prisma.users.config.ts` | `User` |
| `analytics_db` (docs) | `analytics-postgres` (5433) | `prisma/docs/contract.prisma` | `prisma.docs.config.ts` | `Document`, `Chunk` (pgvector) |

## Tables
| Table | Key columns | Notes |
| ----- | ----------- | ----- |
| `User` | `id`, `email` (unique), `password` (bcrypt hash), `name`, `createdAt`, `updatedAt` | Users DB |
| `Document` | `id`, `userId`, `content`, `source`, `embedding` (legacy, not written), `createdAt` | `userId` has no foreign key: it points to another database ([ADR-0009](adr/0009-document-ownership.md)) |
| `Chunk` | `id`, `documentId` (FK, `ON DELETE CASCADE`), `userId`, `chunkIndex`, `content`, `source`, `embedding vector(1024)`, `createdAt` | Retrieval searches this table ([ADR-0007](adr/0007-document-chunking.md)). `userId` and `source` are copies so search needs no join |

## Commands
```bash
yarn contract:emit   # regenerate the typed contracts from the .prisma files
yarn db:update       # apply migrations to both databases
yarn db:verify       # check that both databases match the contracts
```

## Migration status
The docs-DB migration `prisma/docs/migrations/app/20261201T1557_chunking_and_ownership/` is in the repository. It creates `Chunk`, adds `Document.source` and `userId` columns, and adds the foreign key from `Chunk` to `Document`. The docs DB migrations are now: `init`, `change_embedding_dim`, `chunking_and_ownership` (plus the `pgvector` extension migrations).

Check on a new machine: `yarn contract:emit && yarn db:update && yarn db:verify`. `db:verify` must report no drift.

### Upgrading an old docs DB (before ownership)
Old rows have no owner and the migration adds NOT NULL columns. On a dev/test database:
```bash
docker exec -i ai-phase1-analytics-postgres psql -U postgres -d analytics_db < scripts/sql/reset-docs-before-ownership.sql   # deletes ALL documents and chunks
yarn db:update
docker exec -i ai-phase1-analytics-postgres psql -U postgres -d analytics_db < scripts/sql/hnsw-index.sql
TOKEN=$TOKEN yarn seed
```
With real data you would need a backfill step instead of the reset.

## HNSW index (not a migration)
The vector index lives in `scripts/sql/hnsw-index.sql`, not in the contract ([ADR-0008](adr/0008-hnsw-index.md)). `yarn db:update` can drop it because it is not in the contract, so run the script again after every `db:update`. Check it:
```bash
docker exec -it ai-phase1-analytics-postgres psql -U postgres -d analytics_db -c '\di+ "Chunk_embedding_hnsw_idx"'
```
Known limit: the index finds the nearest chunks of all users first and the `userId` filter runs afterwards (see [ADR-0009](adr/0009-document-ownership.md)). Test with several users before the service has many of them.

## Reset everything (dev only)
```bash
docker compose down -v && docker compose up -d
yarn db:update && docker exec -i ai-phase1-analytics-postgres psql -U postgres -d analytics_db < scripts/sql/hnsw-index.sql
```
