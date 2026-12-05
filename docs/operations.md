# Operations

## Run locally
Docker Compose runs only the two databases. The API and the embedding server are started separately.

| Service | Container | Host port | Database | Volume |
| ------- | --------- | --------- | -------- | ------ |
| `postgres` | `ai-phase1-postgres` | 5432 | `ai_phase1` (users) | `pgdata` |
| `analytics-postgres` | `ai-phase1-analytics-postgres` | 5433 | `analytics_db` (docs, pgvector) | `analytics_pgdata` |

Both use the `pgvector/pgvector:pg16` image with user and password `postgres` (local development only) and a `pg_isready` health check.

```bash
docker compose up -d         # start the databases
docker compose ps            # wait until both are "healthy"
docker compose down          # stop, keep the data
docker compose down -v       # stop and DELETE the data (both volumes)
```

Start order for a first run:
1. `docker compose up -d`
2. Start the embedding server at `EMBEDDING_BASE_URL` (default `http://localhost:8091/v1`).
3. `yarn install`, `yarn contract:emit`, `yarn db:update`.
4. Create the vector index: `docker exec -i ai-phase1-analytics-postgres psql -U postgres -d analytics_db < scripts/sql/hnsw-index.sql`.
5. `yarn start:dev` (loads `.env`).

For a production-style run use `yarn build`, then `node --env-file .env dist/main`. `yarn start:prod` alone does not load `.env` (see [configuration](configuration.md#loading-the-env-file)). The API also has a `Dockerfile` and a compose profile: `docker compose --profile full up -d --build api` (see [local-testing](local-testing.md#10-run-the-api-in-docker-optional)).

## Health checks
- `GET /health` returns `{ "status": "ok" }`. It is a liveness check only: it does not touch the databases, the embedding server or the chat provider.
- Database health is checked by Docker (`docker compose ps`).
- A fuller readiness check (database, embedding server, chat provider) does not exist yet.


## Soak / load and memory
For Phase 1 evidence (no memory leaks, documented P95 and cost):

```bash
TOKEN=$TOKEN IN_PRICE_PER_M=0.15 OUT_PRICE_PER_M=0.60 yarn soak
```

While it runs, watch the API process:

```bash
# host process
ps -o pid,rss,vsz,cmd -p $(pgrep -f 'node.*main' | head -1)
# or Docker
docker stats --no-stream
```

NestJS Observe continues to receive traces/metrics if configured. See [benchmarks](benchmarks.md#soak-test-memory-sustained-p95-cost) for the checklist and pass criteria.

## Logging and monitoring
- NestJS logger lines: `Ingested document id=... source=... chunks=...` for every ingestion, and `ask_stream {...}` for every streamed answer (model, prompt and completion tokens, time to first token, total latency).
- A stream that fails after it has started logs `ask_stream failed: <message>` with the stack, and the client gets an `error` event with a generic message.
- Traces, errors, logs and metrics go to NestJS Observe through `ObserveModule` (keys in `.env`, see [configuration](configuration.md)).

## Vector index maintenance
```bash
# does the index exist, and how big is it?
docker exec -it ai-phase1-analytics-postgres psql -U postgres -d analytics_db -c '\di+ "Chunk_embedding_hnsw_idx"'
# rebuild with other parameters: drop it, edit m / ef_construction in the script, run the script again
docker exec -it ai-phase1-analytics-postgres psql -U postgres -d analytics_db -c 'DROP INDEX CONCURRENTLY IF EXISTS "Chunk_embedding_hnsw_idx";'
docker exec -i ai-phase1-analytics-postgres psql -U postgres -d analytics_db < scripts/sql/hnsw-index.sql
```
After changing the embedding model, the chunk settings or the index parameters, re-ingest or re-measure: see [testing](testing.md#evaluation-eval-set) and [ADR-0008](adr/0008-hnsw-index.md). Remove synthetic measurement data with `scripts/sql/cleanup-synthetic.sql`.

## Troubleshooting
| Symptom | Likely cause | Fix |
| ------- | ------------ | --- |
| App stops at startup with an error that names a configuration key | A required variable is missing (`JWT_SECRET`, `CHAT_API_KEY`, the database URLs) | Set it in `.env` (see `.env.example`) |
| Prisma cannot connect, or `yarn db:update` fails | Containers not healthy, or the wrong port in the URL | `docker compose ps`; users DB is port 5432, docs DB is port 5433 |
| `node dist/main` fails because a database URL is undefined | `.env` is not loaded by `start:prod` | Use `node --env-file .env dist/main`, or set the variables in the environment |
| Ingest or ask returns 500 and the log shows connection refused on port 8091 | Embedding server is not running | Start it, or fix `EMBEDDING_BASE_URL` |
| `Embedding dimension mismatch: got N, expected 1024` | `EMBEDDING_MODEL` does not output 1024 dimensions | Use a 1024-dimension model, or change the column dimension with a migration and re-embed everything |
| A good question returns `No relevant documents found.` | Nothing ingested, documents ingested before chunking, or `RAG_MAX_DISTANCE` too strict | Ingest or re-ingest; check the top distance; raise `RAG_MAX_DISTANCE` a little and re-run `yarn eval` |
| Unrelated answers use irrelevant context | `RAG_MAX_DISTANCE` too loose, or leftover synthetic chunks | Lower it and re-run the eval; run `cleanup-synthetic.sql` |
| `401 Unauthorized` | Missing, wrong or expired token (tokens last 1 day) | Log in again |
| `400 Bad Request` with a message list | Input failed validation (for example password under 8 characters, empty question) | Fix the request body |
| Stream ends with `event: error` | The chat provider failed (key, model name, rate limit) | Read the `ask_stream failed:` line in the server log |
| `503` with "... timed out" / "... unreachable" / "... rate limited" | Embedding server or chat provider failed after retries | Check the named service; raise `CHAT_TIMEOUT_MS` / `EMBEDDING_TIMEOUT_MS` if requests are just slow |
| A user gets `No relevant documents found.` for another user's documents | Expected: documents are per user (ADR-0009) | Ingest with that user's token |
| `yarn db:update` fails on the ownership migration (NOT NULL or foreign key) | Old rows without `userId`, or synthetic chunks with `documentId = 0` | Run `scripts/sql/reset-docs-before-ownership.sql` first (see [database](database.md)) |
| Tokens arrive all at once | A reverse proxy buffers the response, or Swagger UI is used | Disable proxy buffering (the API already sends `X-Accel-Buffering: no`); use `curl -N` |
| Slow similarity search on a large table | The HNSW index is missing (it is not created by `db:update`, and `db:update` can drop it) | Run `scripts/sql/hnsw-index.sql` and check with `\di` |
| HNSW build fails with a shared memory error | Parallel build needs more `/dev/shm` than Docker gives | The script already builds serially; keep `max_parallel_maintenance_workers = 0` or raise `shm_size` for the container |
