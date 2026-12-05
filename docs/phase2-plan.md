# Phase 2 plan: agent engineering and observability

Source: *AI Systems Engineer, 12-Month Roadmap*, Phase 2 (months 3 to 6). Written 2026-12-05.

**Goal:** go from "calling an LLM" to "governing an LLM workflow". Phase 1 answers one question with one retrieval and one model call. Phase 2 adds a model that can call tools in a loop, work that runs outside the request, traces for every request, and scores after every change.

**Assessment criteria from the roadmap** (these decide when Phase 2 is done):
1. The agent service fails gracefully when a tool call times out.
2. Every production request has a complete trace.
3. Evaluation scores are recorded before and after each change.

## Work packages

| # | Package | Roadmap item | Size |
| - | ------- | ------------ | ---- |
| WP0 | Close Phase 1 leftovers | (Phase 1 assessment) | 1 week, plus waiting time for the soak |
| WP1 | Task queue (BullMQ + Redis) | Wrap LLM calls in BullMQ/SQS queues | 1 to 2 weeks |
| WP2 | Tools (3 to 5) with validation, timeout, retry | Function calling / tool use | 1 to 2 weeks |
| WP3 | Agent loop with hard limits and structured output | ReAct loop, no infinite loops or runaway cost | 2 weeks |
| WP4 | OpenTelemetry tracing | Tracing on LLM calls and the agent | 1 to 2 weeks |
| WP5 | Evals on every change | 20-question set, automatic scoring | 1 to 2 weeks |
| WP6 | Cost and abuse guards | (supports "runaway cost") | 1 week |
| WP7 | Docs, ADRs, Phase 2 sign-off | | ongoing, 2 to 3 days at the end |

Suggested order: WP0 first (start the soak on day 1, it runs in the background), then WP1, WP2, WP3, WP4 (add tracing as soon as WP3 runs, so you can see loops), WP5, WP6, WP7. WP4 can start earlier if you want to see the agent steps while building it.

## WP0: close Phase 1 leftovers
- [ ] Start the long soak in a test environment and write down RSS before, during and after ([testing](testing.md#soak-test-memory-p95-cost)). The 200-request, 10-minute run is not the 2-week criterion.
- [ ] Multi-user retrieval check: register 3 or more users, give each a few documents, and confirm each user still gets 5 matches. If not, try `SET hnsw.iterative_scan = relaxed_order` (pgvector 0.8+) or a higher `hnsw.ef_search` ([ADR-0009](adr/0009-document-ownership.md)).
- [ ] Roles or ownership checks on `/user` routes (today any signed-in user can edit or delete any user).
- [ ] Rate limiting on `/ai/*` (see WP6).
- [ ] Return `400`, not `500`, when a document is empty after normalization (`AiService.ingest` throws a plain `Error` today).

## WP1: task queue
**Why:** ingestion embeds many chunks and holds the HTTP request open. Agent runs can take many seconds. Both should survive a restart and be retried.

**To do**
- [ ] Add Redis to `docker-compose.yml` and a `REDIS_URL` setting ([configuration](configuration.md)).
- [ ] Add `@nestjs/bullmq` and `bullmq`. Create `src/queue/` with an `ingest` queue and a processor that calls the existing chunk, embed and insert code.
- [ ] `POST /ai/documents` returns `202 { jobId }`. Add `GET /ai/jobs/:id` (status, result or error). The job data carries `userId` from the JWT, never from the body.
- [ ] Retries with exponential backoff; a failed job stays visible after the last attempt.
- [ ] Idempotency: hash `userId + content` so the same document sent twice does not create two copies.
- [ ] Worker concurrency setting, and graceful shutdown (finish or return the current job).
- [ ] Keep `POST /ai/ask/stream` synchronous: SSE needs the open connection. Queue only work that does not need to stream.
- [ ] Tests: processor unit test with mocked embeddings; one test for retry; one for duplicate content.

**Done when:** killing the API during ingestion and restarting it still ends with the document stored once, and `yarn eval` still passes.

## WP2: tools
**Rules for every tool**
- The model gives arguments; the server gives identity. `userId` always comes from the request context, never from a tool argument.
- Arguments are validated (class-validator or Zod). A validation error goes back to the model as the tool result, so it can correct itself.
- Each tool has a timeout (`AbortSignal.timeout`) and retries only transient errors.
- A tool returns data only. It does not change data unless you decide so on purpose and write it down.

**Candidate tools (pick 3 to 5)**
| Tool | What it does | Failure case to test |
| ---- | ------------ | -------------------- |
| `search_documents` | Vector search over the user's chunks (reuse `retrieve()`) | Embedding server down |
| `get_document` | Full text of one document by `source` key | Not found, other user's document |
| `list_documents` | The user's documents (id, source, created date, chunk count) | Empty list |
| `calculate` | Safe arithmetic, no `eval` | Bad expression |
| `fetch_json` (external API) | One allow-listed public API call | Timeout, 5xx, bad JSON |

**To do**
- [ ] `src/agent/tools/` with a small registry: name, description, JSON schema, handler, timeout.
- [ ] Convert the registry to the chat API's tool format (OpenAI-compatible `tools`).
- [ ] One unit test per tool for success, validation error, timeout and retry.
- [ ] A test that proves a tool call cannot read another user's data.

**Check first:** your chat model must support tool calls on the provider you use. Verify this with one real call before you build on it.

## WP3: agent loop
**Endpoints:** `POST /agent/ask` (JSON) and `POST /agent/ask/stream` (SSE with `step`, `tool_call`, `tool_result`, `token`, `done`, `error`). Run long agent work through the WP1 queue if it can exceed your HTTP timeouts.

**Loop:** send messages and tools to the model; if it asks for tools, run them (validated, with timeouts), append the results, repeat; stop when it answers.

**Hard limits (all configurable, all enforced in code, none left to the prompt)**
| Limit | Suggested start |
| ----- | --------------- |
| Max steps | 5 |
| Max tool calls per run | 8 |
| Max total tokens per run | set from your baseline cost |
| Max cost per run (USD) | a few times the Phase 1 average |
| Wall-clock deadline | 30 to 60 s |
| Repeated identical tool call | stop after 2 |
| Client disconnect | abort the run and the upstream call |

**Structured output:** the final result is JSON with a fixed schema, for example `{ answer, citations[], steps, degraded }`. Validate it; on a schema failure retry once with the error message, then return a clear error.

**Graceful failure:** when a tool times out, tell the model once and let it continue without that tool; if it still cannot answer, return a partial result with `degraded: true` and a plain reason. Never return `500` for a tool failure.

**To do**
- [ ] `src/agent/agent.service.ts` with the loop, and a small "run state" object (steps, tokens, cost, deadline).
- [ ] Cost estimate per step from `usage` and the price settings used by `scripts/baseline.ts`.
- [ ] Tests with a fake model: ends normally; hits max steps; repeats a call; tool times out; schema fails; client aborts.

**Done when:** each limit has a test that proves the run stops, and a stopped run returns a readable result.

## WP4: OpenTelemetry
The app already reports to NestJS Observe. Roadmap Phase 2 asks for OpenTelemetry exported to Jaeger or Datadog, so add spans you control yourself.

**To do**
- [ ] Add `@opentelemetry/sdk-node` and an OTLP trace exporter. Initialize it before the app starts (a file loaded with `node --import`, or the first import in `main.ts`).
- [ ] Add Jaeger (all-in-one) to `docker-compose.yml`; `OTEL_EXPORTER_OTLP_ENDPOINT` in `.env.example`.
- [ ] Custom spans: `rag.embed`, `rag.retrieve`, `llm.chat`, `agent.run`, `agent.step`, `tool.<name>`, `queue.job`.
- [ ] Span attributes: model, input and output tokens, estimated cost, distance of the top match, tool name, outcome. Use a hashed or numeric user id only, never question text or document text.
- [ ] Carry the trace across the queue (put trace context in the job data) so the worker span joins the request trace.
- [ ] Return the trace id in an `x-trace-id` response header and include it in log lines.
- [ ] Check how NestJS Observe and your own OpenTelemetry setup coexist before you run both. Two SDK setups in one process can conflict. Read the Observe documentation, then test.
- [ ] Alternative to know: Langfuse (LLM-specific tracing).

**Done when:** one question produces one trace in Jaeger that shows embed, retrieve, each agent step, each tool call, and the final answer, with durations.

## WP5: evals on every change
Already in place: 20 questions (`eval/dataset.json`), `yarn seed`, `yarn eval`, saved results in `eval/results/`.

**To do**
- [ ] Add 10 to 15 agent questions: needs one tool, needs two tools, tool returns nothing, tool times out, should refuse, should not loop.
- [ ] Make `yarn eval` exit with a non-zero code when the score is below a threshold or worse than a chosen baseline file.
- [ ] Save results as `eval/results/<git-sha>.json` with the model, prompt version and settings inside.
- [ ] GitHub Actions workflow: lint, unit tests, e2e tests on every pull request (no external services needed).
- [ ] Eval job on pull requests that touch the prompt, model, chunking or tools. The eval needs Postgres + pgvector, an embedding endpoint and a chat key. A CI service container covers Postgres; for embeddings use a hosted OpenAI-compatible endpoint or a small model in CI. Decide and write it in an ADR.
- [ ] Table "before / after" for each change in [benchmarks](benchmarks.md).
- [ ] Optional: promptfoo or Ragas as a second opinion (roadmap lists both).
- [ ] Scorer note: answer checks are substring matches, so review failures by hand. Consider an LLM-as-judge score for answers, with the judge model and prompt fixed and recorded.

## WP6: cost and abuse guards
- [ ] `@nestjs/throttler` on `/ai/*` and `/agent/*` (per user).
- [ ] Daily token or cost budget per user (counter in Redis), `429` when exceeded.
- [ ] Circuit breaker around the chat provider (see `@nestjs/resilience` in `AGENTS.md`).
- [ ] Readiness endpoint that checks both databases, Redis and the embedding server; keep `/health` as liveness.
- [ ] Max `content` size and max chunks per document.

## WP7: documentation and sign-off
- [ ] ADRs (copy `docs/adr/0000-template.md`): 0010 queue, 0011 tracing, 0012 agent limits, 0013 tool design and identity, 0014 eval gating in CI.
- [ ] Update [README](../README.md), [architecture](architecture.md), [configuration](configuration.md), [operations](operations.md), [testing](testing.md) in the same pull request as each change.
- [ ] `docs/phase2-signoff.md` in the same format as [phase1-signoff](phase1-signoff.md): requirement, implementation, evidence.
- [ ] Failure behavior table: what the user sees when the embedder, the chat provider, Redis, Postgres or a tool is down. This is also the first draft of the Phase 3 failure-mode document.

## New dependencies (verify current versions before you install)
`@nestjs/bullmq`, `bullmq`, `@opentelemetry/sdk-node`, `@opentelemetry/exporter-trace-otlp-http`, `@opentelemetry/api`, `@nestjs/throttler`, `zod` (if you choose Zod for tool schemas). `AGENTS.md` also lists `@nestjs/ai`; the roadmap suggests writing the loop yourself first (or LangGraph). Writing it yourself teaches more, and your limits stay explicit.

## Phase 2 checklist (copy into pull requests)
- [ ] WP0 soak running; multi-user retrieval checked
- [ ] Ingestion runs through the queue and survives a restart
- [ ] 3 to 5 tools, each tested for validation, timeout, retry and user isolation
- [ ] Agent loop stops on every limit, with tests
- [ ] Final answer is validated structured output
- [ ] Every request has a trace id and a complete trace in Jaeger
- [ ] Eval set has agent questions; the score is recorded for every change
- [ ] CI runs lint, tests and (for AI changes) the eval
- [ ] Rate limit and per-user budget in place
- [ ] ADRs written, docs updated, `phase2-signoff.md` done
