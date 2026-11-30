# Benchmarks

Cost and latency baseline for `POST /ai/ask/stream`. Produced with `scripts/baseline.ts` (see [testing](testing.md)). Date of run: 2026-11-19.

## Setup
| Item | Value |
| ---- | ----- |
| Chat model | openai/gpt-oss-120b |
| Provider | Groq |
| Embedding model | deepvk/USER-bge-m3 (local) |
| top-k | 5 |
| Similarity threshold | cosine distance <= 0.45 (`RAG_MAX_DISTANCE`) |
| Documents in DB | small test set (refund, shipping and support documents) |
| Input price | 0.15 USD per 1M tokens (check against the provider's current pricing) |
| Output price | 0.60 USD per 1M tokens (check against the provider's current pricing) |
| Machine | local development machine, one request at a time |

## Baseline (10 on-topic queries, threshold 0.45)
| Metric | Value |
| ------ | ----- |
| Queries ok | 10 / 10 |
| P50 latency | 813 ms |
| P95 latency | 1285 ms |
| Average latency | about 885 ms |
| Average prompt tokens | 141 |
| Average completion tokens | 86 |
| Average cost per query | 0.000073 USD (about 0.07 USD per 1,000 queries) |

With only 10 queries, P95 is the slowest single query, so treat it as a rough number.

### Per query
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

The most expensive and slowest query ("store credit") is worth checking in `baseline-results.csv` for its prompt and completion token split. `gpt-oss-120b` is a reasoning model, so output tokens include hidden reasoning.

## Off-topic queries (threshold check)
All 4 off-topic questions were filtered out: no document was within the threshold, so the service answered `No relevant documents found.` without calling the LLM (no token cost).

| Question | Result |
| -------- | ------ |
| What is the capital of France? | filtered |
| Who won the 2022 World Cup? | filtered |
| How do I bake a chocolate cake? | filtered |
| Explain quantum computing in one sentence. | filtered |

## Threshold notes
- On-topic top distances ranged from 0.229 to 0.411. In earlier manual tests, unrelated documents had distances of 0.51 and above.
- The threshold of 0.45 sits between those two groups, but the margin above the highest on-topic query (0.411, "time zone") is only about 0.04. A differently phrased question could be filtered by mistake.
- The distances of the filtered off-topic documents were not recorded, so the lower end of the "unrelated" range is based on the earlier manual tests only.
- Smoke test before the threshold (one query, 4 documents sent as context): 212 prompt tokens. Average prompt tokens with the threshold: 141. These are different questions, so this is a hint, not a controlled comparison.

## Limitations of this baseline
- No run with the threshold disabled, so there is no controlled before/after comparison yet.
- Small document set and only 10 queries.
- Sequential requests only; no load test.

## Evaluation results
Produced with `scripts/eval.ts` (see [testing](testing.md#evaluation-eval-set)): 20 questions, 15 on-topic and 5 off-topic.

| Label | Date | Chunking | Overall | On-topic | Off-topic | Retrieval hit | P50 | P95 |
| ----- | ---- | -------- | ------- | -------- | --------- | ------------- | --- | --- |
| before-chunking | 2026-11-19 | none | 19/20 | 14/15 | 5/5 | not valid (see below) | 877 ms | 1298 ms |
| after-chunking | 2026-11-30 | 500 chars, 1 sentence overlap | 20/20 | 15/15 | 5/5 | 15/15 | 986 ms | 2429 ms |

`before-chunking`:
- The only failure was q13 ("Which products cannot be shipped internationally?"). The answer is one sentence in the middle of the 830-character international shipping guide. No document was within the 0.45 threshold, so the service answered `No relevant documents found.` This is the case chunking fixes ([ADR-0007](adr/0007-document-chunking.md)).
- `Retrieval hit` showed 0/15 because the dataset compared database ids, and the real ids were shifted by documents inserted earlier. The answers show retrieval worked for 14 of 15. Since 2026-11-30 the dataset checks document keys instead.
- Latencies are for the non-streaming `/ai/ask`; the fastest results are questions that were filtered and made no chat call, so P50 and P95 are not comparable with the stream baseline above.

`after-chunking`:
- q13 now passes: the sentence about batteries, liquids, perfumes and aerosols is in its own chunk (`international-shipping`, chunk 1), which is within the threshold.
- `Retrieval hit` is 15/15 and is now a valid number, because the dataset checks document keys (`expectedSources`).
- Off-topic questions are still all rejected, so chunking did not let unrelated text through.
- Seeding gave 18 chunks for 12 documents: 9 short documents stayed one chunk each, the 3 long ones became 3 chunks each.
- P95 (2429 ms) comes from the first request of the run (q01), which includes warm-up. The slowest request was q11 at 3135 ms. With 20 requests, P95 is the second-slowest request, so one slow call moves it a lot. P50 (986 ms) is close to the earlier run.

## Stream baseline after chunking (2026-11-30)
Same script, questions, model and prices as the first baseline. The document set is different: the first baseline used a small manual test set, this run used the 12 eval documents (18 chunks).

| Metric | 2026-11-19 (no chunking) | 2026-11-30 (chunking) |
| ------ | ------------------------ | --------------------- |
| Queries ok | 10 / 10 | 10 / 10 |
| P50 latency | 813 ms | 1043 ms |
| P95 latency | 1285 ms | 1520 ms |
| Average prompt tokens | 141 | 255 |
| Average completion tokens | 86 | 100 |
| Average cost per query | 0.000073 USD | 0.000098 USD (about 0.10 USD per 1,000 queries) |
| Off-topic filtered | 4 / 4 | 4 / 4 |

Notes:
- The top distances of all 10 on-topic questions are the same as before (0.229 to 0.411). These questions match short documents, which are still one chunk each, so their vectors did not change.
- Prompt tokens went up from 141 to 255. The likely cause is the larger document set: with 12 documents more chunks pass the 0.45 threshold and go into the prompt. This is not a controlled comparison, because the document set changed together with chunking.
- The higher latency fits the larger prompts, but it comes from one run each on a local machine. Treat it as a hint, not a measured regression.
- Cost is still very low: about 0.10 USD per 1,000 queries.

## Vector index (HNSW)
Run on 2026-11-30 with 18 real chunks plus 20,000 synthetic chunks (random unit vectors, `source = 'synthetic'`), so 20,018 rows. Full table and notes: [ADR-0008](adr/0008-hnsw-index.md).

| Metric | Without index | With HNSW |
| ------ | ------------- | --------- |
| Plan | Seq Scan + top-N heapsort | Index Scan using `Chunk_embedding_hnsw_idx` |
| Top-5 query execution time | 66.1 ms | 1.9 ms |
| Buffers (shared hit) | 67,004 | 1,181 |
| recall@5, real queries (18) | 1.000 (exact) | 1.000 |
| recall@5, random queries (50) | 1.000 (exact) | 0.156 (see ADR-0008) |
| Index build time / size | n/a | 38.3 s / 156 MB (table total 265 MB) |
| Eval | 20/20 | 19/20 as recorded; 20/20 after the scorer fix (see below) |
| Stream baseline P50 / P95 | 1058 ms / 1594 ms | 851 ms / 2522 ms |
| Average cost per query | 0.000090 USD | 0.000092 USD |

- The eval failure after HNSW (q02) was a scoring problem, not a retrieval problem. The right document (`shipping-basic`) was the top source and the answer was correct, but the model wrote `3-5` with a non-breaking hyphen (U+2011) and narrow no-break spaces. The scorer only unified U+2013 and U+2014. It now unifies U+2010 to U+2015 and U+2212. Re-score from the saved answers, or re-run `yarn eval`, to confirm 20/20.
- The stream P95 (2522 ms) is one slow query: its time to first token was 2491 ms, which is the chat model, not the database. The vector query itself takes about 2 ms, so the index changes latency only at large table sizes.
- The synthetic chunks must be removed after measuring (`scripts/sql/cleanup-synthetic.sql`).

## Next
- Log the number of chunks sent per query, to confirm where the extra prompt tokens come from.
- Consider a lower top-k or deduplicating chunks of the same document if prompt size matters.
- Log the distances of filtered documents to tune the threshold with more data.
- Run the module for 2 weeks in a test environment and check memory use, P95 latency and cost (the soak test in the roadmap).
