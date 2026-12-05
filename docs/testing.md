# Testing

| Type | Command |
| ---- | ------- |
| Unit | `yarn test` |
| E2E  | `yarn test:e2e` |
| Coverage | `yarn test:cov` |
| Cost and latency baseline | `yarn baseline` |
| Soak (sustained load + latency/cost) | `yarn soak` |
| Seed eval documents | `yarn seed` |
| Answer-quality evaluation | `yarn eval` |

## Automated tests
None of these need a database, an embedding server or a chat provider.

| File | What it covers |
| ---- | -------------- |
| `src/ai/chunker.spec.ts` | Sentence splitting and chunking (size limit, overlap, long sentences, no lost sentence) |
| `src/ai/dto/ai.dto.spec.ts` | Validation rules of `AskDto` and `IngestDto` |
| `src/user/dto/user.dto.spec.ts` | Validation rules of `RegisterDto`, `LoginDto` and `UpdateUserDto` |
| `src/user/*.spec.ts`, `src/auth/**/*.spec.ts` | "Should be defined" checks with mocked dependencies |
| `test/app.e2e-spec.ts` (`yarn test:e2e`) | HTTP layer with `AiService` mocked and the JWT guard bypassed: `GET /health`, `400` for invalid bodies on `/ai/ask`, `/ai/documents` and `/ai/ask/stream`, and the SSE format (`text/event-stream`, `sources`, `token`, `done`) |
| `src/ai/ai.service.spec.ts` | `AiService` chunking, embedding order/dimension validation, distance threshold, SSE stream & 503 error mapping |
| `src/auth/jwt.strategy/jwt.strategy.spec.ts` | `JwtStrategy.validate` for valid and missing users |
| `test/auth-and-ai.e2e-spec.ts` (`yarn test:e2e`) | Real JWT authentication (`401` on missing/invalid token) and per-user `userId` isolation across `ingest`, `ask`, and `askStream` |

What they do **not** cover: real retrieval, real answers, the database, JWT verification and the vector index. Those are checked by the manual steps and `yarn eval` below.

An end-to-end test against real databases (register, login, ingest, ask) does not exist yet. The manual steps below cover it.

## Manual testing with Swagger
0. Register and log in from the shell (or from Swagger):
   ```bash
   curl -X POST localhost:8080/user/register -H 'Content-Type: application/json' \
     -d '{"email":"a@b.com","password":"password123"}'
   TOKEN=$(curl -s -X POST localhost:8080/user/login -H 'Content-Type: application/json' \
     -d '{"email":"a@b.com","password":"password123"}' | jq -r .access_token)
   ```
1. In Swagger, click **Authorize** and paste the `access_token` (no `Bearer` prefix).
2. Ingest a few documents with `POST /ai/documents`:
   ```json
   { "content": "Our refund policy: customers can request a full refund within 30 days of purchase. After 30 days, only store credit is offered." }
   ```
3. Ask with `POST /ai/ask`:
   ```json
   { "question": "How many days do I have to get a refund?" }
   ```
   Expected: an answer that uses the document, and `sources` with only the documents within the distance threshold, closest first.
4. Ask with `POST /ai/ask/stream` using the same body. Expected: status 200, `sources`, then many `token` events, then `done` with token counts and latency.

Swagger UI shows the streamed response only after it has finished. To see tokens arrive one by one:
```bash
curl -N -X POST http://localhost:8080/ai/ask/stream \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"question":"How long does express delivery take?"}'
```

### Edge cases to check
| Case | Expected |
| ---- | -------- |
| No or invalid JWT | `401`, normal JSON error, not an SSE stream |
| Empty, whitespace-only, missing or non-string `question` / `content` | `400` with a validation message, also for `/ai/ask/stream` (before the stream starts) |
| Register with a bad email or a password under 8 characters | `400` with a validation message |
| Question unrelated to the documents | `sources: []` and `No relevant documents found.`, no chat model call |
| Empty documents table | Same as above |
| Client disconnects during a stream (Ctrl+C in curl) | No server error, upstream LLM request is aborted |
| `GET /health` | `200` and `{"status":"ok"}`, no token needed |

## Baseline script
`scripts/baseline.ts` sends two groups of questions to `/ai/ask/stream`:
- **On-topic** questions about the ingested documents. It reads token usage and latency from the `done` event and prints P50, P95, average tokens and average cost per query.
- **Off-topic** questions. It only records the top distance. With the threshold on, they are filtered, so no usage is reported; this is expected, not a failure.

It writes `baseline-results.csv` (not committed).

```bash
TOKEN=<jwt> IN_PRICE_PER_M=<usd> OUT_PRICE_PER_M=<usd> yarn baseline
```
If an on-topic question shows `NO USAGE`, the script prints the start of the raw response. Typical causes: no document within the threshold (raise `RAG_MAX_DISTANCE` or check the question), or an `error` event from the chat provider. Edit the question lists at the top of the script to match your own documents.

Results are recorded in [benchmarks](benchmarks.md).

## Vector index checks
SQL scripts in `scripts/sql/`, run against the docs database:

| Script | What it does |
| ------ | ------------ |
| `scale-seed.sql` | Adds synthetic chunks (`-v n=20000`), random unit vectors with `source = 'synthetic'` |
| `explain-knn.sql` | Runs the app's top-5 query with `EXPLAIN (ANALYZE, BUFFERS)`: plan and execution time |
| `hnsw-index.sql` | Creates the HNSW index, prints build time and size |
| `recall-check.sql` | recall@5 of the index against exact search, for all real chunks and 50 random queries |
| `cleanup-synthetic.sql` | Deletes the synthetic chunks |

Run any of them like this:
```bash
docker exec -i ai-phase1-analytics-postgres psql -U postgres -d analytics_db < scripts/sql/explain-knn.sql
```
Synthetic chunks are far from every real question, so they are filtered by `RAG_MAX_DISTANCE` and the eval must still pass. If it does not, the index or the filter changed behavior. Results go in [ADR-0008](adr/0008-hnsw-index.md) and [benchmarks](benchmarks.md).


## Soak test (memory, P95, cost)

Phase 1 assessment requires documenting that the module can run without memory leaks and with measured P95 latency / per-query cost. Use the soak helper:

```bash
TOKEN=$TOKEN IN_PRICE_PER_M=0.15 OUT_PRICE_PER_M=0.60 yarn soak
```

Defaults: ~30 minutes, sequential requests, writes `soak-results.csv` and `soak-summary.md`.

Useful overrides:

| Env | Default | Meaning |
| --- | ------- | ------- |
| `DURATION_MIN` | `30` | Stop after this many minutes (`0` = use `REQUESTS` only) |
| `REQUESTS` | `200` | Max requests (also the limit when `DURATION_MIN=0`) |
| `CONCURRENCY` | `1` | Parallel in-flight asks |
| `INTERVAL_MS` | `200` | Pause between requests per worker |
| `SAMPLE_EVERY` | `20` | Progress log frequency |

### Memory procedure
1. Record API RSS/heap before the run (`ps`, `docker stats`, or Observe).
2. Run soak for several hours (or intermittent load over days/weeks in a test env).
3. Sample memory every 5–10 minutes; look for unbounded growth.
4. After idle, RSS should return near baseline.
5. Attach before/after numbers and `soak-summary.md` to Phase 1 notes.

Full criteria and cost model: [benchmarks](benchmarks.md).

## Evaluation (eval set)
`eval/documents.json` holds 12 test documents (9 short, 3 long), each with a `key`. `eval/dataset.json` holds 20 questions:
- 15 on-topic, each with `expectedContains` (strings that must be in the answer; an inner array lists alternatives) and `expectedSources` (document keys that must be among the retrieved sources).
- 5 off-topic (`shouldAnswer: false`). These pass if nothing is retrieved or the model says it does not know.

### Run
Start from an empty docs database, so only the eval documents are searched:
```bash
TOKEN=<jwt> yarn seed                      # ingests eval/documents.json with source = key
TOKEN=<jwt> LABEL=after-chunking yarn eval # writes eval/results/after-chunking.json
```
The script prints PASS or FAIL per question, details of every failure, and a summary: overall, on-topic, off-topic, retrieval hit, P50 and P95 latency. Compare the new results file with an earlier one (for example `eval/results/before-chunking.json`) and record both in [benchmarks](benchmarks.md).

### When to run it
After every change to the prompt, the chat model, the embedding model, chunking settings or `RAG_MAX_DISTANCE`. A change counts as an improvement only if the score does not get worse.

### Notes
- Answer checks are substring matches after normalization (lowercase, no markdown, unified dashes and apostrophes, no thousands separators, "8 %" treated as "8%"). They can fail a correct answer that uses other wording. Check failures by hand.
- Results from before 2026-11-30 used `expectedDocIds`, which depended on database ids. Their `Retrieval hit` value is not meaningful (see [ADR-0007](adr/0007-document-chunking.md)).
