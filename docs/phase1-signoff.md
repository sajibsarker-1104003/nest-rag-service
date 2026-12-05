# Phase 1 Sign-Off Report & Local Testing Guide

- **Project:** `nest-rag-service`
- **Target Phase:** Phase 1 (Months 0–3) — AI Backend Integration
- **Verified Date:** 2026-12-03
- **Status:** Built and verified locally. One roadmap criterion is still open: the 2-week run without memory leaks (see sections 4 and 5)

## 1. Deliverable Verification Matrix

| Roadmap Requirement | Implementation | Verification Evidence |
| ------------------- | -------------- | --------------------- |
| `ai` module in NestJS + PostgreSQL stack | `src/ai/ai.module.ts`, `ai.controller.ts`, `ai.service.ts` | Modular NestJS architecture; strict DTO validation (`ValidationPipe`) |
| `pgvector` storage & similarity search | `prisma/docs/contract.prisma` (`pgvector.Vector(1024)`), `scripts/sql/hnsw-index.sql` | Cosine distance (`<=>`), HNSW index (`m=16`, `ef_construction=64`), 1.9 ms top-5 search on 20,018 chunks |
| Document chunking & RAG prompt assembly | `src/ai/chunker.ts`, `AiService.retrieve()`, `buildMessages()` | Sentence-aware chunking (500 chars, 1-sentence overlap) + distance threshold (`0.45`) |
| Document Q&A (`POST /ai/ask` & `POST /ai/ask/stream`) | SSE streaming (`sources` -> `token`* -> `done`) + JSON endpoint | `AbortController` cancels upstream LLM calls on client disconnect |
| Auth & error handling integrity on SSE | `JwtAuthGuard` + `llm-errors.ts` | Invalid JWT returns `401` JSON; bad input returns `400` JSON; upstream failures map to `503` / SSE `error` |
| Cost & latency baseline (10 real queries) | `scripts/baseline.ts` -> `baseline-results.csv` | **P50:** 869 ms, **P95:** 1277 ms, **Avg Cost:** `$0.000089` / query (`10/10` ok) |
| 20-question automated quality evaluation | `scripts/eval.ts` + `eval/dataset.json` (`phase1-local`) | **20/20 pass** (15/15 on-topic, 5/5 off-topic rejected, 15/15 retrieval hit, P50 915 ms, P95 1345 ms) |
| Sustained load check (short) | `scripts/soak.ts` -> `soak-results.csv` + `soak-summary.md` | **200/200** completed (`0.00%` failure rate, 10.42 min), P50 2989 ms, P95 3606 ms, avg cost `$0.000093` |

## 2. Verified Local Run Summary (2026-12-03)

- **Seed (`yarn seed`):** 12 documents ingested into `analytics_db` (chunks 1 to 3 per document).
- **Eval (`LABEL=phase1-local yarn eval`):** Overall `20/20`, On-topic `15/15`, Off-topic `5/5`, Retrieval hit `15/15`, P50 `915 ms`, P95 `1345 ms`.
- **Baseline (`yarn baseline`):** Queries ok `10/10`, P50 `869 ms`, P95 `1277 ms`, Avg prompt tokens `255`, Avg completion tokens `84`, Avg cost/query `$0.000089` (at `$0.15/1M` input, `$0.60/1M` output).
- **Soak (`DURATION_MIN=0 REQUESTS=200 yarn soak`):** Completed `200/200` (`0.00%` failure rate) in `10.42 min`, P50 `2989 ms`, P95 `3606 ms`, P99 `4069 ms`, Avg latency `2913 ms`, Avg prompt tokens `258`, Avg completion tokens `91`, Avg cost/query `$0.000093`, Total estimated cost `$0.0187`.

## 3. Next steps after this report
Phase 2 plan: [phase2-plan](phase2-plan.md). Open Phase 1 items: [roadmap](roadmap.md#open-items-before-phase-1-is-fully-closed).

## 4. Memory check (2026-12-05)
Single 200-request soak against `yarn start` (no watch), RSS sampled every 30 s: 169 MB fresh, 204 MB peak, 197 MB at the end and idle after. Steps got smaller; no steady climb in 10 minutes. Details: [benchmarks](benchmarks.md#latency-under-sustained-load). The 2-week run is set up in [soak-2week](soak-2week.md) and still has to be done.

## 5. What this report does not prove
- The roadmap asks for 2 weeks in a test environment without memory leaks. The soak above ran 200 requests in 10.4 minutes, one at a time, and RSS was recorded only in the later 10-minute check (section 4). It shows no failures for those runs only.
- Numbers are from one local machine and a small document set (12 documents). The HNSW timing used synthetic data.
- Retrieval with several users has not been tested ([ADR-0009](adr/0009-document-ownership.md)).

## 6. Quick Local Verification Commands

Full guide: [local-testing](local-testing.md).

```bash
cp .env.example .env
yarn install
yarn lint
yarn test
yarn test:e2e
docker compose up -d
yarn contract:emit && yarn db:update && yarn db:verify
docker exec -i ai-phase1-analytics-postgres psql -U postgres -d analytics_db < scripts/sql/hnsw-index.sql
yarn start:dev
```
