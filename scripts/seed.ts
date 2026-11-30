import { readFileSync } from 'node:fs';

const BASE = process.env.BASE_URL ?? 'http://localhost:8080';
const TOKEN = process.env.TOKEN;

if (!TOKEN) {
  console.error('Set the TOKEN env var (JWT).');
  process.exit(1);
}

const docs: { key: string; content: string }[] = JSON.parse(
  readFileSync('eval/documents.json', 'utf8'),
);

for (const d of docs) {
  const res = await fetch(`${BASE}/ai/documents`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ content: d.content, source: d.key }),
  });

  if (!res.ok) {
    console.error(`FAILED ${d.key}: HTTP ${res.status}`);
    console.error(await res.text());
    process.exit(1);
  }

  const out = (await res.json()) as { id: number; chunks: number };
  console.log(`id=${out.id}  chunks=${out.chunks}  ${d.key}`);
}

console.log(`\nIngested ${docs.length} documents.`);