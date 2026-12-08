# nest-rag-service

NestJS Retrieval-Augmented Generation (RAG) service with Prisma, PostgreSQL + pgvector,
local embeddings, streaming answers and JWT authentication.

![License](https://img.shields.io/badge/license-MIT-blue.svg)

## Overview

Ingest text documents, split them into chunks, embed the chunks with a local model, and answer questions using the most similar chunks as context. Answers come as one JSON response or as a Server-Sent Events stream. Every change is checked with an evaluation set and a cost and latency baseline.

## Features

- Document ingestion with sentence-aware chunking ([ADR-0007](docs/adr/0007-document-chunking.md))
- Similarity search with pgvector (cosine distance), an HNSW index ([ADR-0008](docs/adr/0008-hnsw-index.md)) and a distance threshold, so unrelated questions make no LLM call ([ADR-0006](docs/adr/0006-similarity-threshold.md))
- Streaming answers over SSE, with token usage and latency in the final event ([ADR-0005](docs/adr/0005-sse-streaming.md))
- Local embedding model, any OpenAI-compatible chat provider (Groq by default)
- JWT authentication on all AI endpoints; documents are private to the user who ingested them ([ADR-0009](docs/adr/0009-document-ownership.md))
- Document and chunks stored in one transaction, chunks cascade-deleted with their document
- Timeouts and retries on embedding and chat calls; provider outages return `503` instead of `500`
- Request bodies validated with class-validator
- 20-question evaluation set, cost/latency baseline (`yarn baseline`), and soak helper (`yarn soak`) for sustained P95 + memory checks
- **Phase 2 agent**: tool-using ReAct agent (`POST /agent/ask`) with `search_documents`, `list_documents`, `get_document`, hard step/token/time limits, graceful tool timeouts
- **Phase 2 queue/tracing (skeleton)**: BullMQ + Redis (`QueueModule`), OpenTelemetry spans on agent/LLM/tools (`src/telemetry/tracing.ts`); see [phase2-progress](docs/phase2-progress.md)
- Rate limiting (`@nestjs/throttler`) on `/ai/*` and `/agent/*`
- Redis in Docker Compose (ready for BullMQ job queues)

## Results

Chunking run (2026-11-30, run history and details in [benchmarks](docs/benchmarks.md)):

| Metric | Value |
| ------ | ----- |
| Evaluation | 20/20 (15/15 on-topic, 5/5 off-topic rejected) |
| Retrieval hit | 15/15 |
| Stream latency P50 / P95 | 1043 ms / 1520 ms |
| Average cost per query | about 0.000098 USD |
| Top-5 vector query, 20,018 chunks | 66 ms without index, 1.9 ms with HNSW |

Small test set, local machine, one request at a time. The HNSW row was measured with synthetic data added to the real chunks; the eval scored 19/20 after the index was added because of a scorer bug (non-breaking hyphen), fixed afterwards. See [benchmarks](docs/benchmarks.md#vector-index-hnsw).

## Architecture

```mermaid
flowchart LR
  Client -->|JWT| API[NestJS API]
  API -->|chunks, questions| Embed[Local embedding model]
  API -->|vector search| DB[(PostgreSQL + pgvector)]
  API -->|context + question| LLM[Chat model]
```

Details: [docs/architecture.md](docs/architecture.md) | Phase 1 Sign-off: [docs/phase1-signoff.md](docs/phase1-signoff.md)

## Tech stack

- NestJS (TypeScript, ESM)
- Prisma 8 with two PostgreSQL databases (users, and docs with pgvector)
- Local embedding model: deepvk/USER-bge-m3 (1024 dimensions), OpenAI-compatible server
- Chat: any OpenAI-compatible provider (Groq by default, `openai/gpt-oss-120b`)
- JWT authentication (Passport), class-validator
- NestJS Observe for traces, errors and logs (optional)
- Vitest, oxlint, Prettier, Docker Compose

## Quick start

```bash
cp .env.example .env        # fill in JWT_SECRET and CHAT_API_KEY, see docs/configuration.md
docker compose up -d        # start both PostgreSQL + pgvector databases and Redis
yarn install
yarn contract:emit          # generate Prisma contracts
yarn db:update              # apply migrations to both databases
# upgrading an existing docs DB to per-user documents? see docs/database.md (ownership migration)
# recommended: HNSW vector index (not part of the migrations, see docs/database.md)
docker exec -i ai-phase1-analytics-postgres psql -U postgres -d analytics_db < scripts/sql/hnsw-index.sql
yarn start:dev              # http://localhost:8080
```

The embedding server must be running at `EMBEDDING_BASE_URL` (default `http://localhost:8091/v1`). The app does not start if `JWT_SECRET` or `CHAT_API_KEY` is missing. The NestJS Observe keys are optional (telemetry is off without them). More on running and troubleshooting: [docs/operations.md](docs/operations.md).

## API overview

| Method | Endpoint | Auth | Description |
| ------ | -------- | ---- | ----------- |
| GET | `/health` | none | Liveness check |
| POST | `/user/register` | none | Register a user (`email`, `password` of 8 to 72 characters, optional `name`) |
| POST | `/user/login` | none | Log in, returns `access_token` (valid 1 day) |
| POST | `/ai/documents` | JWT | Ingest a document for the signed-in user (chunk, embed, store). Body: `content`, optional `source` |
| POST | `/ai/ask` | JWT | Ask a question, full answer in one JSON response |
| POST | `/ai/ask/stream` | JWT | Ask a question, answer streamed over SSE |
| POST | `/agent/ask` | JWT | Tool-using agent (ReAct loop). Returns answer + steps + limits metadata |

The other `/user` routes (create, list, get, update, delete) also need a JWT; see [docs/architecture.md](docs/architecture.md). Interactive docs (Swagger): `http://localhost:8080/api`

Example:
```bash
curl -N -X POST http://localhost:8080/ai/ask/stream \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"question":"How many days do I have to get a refund?"}'
```

## Testing and evaluation

```bash
yarn test                         # unit tests (chunker, DTO validation), no external services
yarn test:e2e                     # HTTP-layer tests with a mocked AiService, no external services
TOKEN=$TOKEN yarn seed            # ingest the eval documents
TOKEN=$TOKEN yarn eval            # answer-quality evaluation (needs the running API)
TOKEN=$TOKEN IN_PRICE_PER_M=0.15 OUT_PRICE_PER_M=0.60 yarn baseline   # short cost + latency baseline
TOKEN=$TOKEN IN_PRICE_PER_M=0.15 OUT_PRICE_PER_M=0.60 yarn soak       # sustained load; P50/P95/cost + memory checklist
```

Documented P50/P95 latency and per-query cost: [docs/benchmarks.md](docs/benchmarks.md).  
Step-by-step local run: [docs/local-testing.md](docs/local-testing.md).  
Soak / memory-leak procedure: [docs/testing.md](docs/testing.md#soak-test-memory-p95-cost) and [docs/operations.md](docs/operations.md).

See [docs/testing.md](docs/testing.md).

## Documentation

- [Architecture](docs/architecture.md)
- [Configuration](docs/configuration.md)
- [Database](docs/database.md)
- [Local testing guide](docs/local-testing.md)
- [Two-week soak setup](docs/soak-2week.md)
- [Phase 2 plan](docs/phase2-plan.md)
- [Testing and evaluation](docs/testing.md)
- [Benchmarks](docs/benchmarks.md)
- [Operations](docs/operations.md)
- [Roadmap and status](docs/roadmap.md)
- Architecture decisions ([docs/adr/](docs/adr/)): [ADR-0001 pgvector](docs/adr/0001-use-pgvector.md), [0002 local embeddings](docs/adr/0002-local-embeddings.md), [0003 separate Prisma schemas](docs/adr/0003-separate-prisma-schemas.md), [0004 JWT authentication](docs/adr/0004-jwt-authentication.md), [0005 SSE streaming](docs/adr/0005-sse-streaming.md), [0006 similarity threshold](docs/adr/0006-similarity-threshold.md), [0007 document chunking](docs/adr/0007-document-chunking.md), [0008 HNSW index](docs/adr/0008-hnsw-index.md), [0009 document ownership](docs/adr/0009-document-ownership.md)

## Roadmap

Plan: 12-month AI Systems Engineer roadmap. This repository is **Phase 1** (AI backend integration). Full status, gaps and next steps: [docs/roadmap.md](docs/roadmap.md). Next: Phase 2, see [docs/phase2-plan.md](docs/phase2-plan.md).

- [x] RAG Q&A with pgvector
- [x] SSE streaming
- [x] Cost and latency baseline
- [x] Similarity threshold
- [x] Evaluation set (20 questions)
- [x] Document chunking
- [x] Vector index (HNSW)
- [x] Request validation, health endpoint, required `JWT_SECRET`
- [x] Document ownership per user
- [x] Transaction for document + chunk inserts, and a foreign key from `Chunk` to `Document`
- [x] Timeouts, retries and 503 on provider failures
- [x] Soak tooling + documented P95 latency and per-query cost ([docs/benchmarks.md](docs/benchmarks.md))
- [x] Docs-DB migrations for chunking and ownership ([docs/database.md](docs/database.md#migration-status))
- [ ] Two-week soak run in a test environment (RSS before/after + `soak-summary.md`)
- [ ] Roles on `/user`, rate limiting, multi-user retrieval check ([docs/roadmap.md](docs/roadmap.md#open-items-before-phase-1-is-fully-closed))
- [x] Phase 2 (partial): agent tools + loop done; BullMQ + OTEL skeletons; agent eval cases — details in [docs/phase2-progress.md](docs/phase2-progress.md)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
