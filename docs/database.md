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

`CHUNK` is the table that retrieval searches (see [ADR-0007](0007-document-chunking.md)). The `DOCUMENT ||--o{ CHUNK` link is logical only: there is no foreign key yet, so deleting a document leaves its chunks behind.

## Migrations
TODO: add the exact commands (check the scripts in package.json).

### Chunking migration (2026-11-30)
Adds `Document.source` and the `Chunk` table. After changing `prisma/docs/contract.prisma`:
1. `yarn contract:emit`
2. Create the docs migration the same way as `20261117T2105_change_embedding_dim`.
3. `yarn db:update`, then `yarn db:verify`.
4. Re-ingest all documents. Old documents have no chunks and are not retrieved.

## Vector index
TODO: confirm whether an HNSW/IVFFlat index exists in the docs migrations. If not, similarity search is a sequential scan.
