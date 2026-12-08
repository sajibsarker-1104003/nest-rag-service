# Phase 2 progress

Updated: 2026-12-08

## Snapshot

| Assessment criterion (roadmap) | Status | Evidence |
| ------------------------------ | ------ | -------- |
| Agent fails gracefully on tool timeout | **Done** | `runTool` hard timeout, no retry on AbortError, parent signal linked; unit tests in `src/agent/agent.service.spec.ts` |
| Every production request has a complete trace | **Skeleton** | `src/telemetry/tracing.ts` + spans on `agent.run`, `agent.llm.step`, `agent.tool.*`, queue jobs. Enable with `OTEL_EXPORTER_OTLP_ENDPOINT`. NestJS Observe still optional. |
| Evaluation scores before/after each change | **Extended** | Existing `yarn eval` (20 RAG cases) + 4 agent cases (`a01`–`a04`) in `eval/dataset.json` |

## Work packages

| WP | Item | Status | Notes |
| -- | ---- | ------ | ----- |
| WP0 | Phase 1 leftovers | Partial | Soak docs present; multi-user / roles still open |
| WP1 | BullMQ + Redis | **Skeleton** | `QueueModule`, `LlmQueueService`, `LlmProcessor`; Redis in docker-compose. Set `DISABLE_QUEUE=1` to skip. Wire `AiService.ingest` into processor next. |
| WP2 | Tools + validation + timeout + retry | **Done** | 3 tools, Zod, timeout, retry |
| WP3 | Agent loop + hard limits | **Done** | max steps / tokens / wall-clock; graceful stop |
| WP4 | OpenTelemetry | **Skeleton** | API + optional SDK bootstrap; spans around agent path |
| WP5 | Evals on every change | **Extended** | Agent cases added; scoring still uses `/ai/ask` path — agent path scoring is follow-up |
| WP6 | Cost / abuse guards | Partial | Throttler on `/ai/*` and `/agent/*` |
| WP7 | Docs / sign-off | In progress | This file + CHANGELOG |

## Env (new / relevant)

| Variable | Default | Meaning |
| -------- | ------- | ------- |
| `AGENT_MAX_STEPS` | 6 | Max ReAct iterations |
| `AGENT_MAX_TOKENS` | 4000 | Soft token budget |
| `AGENT_TIMEOUT_MS` | 60000 | Wall-clock timeout for agent |
| `REDIS_HOST` / `REDIS_PORT` | 127.0.0.1 / 6379 | BullMQ connection |
| `DISABLE_QUEUE` | unset | Set `1` to skip QueueModule |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | unset | e.g. `http://localhost:4318` to export traces |
| `OTEL_SERVICE_NAME` | nest-rag-service | Service name in traces |

## Next recommended steps

1. Wire `LlmProcessor` → `AiService.ingest` for async document upload.
2. Score agent cases via `POST /agent/ask` in `scripts/eval.ts`.
3. Export OTEL to Jaeger/Tempo in docker-compose and verify agent step spans.
4. Close WP0 multi-user retrieval check and `/user` ownership.
