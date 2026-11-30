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
    string content
    string source "nullable, stable key"
    vector1024 embedding "nullable, legacy, not written"
    datetime createdAt
  }
  CHUNK {
    int id PK
    int documentId "Document.id, no FK yet"
    int chunkIndex "0-based position"
    string content
    string source "copy of Document.source"
    vector1024 embedding
    datetime createdAt
  }
  DOCUMENT ||--o{ CHUNK : "split into"
```
`USER` lives in the users database; `DOCUMENT` and `CHUNK` in the docs database. Users and documents are not linked.

`CHUNK` is the table that retrieval searches (see [ADR-0007](adr/0007-document-chunking.md)). The `DOCUMENT ||--o{ CHUNK` link is logical only: there is no foreign key yet, so deleting a document leaves its chunks behind.

## Migrations
Commands (from `package.json`; each runs for both databases):

| Command | What it does |
| ------- | ------------ |
| `yarn contract:emit` | Generate the Prisma contracts from `contract.prisma` |
| `yarn db:init` | First-time setup of both databases |
| `yarn db:update` | Apply migrations |
| `yarn db:verify` | Check the databases match the contracts |

The HNSW index is not part of these migrations (see "Vector index" below). Run `yarn db:verify` after creating it and check that it does not report the index as drift.

### Chunking migration (2026-11-30)
Adds `Document.source` and the `Chunk` table. After changing `prisma/docs/contract.prisma`:
1. `yarn contract:emit`
2. Create the docs migration the same way as `20261117T2105_change_embedding_dim`.
3. `yarn db:update`, then `yarn db:verify`.
4. Re-ingest all documents. Old documents have no chunks and are not retrieved.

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
