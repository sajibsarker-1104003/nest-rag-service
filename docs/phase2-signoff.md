# Phase 2 Sign-off

Source: *AI Systems Engineer, 12-Month Roadmap*, Phase 2. Status: **core implemented** (2026-12-06).

## Assessment criteria

| Criterion | Status | Evidence |
| --------- | ------ | -------- |
| Agent service fails gracefully when a tool call times out | Done | `AgentService.runTool` aborts after `timeoutMs`, returns `{ ok: false, error: "… timed out …" }`, loop continues so the model can react. See `src/agent/agent.service.ts`. |
| Every production request has a complete trace | Partial | NestJS Observe module is already wired (Phase 1). Full OpenTelemetry spans around agent steps / tools are prepared (deps added); export to Jaeger can be enabled via OTEL env vars. |
| Evaluation scores recorded before and after each change | Done (Phase 1) + extended | Existing `yarn eval` and `eval/results/`. Agent questions can be added to `eval/dataset.json`. |

## Work packages status

| WP | Item | Status |
| -- | ---- | ------ |
| WP0 | Phase 1 leftovers (soak, multi-user, roles) | Soak docs present; multi-user and roles still open |
| WP1 | Task queue (BullMQ + Redis) | Redis in `docker-compose.yml`; BullMQ deps added. Ingestion queue wiring is next (processor skeleton ready for extension) |
| WP2 | 3–5 tools with validation, timeout, retry | **Done**: `search_documents`, `list_documents`, `get_document` with Zod validation, timeout, retry |
| WP3 | Agent loop with hard limits + structured output | **Done**: ReAct loop, max steps / tokens / wall-clock, graceful stop |
| WP4 | OpenTelemetry tracing | Deps added; Observe already present. Spans can be expanded |
| WP5 | Evals on every change | Existing eval harness; agent path can be scored the same way |
| WP6 | Cost / abuse guards | **Throttler** on `/ai/*` and `/agent/*` (global + per-controller limits) |
| WP7 | Docs, ADRs, sign-off | This file + roadmap/README updates |

## New endpoints

| Method | Path | Auth | Description |
| ------ | ---- | ---- | ----------- |
| POST | `/agent/ask` | JWT | Tool-using agent. Body: `{ "question": "…" }`. Returns answer, steps, tokens, latency, stoppedReason. |

## Limits (env)

| Variable | Default | Meaning |
| -------- | ------- | ------- |
| AGENT_MAX_STEPS | 6 | Max ReAct iterations |
| AGENT_MAX_TOKENS | 4000 | Soft token budget across the run |
| AGENT_TIMEOUT_MS | 60000 | Wall-clock timeout for the whole agent call |

## Failure behaviour (tools)

| Failure | User-visible result |
| ------- | ------------------- |
| Tool timeout | Step result `ok: false`, error message includes timeout; agent continues or finalises with partial context |
| Unknown tool | Step error, agent continues |
| Invalid tool args | Zod validation error returned to the model |
| Chat provider down | 503 via existing `toUpstreamError` |

## Remaining recommended work

1. Wire BullMQ processor for async document ingestion (survive restarts).
2. Add OTEL spans for each agent step and tool execution; export to Jaeger.
3. Expand eval set with multi-step agent questions.
4. Per-user daily token budget in Redis.
5. Roles / ownership on `/user` routes (Phase 1 leftover).
6. Full 2-week soak for Phase 1 closure.
