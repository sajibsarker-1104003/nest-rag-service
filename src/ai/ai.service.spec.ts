import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiService, type AskStreamEvent } from './ai.service.js';

describe('AiService', () => {
  let service: AiService;
  let configMock: { get: ReturnType<typeof vi.fn>; getOrThrow: ReturnType<typeof vi.fn> };
  let prismaMock: any;
  let embedCreateMock: ReturnType<typeof vi.fn>;
  let chatCreateMock: ReturnType<typeof vi.fn>;

  const fakeVector = (seed = 0.1) => Array.from({ length: 1024 }, () => seed);

  beforeEach(() => {
    configMock = {
      get: vi.fn((key: string) => {
        const map: Record<string, string> = {
          EMBEDDING_BASE_URL: 'http://localhost:8091/v1',
          CHAT_BASE_URL: 'https://api.groq.com/openai/v1',
          CHAT_MODEL: 'openai/gpt-oss-120b',
          RAG_MAX_DISTANCE: '0.45',
          RAG_CHUNK_SIZE: '50',
          RAG_CHUNK_OVERLAP: '1',
          LLM_MAX_RETRIES: '0',
        };
        return map[key];
      }),
      getOrThrow: vi.fn(() => 'test-api-key'),
    };

    prismaMock = {
      docs: {
        transaction: vi.fn(async (fn: (tx: any) => Promise<any>) => {
          const tx = {
            orm: {
              public: {
                Document: {
                  create: vi.fn().mockResolvedValue({ id: 42 }),
                },
                Chunk: {
                  create: vi.fn().mockResolvedValue({ id: 1 }),
                },
              },
            },
          };
          return fn(tx);
        }),
        sql: {
          public: {
            Chunk: {
              select: vi.fn().mockReturnThis(),
              where: vi.fn().mockReturnThis(),
              orderBy: vi.fn().mockReturnThis(),
              limit: vi.fn().mockReturnThis(),
              build: vi.fn().mockReturnValue({ sql: 'SELECT ...' }),
            },
          },
        },
        runtime: vi.fn().mockReturnValue({
          query: vi.fn().mockResolvedValue([]),
        }),
      },
    };

    service = new AiService(
      configMock as unknown as ConfigService,
      prismaMock,
    );

    embedCreateMock = vi.fn();
    chatCreateMock = vi.fn();
    (service as any).embeddingClient = { embeddings: { create: embedCreateMock } };
    (service as any).chatClient = { chat: { completions: { create: chatCreateMock } } };
  });

  describe('ingest', () => {
    it('chunks text, re-orders out-of-order embeddings, and stores in one transaction', async () => {
      const content = 'First sentence here. Second sentence here. Third sentence here.';
      embedCreateMock.mockResolvedValueOnce({
        data: [
          { index: 1, embedding: fakeVector(0.2) },
          { index: 0, embedding: fakeVector(0.1) },
        ],
      });

      const result = await service.ingest(7, content, 'policy-doc');

      expect(result).toEqual({ id: 42, source: 'policy-doc', chunks: 2 });
      expect(embedCreateMock).toHaveBeenCalledTimes(1);
      expect(prismaMock.docs.transaction).toHaveBeenCalledTimes(1);
    });

    it('throws when embedding dimension is not 1024', async () => {
      embedCreateMock.mockResolvedValueOnce({
        data: [{ index: 0, embedding: [0.1, 0.2] }],
      });

      await expect(service.ingest(7, 'Short text.')).rejects.toThrow(
        'Embedding dimension mismatch: got 2, expected 1024',
      );
      expect(prismaMock.docs.transaction).not.toHaveBeenCalled();
    });

    it('maps embedding server connection failure to 503', async () => {
      embedCreateMock.mockRejectedValueOnce(
        new OpenAI.APIConnectionError({ message: 'ECONNREFUSED' }),
      );

      await expect(service.ingest(7, 'Short text.')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });
  });

  describe('ask', () => {
    it('skips chat LLM call when no chunks pass RAG_MAX_DISTANCE', async () => {
      embedCreateMock.mockResolvedValueOnce({
        data: [{ index: 0, embedding: fakeVector(0.1) }],
      });
      prismaMock.docs.runtime.mockReturnValue({
        query: vi.fn().mockResolvedValue([
          { id: 1, documentId: 10, chunkIndex: 0, source: 'doc', content: 'Irrelevant', distance: 0.72 },
        ]),
      });

      const res = await service.ask(7, 'What is the capital of Mars?');

      expect(res).toEqual({ answer: 'No relevant documents found.', sources: [] });
      expect(chatCreateMock).not.toHaveBeenCalled();
    });

    it('calls chat LLM with matching context and returns sorted sources', async () => {
      embedCreateMock.mockResolvedValueOnce({
        data: [{ index: 0, embedding: fakeVector(0.1) }],
      });
      prismaMock.docs.runtime.mockReturnValue({
        query: vi.fn().mockResolvedValue([
          { id: 5, documentId: 2, chunkIndex: 0, source: 'refund', content: '30 days refund.', distance: 0.21 },
          { id: 6, documentId: 2, chunkIndex: 1, source: 'refund', content: 'Store credit.', distance: 0.61 },
        ]),
      });
      chatCreateMock.mockResolvedValueOnce({
        choices: [{ message: { content: 'You have 30 days.' } }],
      });

      const res = await service.ask(7, 'Refund window?');

      expect(res.answer).toBe('You have 30 days.');
      expect(res.sources).toEqual([
        { id: 2, chunkId: 5, chunkIndex: 0, source: 'refund', distance: 0.21 },
      ]);
      expect(chatCreateMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('askStream', () => {
    it('yields sources, streamed tokens, and done metrics', async () => {
      embedCreateMock.mockResolvedValueOnce({
        data: [{ index: 0, embedding: fakeVector(0.1) }],
      });
      prismaMock.docs.runtime.mockReturnValue({
        query: vi.fn().mockResolvedValue([
          { id: 9, documentId: 3, chunkIndex: 0, source: 'sla', content: '24/7 support.', distance: 0.19 },
        ]),
      });

      async function* mockStream() {
        yield { choices: [{ delta: { content: '24/7 ' } }] };
        yield { choices: [{ delta: { content: 'support.' } }] };
        yield { choices: [], usage: { prompt_tokens: 120, completion_tokens: 15 } };
      }
      chatCreateMock.mockResolvedValueOnce(mockStream());

      const events: AskStreamEvent[] = [];
      for await (const ev of service.askStream(7, 'Support hours?')) {
        events.push(ev);
      }

      expect(events[0].type).toBe('sources');
      expect(events.filter((e) => e.type === 'token').map((e: any) => e.data)).toEqual([
        '24/7 ',
        'support.',
      ]);
      const done = events.at(-1) as Extract<AskStreamEvent, { type: 'done' }>;
      expect(done.type).toBe('done');
      expect(done.data.promptTokens).toBe(120);
      expect(done.data.completionTokens).toBe(15);
      expect(typeof done.data.latencyMs).toBe('number');
    });
  });
});
