import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const BASE = process.env.BASE_URL ?? 'http://localhost:8080';
const TOKEN = process.env.TOKEN;
const LABEL =
  process.env.LABEL ??
  new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

if (!TOKEN) {
  console.error('Set the TOKEN env var (JWT).');
  process.exit(1);
}

type Case = {
  id: string;
  question: string;
  shouldAnswer: boolean;
  expectedContains?: (string | string[])[];
  /** Document keys (source) that must appear in the retrieved sources. */
  expectedSources?: string[];
};

type AskResponse = {
  answer: string;
  sources: { id: number; chunkId: number; source: string | null; distance: number }[];
};

const cases: Case[] = JSON.parse(readFileSync('eval/dataset.json', 'utf8'));

/** Lowercase, remove markdown, unify dashes, drop thousands separators. */
function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[*_`]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-') // hyphen, non-breaking hyphen, en/em dash, minus
    .replace(/(\d),(\d)/g, '$1$2')
    .replace(/[\u2018\u2019]/g, "'") // curly apostrophes
    .replace(/(\d)\s+%/g, '$1%') // "8 %" -> "8%"
    .replace(/\s+/g, ' ');
}

function containsAll(answer: string, expected: (string | string[])[]): boolean {
  const a = normalize(answer);
  return expected.every((e) =>
    (Array.isArray(e) ? e : [e]).some((alt) => a.includes(normalize(alt))),
  );
}

const DONT_KNOW =
  /(do not know|don't know|not (in|provided|mentioned)|no relevant|cannot find|can't find|no information)/i;

async function ask(question: string): Promise<AskResponse> {
  const res = await fetch(`${BASE}/ai/ask`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ question }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as AskResponse;
}

type Result = {
  id: string;
  question: string;
  shouldAnswer: boolean;
  answerOk: boolean;
  retrievalOk: boolean | null; // null for off-topic
  topDistance: number | null;
  sourceIds: number[];
  sourceKeys: (string | null)[];
  latencyMs: number;
  answer: string;
  error?: string;
};

const results: Result[] = [];

for (const c of cases) {
  const start = performance.now();
  try {
    const out = await ask(c.question);
    const latencyMs = performance.now() - start;
    const sourceIds = out.sources.map((s) => s.id);
    const sourceKeys = out.sources.map((s) => s.source);

    let answerOk: boolean;
    let retrievalOk: boolean | null = null;

    if (c.shouldAnswer) {
      answerOk = containsAll(out.answer, c.expectedContains ?? []);
      retrievalOk = (c.expectedSources ?? []).some((k) => sourceKeys.includes(k));
    } else {
      // Correct if nothing was retrieved or the model says it does not know.
      answerOk = out.sources.length === 0 || DONT_KNOW.test(out.answer);
    }

    results.push({
      id: c.id,
      question: c.question,
      shouldAnswer: c.shouldAnswer,
      answerOk,
      retrievalOk,
      topDistance: out.sources[0]?.distance ?? null,
      sourceIds,
      sourceKeys,
      latencyMs,
      answer: out.answer,
    });
    console.log(
      `${answerOk ? 'PASS' : 'FAIL'}  ${c.id}  ${Math.round(latencyMs)}ms  ${c.question}`,
    );
  } catch (err) {
    results.push({
      id: c.id,
      question: c.question,
      shouldAnswer: c.shouldAnswer,
      answerOk: false,
      retrievalOk: c.shouldAnswer ? false : null,
      topDistance: null,
      sourceIds: [],
      sourceKeys: [],
      latencyMs: performance.now() - start,
      answer: '',
      error: (err as Error).message,
    });
    console.error(`ERROR ${c.id}: ${(err as Error).message}`);
  }
}

const on = results.filter((r) => r.shouldAnswer);
const off = results.filter((r) => !r.shouldAnswer);
const passed = results.filter((r) => r.answerOk).length;
const lat = results.map((r) => r.latencyMs).sort((a, b) => a - b);
const pct = (p: number) =>
  lat[Math.min(lat.length - 1, Math.ceil(p * lat.length) - 1)];

console.log('\n--- Failures ---');
for (const r of results.filter((x) => !x.answerOk)) {
  console.log(`${r.id} ${r.question}`);
  console.log(`  sources: [${r.sourceKeys.join(', ')}] top=${r.topDistance?.toFixed(3) ?? 'none'}`);
  console.log(`  answer: ${r.answer.slice(0, 160)}${r.error ? ` (error: ${r.error})` : ''}`);
}

console.log(`\n--- Summary (${LABEL}) ---`);
console.log(`Overall:        ${passed}/${results.length}`);
console.log(`On-topic:       ${on.filter((r) => r.answerOk).length}/${on.length}`);
console.log(`Off-topic:      ${off.filter((r) => r.answerOk).length}/${off.length}`);
console.log(`Retrieval hit:  ${on.filter((r) => r.retrievalOk).length}/${on.length}`);
console.log(`P50 latency:    ${Math.round(pct(0.5))} ms`);
console.log(`P95 latency:    ${Math.round(pct(0.95))} ms`);

mkdirSync('eval/results', { recursive: true });
writeFileSync(
  `eval/results/${LABEL}.json`,
  JSON.stringify({ label: LABEL, passed, total: results.length, results }, null, 2),
);
console.log(`Saved: eval/results/${LABEL}.json`);