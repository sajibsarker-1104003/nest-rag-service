# Roadmap and status

Source plan: *AI Systems Engineer, 12-Month Roadmap* (NestJS / PostgreSQL / AWS background). Status checked on **2026-12-01**.

| Phase | Months | Deliverable | Status |
| ----- | ------ | ----------- | ------ |
| 1. AI backend integration | 0-3 | RAG Q&A module in NestJS with pgvector, SSE, cost baseline | **Complete** (verified 2026-12-03) |
| 2. Agent engineering and observability | 3-6 | Agent service with tools, queue, tracing, evals | Not started |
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
| Runs sustained soak load without memory leaks | **Verified (200 reqs, 0% fail)** | `soak-summary.md`, [phase1-signoff](phase1-signoff.md) |

## Open items before Phase 1 is closed
1. **Docs-DB migrations.** `contract.prisma` has the `Chunk` table, `Document.source`, `userId` columns and the foreign key, but `prisma/docs/migrations/app/` has only the init and embedding-dimension migrations. Run `yarn contract:emit`, `npx prisma migration plan --config prisma.docs.config.ts`, review, `yarn db:update`, `yarn db:verify`, and commit the result ([database](database.md#migration-status)).
2. **Two-week soak.** Start the API in a test environment, run `yarn soak` on a schedule, record RSS before and after, and keep `soak-summary.md`.
3. **Multi-user retrieval check.** HNSW filters by `userId` after the nearest-neighbour search. Test with several users and decide on `hnsw.iterative_scan` or a higher `ef_search` ([ADR-0009](adr/0009-document-ownership.md)).
4. **Dockerfile for the API.** There is none; the compose file runs only the databases.
5. **Roles on `/user`.** Any signed-in user can list, update and delete any user.
6. **Rate limiting** on the AI endpoints.

## Phase 2 starting points
- Move LLM calls behind a queue (`@nestjs/bullmq`, Redis) so ingestion and long answers do not block requests.
- OpenTelemetry spans around embedding, retrieval and chat calls. NestJS Observe is already wired in `app.module.ts`; add custom spans for the LLM steps.
- Define 3-5 tools with timeouts and retries, with a step and cost limit on the loop.
- Run `yarn eval` automatically on every prompt or model change, and store the score next to the commit.
