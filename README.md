# nest-rag-service

NestJS Retrieval-Augmented Generation (RAG) service with Prisma, PostgreSQL + pgvector,
local embeddings, streaming answers and JWT authentication.

![License](https://img.shields.io/badge/license-MIT-blue.svg)

## Overview

Ingest text documents, split them into chunks, embed the chunks with a local model, and answer questions using the most similar chunks as context. Answers come as one JSON response or as a Server-Sent Events stream. Every change is checked with an evaluation set and a cost and latency baseline.

## Features

- Document ingestion with sentence-aware chunking ([ADR-0007](docs/0007-document-chunking.md))
- Similarity search with pgvector (cosine distance) and a distance threshold, so unrelated questions make no LLM call ([ADR-0006](docs/0006-similarity-threshold.md))
- Streaming answers over SSE, with token usage and latency in the final event ([ADR-0005](docs/0005-sse-streaming.md))
- Local embedding model, any OpenAI-compatible chat provider (Groq by default)
- JWT authentication on all AI endpoints
- 20-question evaluation set and a cost and latency baseline script

## Results

Latest run (2026-11-30, details in [benchmarks](docs/benchmarks.md)):

| Metric | Value |
| ------ | ----- |
| Evaluation | 20/20 (15/15 on-topic, 5/5 off-topic rejected) |
| Retrieval hit | 15/15 |
| Stream latency P50 / P95 | 1043 ms / 1520 ms |
| Average cost per query | about 0.000098 USD |

Small test set, local machine, one request at a time.

## Architecture

```mermaid
flowchart LR
  Client -->|JWT| API[NestJS API]
  API -->|chunks, questions| Embed[Local embedding model]
  API -->|vector search| DB[(PostgreSQL + pgvector)]
  API -->|context + question| LLM[Chat model]
```

Details: [docs/architecture.md](docs/architecture.md)

## Tech stack

- NestJS (TypeScript, ESM)
- Prisma 8 with two PostgreSQL databases (users, and docs with pgvector)
- Local embedding model: deepvk/USER-bge-m3 (1024 dimensions), OpenAI-compatible server
- Chat: any OpenAI-compatible provider (Groq by default, `openai/gpt-oss-120b`)
- JWT authentication (Passport)
- Vitest, oxlint, Prettier, Docker Compose

## Quick start

```bash
cp .env.example .env        # then fill in values, see docs/configuration.md
docker compose up -d        # start both PostgreSQL + pgvector databases
yarn install
yarn contract:emit          # generate Prisma contracts
yarn db:update              # apply migrations to both databases
yarn start:dev              # http://localhost:8080
```

The embedding server must be running at `EMBEDDING_BASE_URL` (default `http://localhost:8091/v1`).

## API overview

| Method | Endpoint | Auth | Description |
| ------ | -------- | ---- | ----------- |
| POST | `/user/register` | none | Register a user |
| POST | `/user/login` | none | Log in, returns `access_token` |
| POST | `/ai/documents` | JWT | Ingest a document (chunk, embed, store). Body: `content`, optional `source` |
| POST | `/ai/ask` | JWT | Ask a question, full answer in one JSON response |
| POST | `/ai/ask/stream` | JWT | Ask a question, answer streamed over SSE |

Interactive docs (Swagger): `http://localhost:8080/api`

Example:
```bash
curl -N -X POST http://localhost:8080/ai/ask/stream \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"question":"How many days do I have to get a refund?"}'
```

## Testing and evaluation

```bash
yarn test                         # unit tests
yarn test:e2e                     # end-to-end tests
TOKEN=$TOKEN yarn seed            # ingest the eval documents
TOKEN=$TOKEN yarn eval            # answer-quality evaluation
TOKEN=$TOKEN IN_PRICE_PER_M=0.15 OUT_PRICE_PER_M=0.60 yarn baseline   # cost and latency
```

See [docs/testing.md](docs/testing.md).

## Documentation

- [Architecture](docs/architecture.md)
- [Configuration](docs/configuration.md)
- [Database](docs/database.md)
- [Testing and evaluation](docs/testing.md)
- [Benchmarks](docs/benchmarks.md)
- [Operations](docs/operations.md)
- Architecture decisions: [ADR-0001 to 0004](docs/adr/), [ADR-0005 SSE streaming](docs/0005-sse-streaming.md), [ADR-0006 similarity threshold](docs/0006-similarity-threshold.md), [ADR-0007 document chunking](docs/0007-document-chunking.md)

## Roadmap

- [x] RAG Q&A with pgvector
- [x] SSE streaming
- [x] Cost and latency baseline
- [x] Similarity threshold
- [x] Evaluation set
- [x] Document chunking
- [ ] Vector index (HNSW)
- [ ] Document ownership per user
- [ ] Two-week soak test (memory, P95 latency, cost)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
