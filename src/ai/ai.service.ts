import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { PrismaService } from '../prisma/prisma.service.js';
import { chunkText, type ChunkOptions } from './chunker.js';

/** A retrieved chunk as reported to clients. `id` is the document id. */
export type Source = {
  id: number;
  chunkId: number;
  chunkIndex: number;
  source: string | null;
  distance: number;
};

export type AskStreamEvent =
  | { type: 'sources'; data: Source[] }
  | { type: 'token'; data: string }
  | {
      type: 'done';
      data: {
        model: string;
        promptTokens?: number;
        completionTokens?: number;
        ttftMs?: number;
        latencyMs: number;
      };
    };

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private embeddingClient: OpenAI;
  private chatClient: OpenAI;

  constructor(
    @Inject(ConfigService) private config: ConfigService,
    @Inject(PrismaService) private prisma: PrismaService,
  ) {
    // Local embedder (no API key needed)
    this.embeddingClient = new OpenAI({
      apiKey: 'not-needed',
      baseURL: this.config.get('EMBEDDING_BASE_URL') ?? 'http://localhost:8091/v1',
    });

    // Chat provider (Groq by default), OpenAI-compatible
    this.chatClient = new OpenAI({
      apiKey: this.config.getOrThrow('CHAT_API_KEY'),
      baseURL: this.config.get('CHAT_BASE_URL') ?? 'https://api.groq.com/openai/v1',
    });
  }

  private get chatModel(): string {
    return this.config.get<string>('CHAT_MODEL') ?? 'llama-3.3-70b-versatile';
  }

  /** Maximum cosine distance for a document to be used as context. */
  private get maxDistance(): number {
    return Number(this.config.get('RAG_MAX_DISTANCE') ?? 0.45);
  }

  private get chunkOptions(): ChunkOptions {
    return {
      maxChars: Number(this.config.get('RAG_CHUNK_SIZE') ?? 500),
      overlapSentences: Number(this.config.get('RAG_CHUNK_OVERLAP') ?? 1),
    };
  }

  /** Embed several texts in one request. Each vector must have 1024 dimensions. */
  private async embedMany(input: string[]): Promise<number[][]> {
    const res = await this.embeddingClient.embeddings.create({
      model: this.config.get('EMBEDDING_MODEL') ?? 'deepvk/USER-bge-m3',
      input,
      encoding_format: 'float',
    });
    // Keep the input order even if the server returns items out of order.
    const vectors = [...res.data]
      .sort((a, b) => a.index - b.index)
      .map((d) => d.embedding);

    if (vectors.length !== input.length) {
      throw new Error(`Expected ${input.length} embeddings, got ${vectors.length}`);
    }
    for (const v of vectors) {
      if (v.length !== 1024) {
        throw new Error(`Embedding dimension mismatch: got ${v.length}, expected 1024`);
      }
    }
    return vectors;
  }

  /** Embed one text with the local model. */
  private async embed(input: string): Promise<number[]> {
    const [vector] = await this.embedMany([input]);
    return vector;
  }

  /** pgvector similarity search over chunks, then drop chunks farther than maxDistance. */
  private async retrieve(question: string, limit = 5) {
    const queryVector = await this.embed(question);

    // cosineDistance -> <=>, asc = closest first
    const plan = this.prisma.docs.sql.public.Chunk
      .select('id', 'documentId', 'chunkIndex', 'source', 'content')
      .select('distance', (f, fns) => fns.cosineDistance(f.embedding, queryVector))
      .orderBy((f, fns) => fns.cosineDistance(f.embedding, queryVector), {
        direction: 'asc',
      })
      .limit(limit)
      .build();

    const rows = await this.prisma.docs.runtime().query(plan);
    return rows.filter((m: any) => m.distance <= this.maxDistance);
  }

  private buildMessages(matches: any[], question: string) {
    const context = matches.map((m) => m.content).join('\n\n');
    return [
      {
        role: 'system' as const,
        content:
          'Answer the question using only the provided context. If the answer is not in the context, say you do not know.',
      },
      {
        role: 'user' as const,
        content: `Context:\n${context}\n\nQuestion: ${question}`,
      },
    ];
  }

  private toSources(matches: any[]): Source[] {
    return matches.map((m) => ({
      id: m.documentId,
      chunkId: m.id,
      chunkIndex: m.chunkIndex,
      source: m.source ?? null,
      distance: m.distance,
    }));
  }

  /**
   * Store a document: split it into chunks, embed all chunks in one request,
   * then insert the document and its chunks into the docs DB.
   */
  async ingest(content: string, source?: string) {
    const pieces = chunkText(content, this.chunkOptions);
    if (!pieces.length) throw new Error('Document is empty after normalization');

    // Embed first, so a failing embedder does not leave a document without chunks.
    const vectors = await this.embedMany(pieces);

    const document = await this.prisma.docs.orm.public.Document.create({
      content,
      source: source ?? null,
    });

    // TODO: wrap document + chunk inserts in one transaction (see ADR-0007).
    for (const [chunkIndex, piece] of pieces.entries()) {
      await this.prisma.docs.orm.public.Chunk.create({
        documentId: document.id,
        chunkIndex,
        content: piece,
        source: source ?? null,
        embedding: vectors[chunkIndex],
      });
    }

    this.logger.log(
      `Ingested document id=${document.id} source=${source ?? '-'} chunks=${pieces.length}`,
    );
    return { id: document.id, source: source ?? null, chunks: pieces.length };
  }

  /** Retrieve similar docs and generate an answer with the chat model. */
  async ask(question: string) {
    const matches = await this.retrieve(question);

    if (!matches.length) {
      return { answer: 'No relevant documents found.', sources: [] };
    }

    const completion = await this.chatClient.chat.completions.create({
      model: this.chatModel,
      messages: this.buildMessages(matches, question),
    });

    return {
      answer: completion.choices[0]?.message?.content ?? '',
      sources: this.toSources(matches),
    };
  }

  /**
   * Streaming version of ask().
   * Yields: sources -> token* -> done (with usage and latency).
   */
  async *askStream(
    question: string,
    signal?: AbortSignal,
  ): AsyncGenerator<AskStreamEvent> {
    const start = performance.now();
    const matches = await this.retrieve(question);

    yield {
      type: 'sources',
      data: this.toSources(matches),
    };

    if (!matches.length) {
      yield { type: 'token', data: 'No relevant documents found.' };
      yield {
        type: 'done',
        data: { model: this.chatModel, latencyMs: performance.now() - start },
      };
      return;
    }

    const stream = await this.chatClient.chat.completions.create(
      {
        model: this.chatModel,
        messages: this.buildMessages(matches, question),
        stream: true,
        stream_options: { include_usage: true },
      },
      { signal },
    );

    let ttftMs: number | undefined;
    let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content;
      if (delta) {
        ttftMs ??= performance.now() - start;
        yield { type: 'token', data: delta };
      }
      if (chunk.usage) usage = chunk.usage;
    }

    const done = {
      model: this.chatModel,
      promptTokens: usage?.prompt_tokens,
      completionTokens: usage?.completion_tokens,
      ttftMs,
      latencyMs: performance.now() - start,
    };
    this.logger.log(`ask_stream ${JSON.stringify(done)}`);
    yield { type: 'done', data: done };
  }
}