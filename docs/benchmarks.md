# Benchmarks

Cost, latency and soak results for `POST /ai/ask/stream`.

- Short baseline: `scripts/baseline.ts` → `baseline-results.csv`
- Sustained load / memory soak helper: `scripts/soak.ts` → `soak-results.csv` + `soak-summary.md`

See [testing](testing.md) for how to run them.

**Latest runs:** 2026-12-03 (local eval `phase1-local`, baseline, and 200-request soak). The detailed per-query tables below are from the first baseline (2026-11-19, before chunking). Re-run after model, prompt, chunking or index changes and update this page.

## Run history
Same 10 on-topic questions every time, one request at a time, local machine. P95 with 10 samples is the slowest query.

| Run | Date | Eval | P50 | P95 | Avg cost / query | Notes |
| --- | ---- | ---- | --- | --- | ---------------- | ----- |
| Before chunking | 2026-11-19 | 19/20 (`before-chunking`) | 813 ms | 1285 ms | 0.000073 USD | One vector per document, small document set |
| After chunking | 2026-11-30 | 20/20 (`after-chunking`) | 1043 ms | 1520 ms | 0.000098 USD | 12 eval documents, 18 chunks |
| Before HNSW (20,018 chunks) | 2026-11-30 | 20/20 (`before-hnsw`) | 1058 ms | 1594 ms | n/a | Synthetic rows added; see [ADR-0008](adr/0008-hnsw-index.md) |
| After HNSW (20,018 chunks) | 2026-11-30 | 19/20 (`after-hnsw`), 20/20 after scorer fix | 851 ms | 2522 ms | 0.000092 USD | Matches `baseline-results.csv`; avg latency 1107 ms, avg 255 prompt / 90 completion tokens. The slow query ("express delivery cost", 2522 ms) is chat model time |

Cost for the first two rows and the latency of the before-HNSW row come from the earlier notes; only the last row can be recomputed from the `baseline-results.csv` in the repo.
Eval result files: `eval/results/*.json`.


## Setup (short baseline)
| Item | Value |
| ---- | ----- |
| Chat model | openai/gpt-oss-120b |
| Provider | Groq |
| Embedding model | deepvk/USER-bge-m3 (local) |
| top-k | 5 |
| Similarity threshold | cosine distance ≤ 0.45 (`RAG_MAX_DISTANCE`) |
| Documents in DB | small test set (refund, shipping and support documents) |
| Input price | 0.15 USD per 1M tokens (confirm against current provider pricing) |
| Output price | 0.60 USD per 1M tokens (confirm against current provider pricing) |
| Machine | local development machine, one request at a time |

## Short baseline — summary (10 on-topic queries)

| Metric | Value | Notes |
| ------ | ----- | ----- |
| Queries ok | 10 / 10 | |
| **P50 latency** | **813 ms** | Median end-to-end (TTFT + generation) |
| **P95 latency** | **1285 ms** | With only 10 samples this is the slowest query — treat as approximate |
| Average latency | ~885 ms | |
| Average prompt tokens | 141 | |
| Average completion tokens | 86 | Reasoning models may include hidden reasoning tokens |
| **Average cost per query** | **$0.000073** | ≈ **$0.07 per 1,000 queries** |
| Cost per 1M queries (extrapolated) | ~$73 | Order-of-magnitude only |

### How P95 is calculated
Latencies from successful on-topic runs are sorted ascending.  
P95 = value at index `ceil(0.95 * N) - 1` (same helper as in `scripts/baseline.ts` and `scripts/soak.ts`).  
With N=10, P95 equals the maximum observed latency. Prefer a soak run (N ≥ 50–200) for a stable P95.

### Per-query detail (short baseline)
| Question | Top distance | Latency (ms) | Cost (USD) |
| -------- | ------------ | ------------ | ---------- |
| How many days do I have to get a refund? | 0.246 | 783 | 0.000057 |
| What happens after 30 days for refunds? | 0.229 | 813 | 0.000065 |
| How long does standard delivery take? | 0.341 | 686 | 0.000052 |
| How much extra is express delivery? | 0.356 | 884 | 0.000052 |
| What are the support hours? | 0.297 | 798 | 0.000065 |
| Which days is support available? | 0.283 | 782 | 0.000062 |
| What is the support email? | 0.315 | 860 | 0.000053 |
| Can I get store credit instead of a refund? | 0.254 | 1285 | 0.000161 |
| Is express delivery available in Bangladesh? | 0.260 | 1011 | 0.000100 |
| What time zone does support use? | 0.411 | 945 | 0.000063 |

The slowest / most expensive query ("store credit") often has higher completion tokens (reasoning model). Inspect `baseline-results.csv` for the token split.

Raw numbers: `baseline-results.csv` (regenerate with `yarn baseline`).

## Off-topic queries (threshold check)
All listed off-topic questions were filtered: no chunk within distance 0.45 → response `No relevant documents found.` and **no LLM call** (zero token cost).

| Question | Result |
| -------- | ------ |
| What is the capital of France? | filtered |
| Who won the 2022 World Cup? | filtered |
| How do I bake a chocolate cake? | filtered |
| Explain quantum computing in one sentence. | filtered |

## Cost model (per query)
```
costUsd = (promptTokens * IN_PRICE_PER_M + completionTokens * OUT_PRICE_PER_M) / 1_000_000
```
Only successful LLM calls incur cost. Threshold-filtered asks cost ~0 (embedding + DB only).

Keep `IN_PRICE_PER_M` / `OUT_PRICE_PER_M` in sync with the provider when you re-baseline.

## Soak test (memory, sustained P95, cost)

Phase 1 assessment requires the module to run in a test environment without memory leaks, with P95 latency and per-query cost documented.

### Tooling
```bash
# Short baseline (already done; re-run after changes)
TOKEN=$TOKEN IN_PRICE_PER_M=0.15 OUT_PRICE_PER_M=0.60 yarn baseline

# Soak helper (default ~30 min sequential load)
TOKEN=$TOKEN IN_PRICE_PER_M=0.15 OUT_PRICE_PER_M=0.60 yarn soak

# Longer / request-count modes
DURATION_MIN=120 REQUESTS=2000 yarn soak          # ~2 hours
DURATION_MIN=0 REQUESTS=500 CONCURRENCY=2 yarn soak
```

Outputs:
- `soak-results.csv` — every sample
- `soak-summary.md` — P50/P95/P99, avg cost, failure rate, memory checklist

### Memory-leak verification procedure
1. Note API process RSS / heap **before** the soak (`ps -o rss= -p $(pgrep -f "node.*dist/main")` or `docker stats`).
2. Run soak (at least several hours; ideal intermittent load over ~2 weeks in a dedicated test env).
3. Sample RSS every 5–10 minutes. Small GC fluctuations are normal; a steady climb without plateau is a leak signal.
4. After load stops, allow a few minutes idle; RSS should return near the pre-soak baseline.
5. Cross-check NestJS Observe (or your APM) for open handles, event-loop lag, heap growth.
6. Record before/after numbers + the generated `soak-summary.md` as Phase 1 evidence.

### Pass criteria (Phase 1 assessment)
| Criterion | Target |
| --------- | ------ |
| Memory | No unbounded RSS/heap growth over multi-hour (or 2-week intermittent) run |
| Failure rate under load | < 1% (excluding intentional disconnect tests) |
| P95 latency | Same order of magnitude as short baseline (document the measured value) |
| Per-query cost | Documented average + total from soak; still in the ~$0.07 / 1k-queries ballpark at current prices |

## Later measurements (chunking / HNSW)

Earlier notes after expanding the document set and adding HNSW (see ADR-0008 for full tables):

- Prompt tokens rose when more chunks passed the threshold (larger corpus).
- HNSW reduced vector search from ~66 ms sequential to ~2 ms index scan at ~20k rows; end-to-end stream P95 remained dominated by the chat model TTFT, not the DB.
- Synthetic rows used for index benchmarks must be cleaned (`scripts/sql/cleanup-synthetic.sql`).

## Next improvements
- Log chunks-per-query to explain prompt-token variance.
- Consider lower top-k or same-document dedupe if prompt size matters.
- Log distances of filtered hits for threshold tuning.
- Keep re-running baseline + soak after retrieval/prompt/model changes and paste updated numbers here.


## Local 200-Request Soak & Baseline Run (2026-12-03)

- **Eval (`phase1-local`):** `20/20` overall (`15/15` on-topic, `5/5` off-topic, `15/15` retrieval hit), P50 `915 ms`, P95 `1345 ms`.
- **Baseline (`baseline-results.csv`):** `10/10` queries ok, P50 `869 ms`, P95 `1277 ms`, avg `255` prompt / `84` completion tokens, avg cost `$0.000089` / query.
- **Soak (`soak-summary.md`, 200 requests, concurrency 1, interval 200 ms):** `200/200` completed (`0.00%` failure rate) in `10.42 min`, P50 `2989 ms`, P95 `3606 ms`, P99 `4069 ms`, avg latency `2913 ms`, avg `258` prompt / `91` completion tokens, avg cost `$0.000093` / query, total estimated cost `$0.0187`.

## Latency under sustained load
Observed on 2026-12-05 (three 200-request soaks, one request at a time, 200 ms pause):
- P50 is about 1 s for the first 60 requests, then about 3 s until the end of the run. The same pattern appeared in all three runs.
- Right after a soak, on the same API process, `yarn baseline` gave P50 878 ms and P95 1286 ms (10/10 ok), so the API itself was not slower.
- Memory was flat during the run (below), so the slowdown is not a growing heap in the API.
- Likely cause: the chat provider slowing down under a steady request rate. This is not proven; the provider side was not measured. To check, log `ttftMs` against `latencyMs` per request, or call the provider directly in a loop.

Memory during the soak run (API started with `yarn start`, no watch mode, `scripts/memlog.sh`):

| Time | RSS |
| ---- | --- |
| Fresh start | 169 MB |
| Peak in the first 2.5 minutes | 204 MB |
| After the first drop (GC) | 187 MB |
| End of the soak (about 10 minutes) | 197 MB |
| Idle, after the soak | 197 MB |

RSS rose about 17% from a fresh start and the steps got smaller. It did not return to the fresh-start value after the run, which is normal for Node heap retention; only a longer run can show whether it keeps growing ([soak-2week](soak-2week.md)).

Soak run 2026-12-05 (200 requests, 9.85 min, 0 failures): P50 3003 ms, P95 3479 ms, P99 3801 ms, average cost 0.000094 USD per query.
Baseline right after (2026-12-05, clean database, 12 documents): P50 878 ms, P95 1286 ms, average cost 0.000090 USD per query, 10/10 ok.
