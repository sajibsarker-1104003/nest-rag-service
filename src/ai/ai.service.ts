import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { PrismaService } from '../prisma/prisma.service.js';
import { chunkText, type ChunkOptions } from './chunker.js';
import { toUpstreamError } from './llm-errors.js';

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
    // Timeouts and retries: the SDK retries connection errors, 408, 409, 429 and 5xx
    // with exponential backoff. For a streamed answer only the initial request is retried.
    const maxRetries = Number(this.config.get('LLM_MAX_RETRIES') ?? 2);

    // Local embedder (no API key needed)
    this.embeddingClient = new OpenAI({
      apiKey: 'not-needed',
      baseURL: this.config.get('EMBEDDING_BASE_URL') ?? 'http://localhost:8091/v1',
      timeout: Number(this.config.get('EMBEDDING_TIMEOUT_MS') ?? 10_000),
      maxRetries,
    });

    // Chat provider (Groq by default), OpenAI-compatible
    this.chatClient = new OpenAI({
      apiKey: this.config.getOrThrow('CHAT_API_KEY'),
      baseURL: this.config.get('CHAT_BASE_URL') ?? 'https://api.groq.com/openai/v1',
      timeout: Number(this.config.get('CHAT_TIMEOUT_MS') ?? 30_000),
      maxRetries,
    });
  }

  private get chatModel(): string {
    return this.config.get<string>('CHAT_MODEL') ?? 'openai/gpt-oss-120b';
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
    let res: OpenAI.Embeddings.CreateEmbeddingResponse;
    try {
      res = await this.embeddingClient.embeddings.create({
        model: this.config.get('EMBEDDING_MODEL') ?? 'deepvk/USER-bge-m3',
        input,
        encoding_format: 'float',
      });
    } catch (err) {
      throw toUpstreamError(err, 'embedding');
    }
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

  /**
   * pgvector similarity search over the user's own chunks,
   * then drop chunks farther than maxDistance.
   */
  private async retrieve(userId: number, question: string, limit = 5) {
    const queryVector = await this.embed(question);

    // cosineDistance -> <=>, asc = closest first. Only this user's chunks (ADR-0009).
    const plan = this.prisma.docs.sql.public.Chunk
      .select('id', 'documentId', 'chunkIndex', 'source', 'content')
      .select('distance', (f, fns) => fns.cosineDistance(f.embedding, queryVector))
      .where((f, fns) => fns.eq(f.userId, userId))
      .orderBy((f, fns) => fns.cosineDistance(f.embedding, queryVector), {
        direction: 'asc',
      })
      .limit(limit)
      .build();

    const rows = await this.prisma.docs.runtime().query(plan);
    return rows.filter((m: any) => m.distance <= this.maxDistance);
  }

  /** Public wrapper for agent tools. Same as private retrieve. */
  async retrievePublic(userId: number, question: string, limit = 5) {
    return this.retrieve(userId, question, limit);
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
   * Store a document for one user: split it into chunks, embed all chunks in one request,
   * then insert the document and its chunks in one transaction.
   */
  async ingest(userId: number, content: string, source?: string) {
    const pieces = chunkText(content, this.chunkOptions);
    if (!pieces.length) throw new BadRequestException('Document is empty after normalization');

    // Embed first, so a failing embedder does not leave a document without chunks.
    const vectors = await this.embedMany(pieces);

    // One transaction: either the document and all its chunks are stored, or nothing is.
    const document = await this.prisma.docs.transaction(async (tx) => {
      const doc = await tx.orm.public.Document.create({
        userId,
        content,
        source: source ?? null,
      });
      for (const [chunkIndex, piece] of pieces.entries()) {
        await tx.orm.public.Chunk.create({
          documentId: doc.id,
          userId,
          chunkIndex,
          content: piece,
          source: source ?? null,
          embedding: vectors[chunkIndex],
        });
      }
      return doc;
    });

    this.logger.log(
      `Ingested document id=${document.id} user=${userId} source=${source ?? '-'} chunks=${pieces.length}`,
    );
    return { id: document.id, source: source ?? null, chunks: pieces.length };
  }

  /** Retrieve similar docs and generate an answer with the chat model. */
  async ask(userId: number, question: string) {
    const matches = await this.retrieve(userId, question);

    if (!matches.length) {
      return { answer: 'No relevant documents found.', sources: [] };
    }

    let completion: OpenAI.Chat.Completions.ChatCompletion;
    try {
      completion = await this.chatClient.chat.completions.create({
        model: this.chatModel,
        messages: this.buildMessages(matches, question),
      });
    } catch (err) {
      throw toUpstreamError(err, 'chat');
    }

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
    userId: number,
    question: string,
    signal?: AbortSignal,
  ): AsyncGenerator<AskStreamEvent> {
    const start = performance.now();
    const matches = await this.retrieve(userId, question);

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

    const stream = await this.chatClient.chat.completions
      .create(
        {
          model: this.chatModel,
          messages: this.buildMessages(matches, question),
          stream: true,
          stream_options: { include_usage: true },
        },
        { signal },
      )
      .catch((err: unknown) => {
        throw toUpstreamError(err, 'chat');
      });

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