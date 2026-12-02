# Soak test summary

Generated: 2026-12-02T18:16:51.640Z

## Config
| Item | Value |
| ---- | ----- |
| URL | http://localhost:8080/ai/ask/stream |
| Duration (min) | n/a (request-count mode) |
| Max requests | 200 |
| Concurrency | 1 |
| Interval between requests (ms) | 200 |
| Input price ($/1M) | 0.15 |
| Output price ($/1M) | 0.6 |

## Results
| Metric | Value |
| ------ | ----- |
| Elapsed | 10.42 min |
| Completed | 200 |
| OK | 200 |
| Failures | 0 |
| Failure rate | 0.00% |
| P50 latency | 2989 ms |
| P95 latency | 3606 ms |
| P99 latency | 4069 ms |
| Avg latency | 2913 ms |
| Avg prompt tokens | 258 |
| Avg completion tokens | 91 |
| Avg cost / query | $0.000093 |
| Total estimated cost | $0.0187 |

## Memory-leak checklist (manual, required for Phase 1 assessment)
1. Before the soak: note RSS / heap of the API process (`ps -o rss= -p <pid>` or `docker stats`).
2. During: sample every 5–10 minutes. RSS should not grow unbounded; small fluctuations are normal.
3. After: RSS should return close to the baseline after GC / idle (allow a few minutes). Sustained climb of >20–30% over a multi-hour run without plateau is a red flag.
4. Also watch NestJS Observe (or your APM) for rising open handles, event-loop lag, or growing heap.
5. Attach the before/after numbers and this summary to the Phase 1 assessment notes.

## Files
- Raw samples: `soak-results.csv`
- This summary: `soak-summary.md`

## Pass criteria (Phase 1)
- Failure rate under load < 1% (excluding intentional client disconnect tests).
- P95 latency remains in the same order of magnitude as the short baseline in `docs/benchmarks.md`.
- No clear memory leak over a multi-hour (ideally ~2 week intermittent) soak in a test environment.
