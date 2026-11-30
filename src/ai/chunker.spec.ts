import { describe, expect, it } from 'vitest';
import { chunkText, splitSentences } from './chunker.js';

describe('splitSentences', () => {
  it('splits on sentence punctuation and normalizes whitespace', () => {
    expect(splitSentences('One.  Two!\nThree?  ')).toEqual(['One.', 'Two!', 'Three?']);
  });

  it('does not split decimals or numbers', () => {
    expect(splitSentences('It costs 8.5 percent. Done.')).toEqual([
      'It costs 8.5 percent.',
      'Done.',
    ]);
  });
});

describe('chunkText', () => {
  it('returns no chunks for empty text', () => {
    expect(chunkText('   ')).toEqual([]);
  });

  it('keeps short text as one chunk', () => {
    expect(chunkText('Short policy text.', { maxChars: 100, overlapSentences: 1 })).toEqual([
      'Short policy text.',
    ]);
  });

  it('packs sentences up to maxChars', () => {
    const text = 'Aaaa aaaa. Bbbb bbbb. Cccc cccc. Dddd dddd.';
    const chunks = chunkText(text, { maxChars: 22, overlapSentences: 0 });
    expect(chunks).toEqual(['Aaaa aaaa. Bbbb bbbb.', 'Cccc cccc. Dddd dddd.']);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(22);
  });

  it('repeats the last sentence of a chunk at the start of the next one', () => {
    const text = 'Aaaa aaaa. Bbbb bbbb. Cccc cccc. Dddd dddd.';
    const chunks = chunkText(text, { maxChars: 22, overlapSentences: 1 });
    expect(chunks).toEqual([
      'Aaaa aaaa. Bbbb bbbb.',
      'Bbbb bbbb. Cccc cccc.',
      'Cccc cccc. Dddd dddd.',
    ]);
  });

  it('hard-splits a sentence longer than maxChars on word boundaries', () => {
    const text = 'word '.repeat(30).trim() + '.';
    const chunks = chunkText(text, { maxChars: 40, overlapSentences: 1 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(40);
  });

  it('never loses a sentence', () => {
    const text = Array.from({ length: 12 }, (_, i) => `Sentence number ${i} is here.`).join(' ');
    const joined = chunkText(text, { maxChars: 80, overlapSentences: 1 }).join(' ');
    for (let i = 0; i < 12; i++) expect(joined).toContain(`Sentence number ${i} is here.`);
  });
});
