# Configuration

All settings come from environment variables. Copy `.env.example` to `.env` and fill it in. Never commit `.env` (it is in `.gitignore`).

| Variable | Required | Description | Default |
| -------- | -------- | ----------- | ------- |
| USERS_DATABASE_URL | yes | PostgreSQL for users (Docker Compose: `postgres`, port 5432) | none |
| DOCS_DATABASE_URL | yes | PostgreSQL with pgvector for documents (Docker Compose: `analytics-postgres`, port 5433) | none |
| JWT_SECRET | yes | Secret used to sign JWTs; use a long random value (`openssl rand -hex 32`). The app does not start without it | none |
| CHAT_API_KEY | yes | API key for the chat provider | none |
| OBSERVE_APP_KEY / OBSERVE_APP_SECRET | no | NestJS Observe telemetry. `app.module.ts` adds `ObserveModule` only when both are set; without them the app runs with telemetry off. `npx @nestjs/observe link` writes them | none |
| PORT | no | HTTP port | 8080 (set in `.env.example`) |
| EMBEDDING_BASE_URL | no | OpenAI-compatible embeddings server | http://localhost:8091/v1 |
| EMBEDDING_MODEL | no | Embedding model; must output 1024 dimensions | deepvk/USER-bge-m3 |
| CHAT_BASE_URL | no | OpenAI-compatible chat endpoint | https://api.groq.com/openai/v1 |
| CHAT_MODEL | no | Chat model. Cost and latency numbers in [benchmarks](benchmarks.md) are for the default | openai/gpt-oss-120b |
| EMBEDDING_TIMEOUT_MS | no | Timeout per embedding request, in ms | 10000 |
| CHAT_TIMEOUT_MS | no | Timeout per chat request, in ms. For a stream this covers the whole response | 30000 |
| LLM_MAX_RETRIES | no | Retries for embedding and chat calls (connection errors, 408, 409, 429, 5xx) | 2 |
| RAG_MAX_DISTANCE | no | Maximum cosine distance for a document to be used as context. Lower is stricter | 0.45 |
| RAG_CHUNK_SIZE | no | Maximum characters per chunk. Shorter documents stay one chunk | 500 |
| RAG_CHUNK_OVERLAP | no | Sentences repeated at the start of the next chunk | 1 |


| AGENT_MAX_STEPS | no | Max ReAct iterations for `/agent/ask` | 6 |
| AGENT_MAX_TOKENS | no | Soft total token budget for one agent run | 4000 |
| AGENT_TIMEOUT_MS | no | Wall-clock timeout for one agent run (ms) | 60000 |
| REDIS_HOST | no | Redis host for future BullMQ queues | localhost |
| REDIS_PORT | no | Redis port | 6379 |

A missing required variable stops the app at startup with an error that names it, instead of failing on the first request.

## Loading the `.env` file
- `yarn start` and `yarn start:dev` pass `--env-file .env`, so the variables are in the process before any module loads.
- `yarn start:prod` runs `node dist/main` and does **not** load `.env`. The database URLs are read when the Prisma modules are imported, which happens before NestJS reads `.env`. In production set the variables in the environment, or run `node --env-file .env dist/main`.
- The scripts (`seed`, `eval`, `baseline`) do not read `.env` either; they take their settings from the shell (see below).

## Note on `RAG_MAX_DISTANCE`
Documents farther than this cosine distance are dropped before the prompt is built. If none remain, the service answers `No relevant documents found.` and does not call the chat model. The value 0.45 was chosen from a small test set (see [ADR-0006](adr/0006-similarity-threshold.md) and [benchmarks](benchmarks.md)). If good questions start returning no results, raise it (for example 0.55). If unrelated documents get through, lower it. Re-tune it when the embedding model or the document set changes.

## Note on chunking
`RAG_CHUNK_SIZE` and `RAG_CHUNK_OVERLAP` only affect documents ingested after they are changed. To apply new values, delete the chunks and re-ingest. Smaller chunks give more precise matches but less context per chunk. They also change the distances, so re-tune `RAG_MAX_DISTANCE` with the eval (see [ADR-0007](adr/0007-document-chunking.md)).

## Variables for the scripts
These are read from the shell, not from `.env`:

| Script | Variable | Required | Description | Default |
| ------ | -------- | -------- | ----------- | ------- |
| seed, eval, baseline | TOKEN | yes | JWT used to call the API | none |
| seed, eval | BASE_URL | no | API base URL | http://localhost:8080 |
| eval | LABEL | no | Name of the results file in `eval/results/` | timestamp |
| baseline | IN_PRICE_PER_M | yes | Input price in USD per 1M tokens | none |
| baseline | OUT_PRICE_PER_M | yes | Output price in USD per 1M tokens | none |
| baseline | URL | no | Stream endpoint to call | http://localhost:8080/ai/ask/stream |
