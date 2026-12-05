# Roadmap and status

Source plan: *AI Systems Engineer, 12-Month Roadmap* (NestJS / PostgreSQL / AWS background). Status checked on **2026-12-05**.

| Phase | Months | Deliverable | Status |
| ----- | ------ | ----------- | ------ |
| 1. AI backend integration | 0-3 | RAG Q&A module in NestJS with pgvector, SSE, cost baseline | **Built and verified locally** (2026-12-03). The 2-week soak is still open |
| 2. Agent engineering and observability | 3-6 | Agent service with tools, queue, tracing, evals | **Next**: plan in [phase2-plan](phase2-plan.md) |
| 3. Architecture depth and platform thinking | 6-9 | Terraform golden path, failure mode analysis, GitOps | Not started |
| 4. Systematization and output | 9-12 | Open-source template, articles, resume | Not started |

## Phase 1 checklist
| Plan item | State | Where |
| --------- | ----- | ----- |
| LLM calls and streaming (SSE) | Done | `src/ai/`, [ADR-0005](adr/0005-sse-streaming.md) |
| pgvector for embeddings | Done | [ADR-0001](adr/0001-use-pgvector.md), [database](database.md) |
| Chunking, semantic search, prompt assembly | Done | [ADR-0007](adr/0007-document-chunking.md) |
| `ai` module in the NestJS project | Done | `src/ai/` |
| Document Q&A endpoint (retrieve, prompt, stream) | Done | `POST /ai/ask/stream` |
| SSE does not break authentication or error handling | Done | JWT guard before the stream, 400/401 as normal responses, `503` / SSE `error` for upstream failures |
| Cost data for 10 real queries | Done | [benchmarks](benchmarks.md) |
| P95 latency and per-query cost documented | Done | [benchmarks](benchmarks.md) |
| Runs for 2 weeks in a test environment without memory leaks | **Partly**: 3 runs of 200 requests, 0% failures, RSS flat in a 10-minute check. No 2-week run yet | `soak-summary.md`, [phase1-signoff](phase1-signoff.md) |

## Open items before Phase 1 is fully closed
1. **Two-week soak.** Setup and pass criteria: [soak-2week](soak-2week.md). A 10-minute check shows flat memory (RSS 169 to 197 MB); the 2 weeks are not run yet. This is the only roadmap criterion not met.
2. **Multi-user retrieval check.** HNSW filters by `userId` after the nearest-neighbour search. Test with several users and decide on `hnsw.iterative_scan` or a higher `ef_search` ([ADR-0009](adr/0009-document-ownership.md)).
3. **Roles on `/user`.** Any signed-in user can list, update and delete any user.
4. **Rate limiting** on the AI endpoints.
5. **Empty document** returns `500` instead of `400` (`AiService.ingest`).
6. **Docker image of the API** exists (`Dockerfile`, compose profile `full`) but its run is not recorded as verified. See [local-testing](local-testing.md#10-run-the-api-in-docker-optional).

Closed since the last status: the docs-DB migration for chunking and ownership is committed ([database](database.md#migration-status)); the `Dockerfile` was added.

## Phase 2
Full plan with work packages, limits and checklists: [phase2-plan](phase2-plan.md). Short version:
- Move ingestion (and long agent runs) behind a queue (`@nestjs/bullmq`, Redis).
- Define 3 to 5 tools with validation, timeouts and retries; run them in an agent loop with step, token, cost and time limits.
- OpenTelemetry spans around embedding, retrieval, chat, agent steps and tools, exported to Jaeger.
- Run `yarn eval` on every prompt, model, chunking or tool change, and store the score per commit.
