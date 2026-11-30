export type ChunkOptions = {
  /** Target maximum characters per chunk. */
  maxChars: number;
  /** Number of trailing sentences repeated at the start of the next chunk. */
  overlapSentences: number;
};

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = {
  maxChars: 500,
  overlapSentences: 1,
};

/** Split text into sentences on ., ! or ? followed by whitespace. */
export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter((s) => s.length > 0);
}

/** Hard-split a single sentence that is longer than maxChars, on word boundaries. */
function splitLongSentence(sentence: string, maxChars: number): string[] {
  const parts: string[] = [];
  let current = '';
  for (const word of sentence.split(' ')) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > maxChars && current) {
      parts.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) parts.push(current);
  return parts;
}

/**
 * Sentence-aware chunking.
 * - Text up to maxChars stays one chunk.
 * - Otherwise sentences are packed into chunks of at most maxChars,
 *   and the last `overlapSentences` sentences are repeated in the next chunk.
 */
export function chunkText(
  text: string,
  options: ChunkOptions = DEFAULT_CHUNK_OPTIONS,
): string[] {
  const { maxChars, overlapSentences } = options;
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const sentences = splitSentences(normalized).flatMap((s) =>
    s.length > maxChars ? splitLongSentence(s, maxChars) : [s],
  );

  const chunks: string[] = [];
  let current: string[] = [];

  const length = (parts: string[]) => parts.join(' ').length;

  for (const sentence of sentences) {
    if (current.length && length([...current, sentence]) > maxChars) {
      chunks.push(current.join(' '));
      // Keep the overlap only if it still leaves room for the new sentence.
      let overlap = overlapSentences > 0 ? current.slice(-overlapSentences) : [];
      while (overlap.length && length([...overlap, sentence]) > maxChars) {
        overlap = overlap.slice(1);
      }
      current = overlap;
    }
    current.push(sentence);
  }
  if (current.length) chunks.push(current.join(' '));

  return chunks;
}
