# Database

The service uses two PostgreSQL databases, each with its own Prisma config and migrations.

| Database | Env var | Prisma config | Contract | Migrations |
| -------- | ------- | ------------- | -------- | ---------- |
| Users | USERS_DATABASE_URL | prisma.users.config.ts | prisma/users/contract.prisma | prisma/users/migrations |
| Docs | DOCS_DATABASE_URL | prisma.docs.config.ts | prisma/docs/contract.prisma | prisma/docs/migrations |

The docs database loads the pgvector extension (`@prisma/orm-extension-pgvector`).

## Models
```mermaid
erDiagram
  USER {
    int id PK
    string email UK
    string password "bcrypt hash"
    string name "nullable"
    datetime createdAt
    datetime updatedAt
  }
  DOCUMENT {
    int id PK
    int userId "User.id (users DB), indexed, no FK"
    string content
    string source "nullable, stable key"
    vector1024 embedding "nullable, legacy, not written"
    datetime createdAt
  }
  CHUNK {
    int id PK
    int documentId FK "Document.id, ON DELETE CASCADE"
    int userId "copy of Document.userId, indexed"
    int chunkIndex "0-based position"
    string content
    string source "copy of Document.source"
    vector1024 embedding
    datetime createdAt
  }
  DOCUMENT ||--o{ CHUNK : "split into"
```
`USER` lives in the users database; `DOCUMENT` and `CHUNK` in the docs database. Each document belongs to the user who ingested it (`userId`, see [ADR-0009](adr/0009-document-ownership.md)). Because the tables are in different databases, there is no foreign key to `USER`.

`CHUNK` is the table that retrieval searches (see [ADR-0007](adr/0007-document-chunking.md)). `CHUNK.documentId` has a foreign key to `DOCUMENT.id` with `ON DELETE CASCADE`, so deleting a document deletes its chunks. A document and its chunks are inserted in one transaction.

## Migrations
Commands (from `package.json`; each runs for both databases):

| Command | What it does |
| ------- | ------------ |
| `yarn contract:emit` | Generate the Prisma contracts from `contract.prisma` |
| `yarn db:init` | First-time setup of both databases |
| `yarn db:update` | Apply migrations |
| `yarn db:verify` | Check the databases match the contracts |

The HNSW index is not part of these migrations (see "Vector index" below). **`yarn db:update` drops `Chunk_embedding_hnsw_idx`** whenever it plans changes to `Chunk` (seen on 2026-12-01: "Drop index Chunk_embedding_hnsw_idx"), because the index is not in the contract. Run `scripts/sql/hnsw-index.sql` again after every `db:update`. Run `yarn db:verify` after creating it and check that it does not report the index as drift.

### Migration status
Checked on 2026-12-01 against `prisma/docs/`:

| Step | State |
| ---- | ----- |
| `20261117T1924_init`, `20261117T2105_change_embedding_dim` | present in `migrations/app/` |
| Chunking (`Chunk` table, `Document.source`) | snapshot `ec1a904d…` (current `refs/db.json` head) contains it, but there is **no migration folder** for it in `migrations/app/` |
| Ownership (`userId`, `Chunk.documentId` foreign key) | in `contract.prisma`, **not** in any snapshot or migration (contract hash `04e68aae…` differs from the head) |

On 2026-12-01 the local docs database was brought up to the contract with `yarn db:update` (marker `04e68aae…`, `db:verify` passes), but the repo still has no migration folder for these changes, so a fresh database built only from the files in the repo will not get the ownership columns. `prisma migration plan --from` takes a hash, hash prefix, ref name or migration directory name, not a file path (for example `--from 20261117T2105_change_embedding_dim`). Before relying on `yarn db:update` on a new database, run the steps in the two sections below (`migration plan`, review, `db:update`, `db:verify`) and commit the generated folders.

### Chunking migration (2026-11-30)
Adds `Document.source` and the `Chunk` table. After changing `prisma/docs/contract.prisma`:
1. `yarn contract:emit`
2. Create the docs migration the same way as `20261117T2105_change_embedding_dim`.
3. `yarn db:update`, then `yarn db:verify`.
4. Re-ingest all documents. Old documents have no chunks and are not retrieved.

### Ownership + foreign-key migration (2026-12-01)
Adds `userId` to `Document` and `Chunk`, and the `Chunk.documentId` foreign key ([ADR-0009](adr/0009-document-ownership.md)). The new columns are NOT NULL and old rows have no owner, so the docs tables are emptied first:
1. `docker exec -i ai-phase1-analytics-postgres psql -U postgres -d analytics_db < scripts/sql/reset-docs-before-ownership.sql`
2. `yarn contract:emit`
3. `npx prisma migration plan --config prisma.docs.config.ts`, review the generated migration (it should add two columns, two indexes and one foreign key)
4. `yarn db:update`, then `yarn db:verify`
5. `TOKEN=$TOKEN yarn seed` to ingest the eval documents again (they now belong to the user of `TOKEN`)

## Vector index
| Index | Table / column | Type | Operator class | Parameters | Created by |
| ----- | -------------- | ---- | -------------- | ---------- | ---------- |
| `Chunk_embedding_hnsw_idx` | `Chunk.embedding` | HNSW | `vector_cosine_ops` (`<=>`) | `m = 16`, `ef_construction = 64` | `scripts/sql/hnsw-index.sql` |

Before ADR-0008 there was no vector index, so every query was a sequential scan. The index is created with SQL, not from the Prisma contract (see [ADR-0008](adr/0008-hnsw-index.md)). On a new database, run the script after `yarn db:update`:
```bash
docker exec -i ai-phase1-analytics-postgres psql -U postgres -d analytics_db < scripts/sql/hnsw-index.sql
```
Check that it exists:
```bash
docker exec -it ai-phase1-analytics-postgres psql -U postgres -d analytics_db -c '\di "Chunk_embedding_hnsw_idx"'
```

`Document.embedding` has no index; it is no longer used for search.
