# Architecture

## Components
- **NestJS API**: HTTP layer, JWT auth, request validation (DTOs)
- **ValidationPipe** (`src/common/validation-pipe.ts`): global, runs the class-validator rules of every DTO
- **UserService**: register, login (bcrypt + JWT), user CRUD (users DB)
- **AiService**: chunking, embedding, ingestion, retrieval, answer generation, and streamed answers (docs DB)
- **Chunker** (`src/ai/chunker.ts`): sentence-aware splitting of documents into chunks, see [ADR-0007](adr/0007-document-chunking.md)
- **Embedding server (local)**: OpenAI-compatible, model `deepvk/USER-bge-m3`, 1024 dimensions
- **Chat provider**: OpenAI-compatible (Groq by default), model `openai/gpt-oss-120b` (set via `CHAT_MODEL`)
- **PostgreSQL**: users DB, and docs DB with pgvector

## HTTP endpoints
| Method | Path | Auth | Description |
| ------ | ---- | ---- | ----------- |
| POST | `/ai/documents` | JWT | Ingest a document (chunk, embed and store) |
| POST | `/ai/ask` | JWT | Ask a question, full answer in one JSON response |
| POST | `/ai/ask/stream` | JWT | Ask a question, answer streamed over SSE |
| GET | `/health` | none | Liveness check, returns `{ "status": "ok" }` (no database or model call) |

Auth and user endpoints:

| Method | Path | Auth | Description |
| ------ | ---- | ---- | ----------- |
| POST | `/user/register` | none | Register. Body: `email`, `password` (8 to 72 characters), optional `name` |
| POST | `/user/login` | none | Returns `{ access_token, user }`. The token is valid for 1 day |
| POST | `/user` | JWT | Create a user (same as register) |
| GET | `/user` | JWT | List users |
| GET | `/user/:id` | JWT | Get one user |
| PATCH | `/user/:id` | JWT | Update `name`, `email` or `password` |
| DELETE | `/user/:id` | JWT | Delete a user |

Request bodies are validated by a global `ValidationPipe` (`transform: true`, `whitelist: true`, so unknown properties are dropped). `question` (max 1000 characters) and `content` (max 20000 characters) must be non-empty strings after trimming. `source` is optional (max 100 characters; letters, digits, `.`, `_`, `-`). Invalid input returns `400` with a list of messages, also for the stream endpoint (it happens before the stream starts).

## Ingestion flow
```mermaid
sequenceDiagram
  participant C as Client
  participant A as AiService
  participant E as Local embeddings
  participant D as Docs DB (pgvector)
  C->>A: ingest(content, source?)
  A->>A: chunkText(content) -> N chunks
  A->>E: embed all N chunks (one request)
  E-->>A: N vectors (1024-dim)
  A->>A: verify count == N and dimension == 1024
  A->>D: insert Document(content, source)
  loop each chunk
    A->>D: insert Chunk(documentId, chunkIndex, content, source, embedding)
  end
  A-->>C: { id, source, chunks: N }
```
Embedding happens before any insert, so an embedding failure leaves nothing in the database. The inserts are not yet in one transaction (see [ADR-0007](adr/0007-document-chunking.md)).

## Query flow
```mermaid
sequenceDiagram
  participant C as Client
  participant A as AiService
  participant E as Local embeddings
  participant D as Docs DB (pgvector)
  participant L as Chat model
  C->>A: ask(question)
  A->>E: embed(question)
  E-->>A: query vector
  A->>D: top 5 chunks by cosine distance (ascending)
  D-->>A: matches (chunk id, documentId, chunkIndex, source, content, distance)
  A->>A: drop matches with distance > RAG_MAX_DISTANCE
  alt no match left
    A-->>C: { answer: "No relevant documents found.", sources: [] }
  else
    A->>L: system prompt + context + question
    L-->>A: answer
    A-->>C: { answer, sources: [{ id, chunkId, chunkIndex, source, distance }] }
  end
```
The system prompt tells the model to answer only from the provided context and to say it does not know otherwise. See [ADR-0006](adr/0006-similarity-threshold.md) for the distance filter.

## Streaming query flow (SSE)
`POST /ai/ask/stream` runs the same retrieval, then streams the answer as Server-Sent Events. See [ADR-0005](adr/0005-sse-streaming.md).

```mermaid
sequenceDiagram
  participant C as Client
  participant K as AiController
  participant A as AiService
  participant D as Docs DB (pgvector)
  participant L as Chat model
  C->>K: POST /ai/ask/stream (JWT)
  K->>K: JwtAuthGuard and body validation (401/400 before any stream starts)
  K->>A: askStream(question, abortSignal)
  A->>D: top 5 chunks by cosine distance, filtered by RAG_MAX_DISTANCE
  D-->>A: matches
  A-->>C: event: sources
  alt matches found
    A->>L: chat completion (stream: true, include_usage)
    loop each chunk
      L-->>A: delta
      A-->>C: event: token
    end
  else no match
    A-->>C: event: token (No relevant documents found.)
  end
  A-->>C: event: done (model, tokens, ttftMs, latencyMs)
  Note over C,L: Client disconnect aborts the upstream LLM request
```

### SSE events
| Event | Data |
| ----- | ---- |
| `sources` | `[{ id, chunkId, chunkIndex, source, distance }]`, sent before the first token (empty if nothing matched). `id` is the document id |
| `token` | JSON string with the next piece of the answer |
| `done` | `{ model, promptTokens, completionTokens, ttftMs, latencyMs }`. The token fields are missing when no chat call was made |
| `error` | `{ message }`, sent if the stream fails after it has started |

Errors raised before the stream starts (missing or invalid JWT, validation) are normal HTTP error responses, not SSE events.

## Retrieval parameters
| Parameter | Value |
| --------- | ----- |
| Chunking | sentence-aware, max 500 characters (`RAG_CHUNK_SIZE`), 1 sentence overlap (`RAG_CHUNK_OVERLAP`) |
| Unit of retrieval | chunk |
| Embedding model / dimensions | deepvk/USER-bge-m3 / 1024 |
| Similarity metric | cosine distance (`<=>`) |
| top-k | 5 |
| Similarity threshold | cosine distance <= 0.45 (`RAG_MAX_DISTANCE`) |

## Measured behavior
From the baseline runs (10 questions, see [benchmarks](benchmarks.md)):
- After chunking (12 eval documents, 18 chunks): P50 1043 ms, P95 1520 ms, average cost about 0.000098 USD per query. Eval: 20/20.
- Before chunking (small manual document set): P50 813 ms, P95 1285 ms, average cost about 0.000073 USD per query.
- On-topic questions had a top distance of 0.23 to 0.41. All 4 off-topic questions were filtered out and did not call the chat model.
- `openai/gpt-oss-120b` is a reasoning model, so `completionTokens` is larger than the visible answer (hidden reasoning is counted in output cost).
- Time to first token is close to total latency, because it includes embedding, the DB search and the model's reasoning time before the first token.

## Known limitations
- Document and chunk inserts are not in one transaction, and `Chunk.documentId` has no foreign key yet (see [ADR-0007](adr/0007-document-chunking.md)).
- Several chunks of one document can be returned and sent as context; there is no deduplication.
- Documents ingested before chunking have no chunks and must be re-ingested.
- The distance threshold was chosen from a small test set. The highest on-topic distance seen (0.411) is close to the limit (0.45), so a rephrased question may be filtered by mistake. It has to be re-tuned when the embedding model or the documents change.
- The distance filter runs in application code after the top-5 query, not in SQL.
- The HNSW index is created with SQL (`scripts/sql/hnsw-index.sql`), not by a Prisma migration, so a fresh database has no index until the script is run (see [database](database.md) and [ADR-0008](adr/0008-hnsw-index.md)).
- Documents have no owner, so all authenticated users share one document pool.
- Any authenticated user can list, update and delete any user. There are no roles or ownership checks on `/user`.
- `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` are required at startup (`app.module.ts` uses `getOrThrow`), so the app cannot run without a NestJS Observe link.
- There is no rate limiting on the AI endpoints, so one user can spend the chat provider budget.
- Swagger UI shows a streamed response only after it finishes. Use `curl -N` to see tokens arrive.
