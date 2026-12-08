# Changelog

## 2026-12-08
- Phase 2 progress: hardened agent tool timeout/retry (parent AbortSignal linked, no retry on timeout) + unit tests (`src/agent/agent.service.spec.ts`).
- OpenTelemetry skeleton: `src/telemetry/tracing.ts`, spans on agent run / LLM step / tools / queue jobs; optional SDK bootstrap via `OTEL_EXPORTER_OTLP_ENDPOINT`.
- BullMQ skeleton: `QueueModule`, `LlmQueueService`, `LlmProcessor` (Redis from docker-compose); disable with `DISABLE_QUEUE=1`.
- Eval: added agent cases `a01`–`a04` to `eval/dataset.json`.
- Docs: `docs/phase2-progress.md`; Swagger title/tags include agent.

## 2026-12-05
- Added `scripts/memlog.sh`, `scripts/soak-scheduled.sh` and `docs/soak-2week.md` for the 2-week soak. Benchmarks and sign-off now include the 10-minute memory check and the latency-under-load observation.
- Eval scorer: `8 %` now matches `8%` (q09 failed on a correct answer in the clean-DB run, 19/20). Curly apostrophes are normalized too.
- Docs: added `docs/database.md` (it was linked from 9 places but missing), `docs/local-testing.md` and `docs/phase2-plan.md`.
- Docs: roadmap, README, sign-off, configuration, operations and architecture now match the code (Observe keys are optional, the `Dockerfile` exists, the chunking and ownership migration is committed). Phase 1 is marked as built and verified locally, with the 2-week soak still open.
- Added `.env.example` and `.gitignore`.

## 2026-12-03
- Phase 1 verification: eval 20/20, baseline 10/10, 200-request soak.
