/**
 * Soak / load test for memory-leak detection and sustained P95 latency + cost.
 *
 * Runs repeated /ai/ask/stream requests for a configurable duration (or fixed
 * request count), samples process memory if run against a local Node process
 * via an optional /debug/memory endpoint is not required — instead we sample
 * the *client* side lightly and rely on the operator watching the server with
 * `docker stats`, `ps`, or NestJS Observe.
 *
 * For true server-side heap tracking without extra endpoints, run the API under
 * `node --expose-gc --max-old-space-size=...` and use an external monitor, or
 * attach Observe metrics. This script focuses on:
 *   - sustained request load
 *   - latency distribution (P50 / P95 / P99) over the whole run
 *   - per-query cost accumulation
 *   - simple growth heuristics from response timing + failure rate
 *
 * Usage (API must already be running and seeded):
 *   TOKEN=... IN_PRICE_PER_M=0.15 OUT_PRICE_PER_M=0.60 \
 *     yarn soak
 *
 * Optional env:
 *   URL                 default http://localhost:8080/ai/ask/stream
 *   DURATION_MIN        default 30 (minutes). Set 0 to use REQUESTS only.
 *   REQUESTS            default 200. Used when DURATION_MIN=0, otherwise upper bound.
 *   CONCURRENCY         default 1 (sequential). Keep low for realistic single-instance test.
 *   INTERVAL_MS         pause between batches (default 200)
 *   SAMPLE_EVERY        log summary every N completed requests (default 20)
 *   OUT_CSV             default soak-results.csv
 *   OUT_SUMMARY         default soak-summary.md
 */

import { writeFileSync } from 'node:fs';

const URL = process.env.URL ?? 'http://localhost:8080/ai/ask/stream';
const TOKEN = process.env.TOKEN;
const IN_PRICE = Number(process.env.IN_PRICE_PER_M);
const OUT_PRICE = Number(process.env.OUT_PRICE_PER_M);
const DURATION_MIN = Number(process.env.DURATION_MIN ?? '30');
const REQUESTS = Number(process.env.REQUESTS ?? '200');
const CONCURRENCY = Math.max(1, Number(process.env.CONCURRENCY ?? '1'));
const INTERVAL_MS = Number(process.env.INTERVAL_MS ?? '200');
const SAMPLE_EVERY = Math.max(1, Number(process.env.SAMPLE_EVERY ?? '20'));
const OUT_CSV = process.env.OUT_CSV ?? 'soak-results.csv';
const OUT_SUMMARY = process.env.OUT_SUMMARY ?? 'soak-summary.md';

if (!TOKEN || Number.isNaN(IN_PRICE) || Number.isNaN(OUT_PRICE)) {
  console.error(
    'Set TOKEN, IN_PRICE_PER_M and OUT_PRICE_PER_M. Example:\n' +
      '  TOKEN=$TOKEN IN_PRICE_PER_M=0.15 OUT_PRICE_PER_M=0.60 yarn soak',
  );
  process.exit(1);
}

const questions = [
  'How many days do I have to get a refund?',
  'What happens after 30 days for refunds?',
  'How long does standard delivery take?',
  'How much extra is express delivery?',
  'What are the support hours?',
  'Which days is support available?',
  'What is the support email?',
  'Can I get store credit instead of a refund?',
  'Is express delivery available in Bangladesh?',
  'What time zone does support use?',
];

type Done = {
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  ttftMs?: number;
  latencyMs: number;
};

type Sample = {
  i: number;
  question: string;
  ok: boolean;
  topDistance?: number;
  promptTokens?: number;
  completionTokens?: number;
  ttftMs?: number;
  latencyMs?: number;
  costUsd?: number;
  error?: string;
  at: string;
};

function parseDone(sse: string): Done | null {
  for (const block of sse.split('\n\n')) {
    if (!block.startsWith('event: done')) continue;
    const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
    if (dataLine) return JSON.parse(dataLine.slice(6));
  }
  return null;
}

function parseTopDistance(sse: string): number | null {
  const block = sse.split('\n\n').find((b) => b.startsWith('event: sources'));
  const line = block?.split('\n').find((l) => l.startsWith('data: '));
  const sources: { distance: number }[] = line ? JSON.parse(line.slice(6)) : [];
  return sources.length ? sources[0].distance : null;
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const idx = Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1);
  return sorted[idx];
}

function avg(a: number[]): number {
  return a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
}

async function ask(q: string): Promise<string> {
  const res = await fetch(URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ question: q }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
  }
  return res.text();
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

const samples: Sample[] = [];
const start = Date.now();
const endAt =
  DURATION_MIN > 0 ? start + DURATION_MIN * 60_000 : Number.POSITIVE_INFINITY;
let nextIndex = 0;
let completed = 0;
let failures = 0;

async function oneRequest(i: number): Promise<void> {
  const q = questions[i % questions.length];
  const at = new Date().toISOString();
  try {
    const text = await ask(q);
    const done = parseDone(text);
    const top = parseTopDistance(text);

    if (!done || done.promptTokens == null || done.completionTokens == null) {
      failures += 1;
      samples.push({
        i,
        question: q,
        ok: false,
        error: 'missing usage in done event',
        at,
      });
      return;
    }

    const cost =
      (done.promptTokens * IN_PRICE + done.completionTokens * OUT_PRICE) / 1e6;

    samples.push({
      i,
      question: q,
      ok: true,
      topDistance: top ?? undefined,
      promptTokens: done.promptTokens,
      completionTokens: done.completionTokens,
      ttftMs: done.ttftMs,
      latencyMs: done.latencyMs,
      costUsd: cost,
      at,
    });
  } catch (err) {
    failures += 1;
    samples.push({
      i,
      question: q,
      ok: false,
      error: (err as Error).message,
      at,
    });
  } finally {
    completed += 1;
  }
}

function printProgress() {
  const ok = samples.filter((s) => s.ok);
  const lats = ok
    .map((s) => s.latencyMs!)
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  const costs = ok.map((s) => s.costUsd!).filter((n) => Number.isFinite(n));
  const elapsedMin = ((Date.now() - start) / 60_000).toFixed(1);
  console.log(
    `[${elapsedMin}m] completed=${completed} ok=${ok.length} fail=${failures} ` +
      `P50=${Math.round(percentile(lats, 0.5)) || '-'}ms ` +
      `P95=${Math.round(percentile(lats, 0.95)) || '-'}ms ` +
      `avgCost=$${avg(costs).toFixed(6) || '-'}`,
  );
}

async function worker() {
  while (true) {
    if (Date.now() >= endAt) break;
    if (DURATION_MIN === 0 && nextIndex >= REQUESTS) break;

    const i = nextIndex++;
    if (DURATION_MIN === 0 && i >= REQUESTS) break;

    await oneRequest(i);

    if (completed % SAMPLE_EVERY === 0) printProgress();
    if (INTERVAL_MS > 0) await sleep(INTERVAL_MS);
  }
}

console.log(
  `Soak start: durationMin=${DURATION_MIN || 'n/a'} maxRequests=${REQUESTS} ` +
    `concurrency=${CONCURRENCY} intervalMs=${INTERVAL_MS}`,
);
console.log(`Target: ${URL}`);
console.log(
  'Watch the API process memory with: docker stats | ps -o rss,pid,cmd | Observe dashboard',
);
console.log('');

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

// Final summary
const ok = samples.filter((s) => s.ok);
const lats = ok
  .map((s) => s.latencyMs!)
  .filter((n) => Number.isFinite(n))
  .sort((a, b) => a - b);
const costs = ok.map((s) => s.costUsd!).filter((n) => Number.isFinite(n));
const promptTokens = ok
  .map((s) => s.promptTokens!)
  .filter((n) => Number.isFinite(n));
const completionTokens = ok
  .map((s) => s.completionTokens!)
  .filter((n) => Number.isFinite(n));
const elapsedMs = Date.now() - start;
const elapsedMin = elapsedMs / 60_000;

const p50 = percentile(lats, 0.5);
const p95 = percentile(lats, 0.95);
const p99 = percentile(lats, 0.99);
const avgLat = avg(lats);
const avgCost = avg(costs);
const totalCost = costs.reduce((a, b) => a + b, 0);

const csvHeader =
  'i,ok,question,topDistance,promptTokens,completionTokens,ttftMs,latencyMs,costUsd,error,at';
const csvRows = samples.map((s) =>
  [
    s.i,
    s.ok ? 1 : 0,
    `"${s.question.replaceAll('"', '""')}"`,
    s.topDistance?.toFixed(3) ?? '',
    s.promptTokens ?? '',
    s.completionTokens ?? '',
    s.ttftMs != null ? Math.round(s.ttftMs) : '',
    s.latencyMs != null ? Math.round(s.latencyMs) : '',
    s.costUsd != null ? s.costUsd.toFixed(6) : '',
    s.error ? `"${s.error.replaceAll('"', '""')}"` : '',
    s.at,
  ].join(','),
);
writeFileSync(OUT_CSV, [csvHeader, ...csvRows].join('\n'));

const summary = `# Soak test summary

Generated: ${new Date().toISOString()}

## Config
| Item | Value |
| ---- | ----- |
| URL | ${URL} |
| Duration (min) | ${DURATION_MIN || 'n/a (request-count mode)'} |
| Max requests | ${REQUESTS} |
| Concurrency | ${CONCURRENCY} |
| Interval between requests (ms) | ${INTERVAL_MS} |
| Input price ($/1M) | ${IN_PRICE} |
| Output price ($/1M) | ${OUT_PRICE} |

## Results
| Metric | Value |
| ------ | ----- |
| Elapsed | ${elapsedMin.toFixed(2)} min |
| Completed | ${completed} |
| OK | ${ok.length} |
| Failures | ${failures} |
| Failure rate | ${((failures / Math.max(1, completed)) * 100).toFixed(2)}% |
| P50 latency | ${Number.isFinite(p50) ? Math.round(p50) + ' ms' : 'n/a'} |
| P95 latency | ${Number.isFinite(p95) ? Math.round(p95) + ' ms' : 'n/a'} |
| P99 latency | ${Number.isFinite(p99) ? Math.round(p99) + ' ms' : 'n/a'} |
| Avg latency | ${Number.isFinite(avgLat) ? Math.round(avgLat) + ' ms' : 'n/a'} |
| Avg prompt tokens | ${Number.isFinite(avg(promptTokens)) ? Math.round(avg(promptTokens)) : 'n/a'} |
| Avg completion tokens | ${Number.isFinite(avg(completionTokens)) ? Math.round(avg(completionTokens)) : 'n/a'} |
| Avg cost / query | ${Number.isFinite(avgCost) ? '$' + avgCost.toFixed(6) : 'n/a'} |
| Total estimated cost | ${Number.isFinite(totalCost) ? '$' + totalCost.toFixed(4) : 'n/a'} |

## Memory-leak checklist (manual, required for Phase 1 assessment)
1. Before the soak: note RSS / heap of the API process (\`ps -o rss= -p <pid>\` or \`docker stats\`).
2. During: sample every 5–10 minutes. RSS should not grow unbounded; small fluctuations are normal.
3. After: RSS should return close to the baseline after GC / idle (allow a few minutes). Sustained climb of >20–30% over a multi-hour run without plateau is a red flag.
4. Also watch NestJS Observe (or your APM) for rising open handles, event-loop lag, or growing heap.
5. Attach the before/after numbers and this summary to the Phase 1 assessment notes.

## Files
- Raw samples: \`${OUT_CSV}\`
- This summary: \`${OUT_SUMMARY}\`

## Pass criteria (Phase 1)
- Failure rate under load < 1% (excluding intentional client disconnect tests).
- P95 latency remains in the same order of magnitude as the short baseline in \`docs/benchmarks.md\`.
- No clear memory leak over a multi-hour (ideally ~2 week intermittent) soak in a test environment.
`;

writeFileSync(OUT_SUMMARY, summary);

console.log('\n--- Final summary ---');
console.log(`Elapsed: ${elapsedMin.toFixed(2)} min`);
console.log(`Completed: ${completed}  ok=${ok.length}  fail=${failures}`);
console.log(`P50: ${Math.round(p50) || '-'} ms`);
console.log(`P95: ${Math.round(p95) || '-'} ms`);
console.log(`P99: ${Math.round(p99) || '-'} ms`);
console.log(`Avg cost/query: $${Number.isFinite(avgCost) ? avgCost.toFixed(6) : '-'}`);
console.log(`Total cost: $${Number.isFinite(totalCost) ? totalCost.toFixed(4) : '-'}`);
console.log(`Saved: ${OUT_CSV}, ${OUT_SUMMARY}`);
