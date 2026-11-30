import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppController } from '../src/app.controller.js';
import { AppService } from '../src/app.service.js';
import { AiController } from '../src/ai/ai.controller.js';
import { AiService } from '../src/ai/ai.service.js';
import { JwtAuthGuard } from '../src/auth/jwt-auth/jwt-auth.guard.js';
import { createValidationPipe } from '../src/common/validation-pipe.js';

// The real PrismaService opens database connections when it is imported.
// These tests do not need a database, so it is replaced by an empty class.
vi.mock('../src/prisma/prisma.service.js', () => ({ PrismaService: class {} }));

/**
 * HTTP-level tests: routing, validation (400) and the SSE response format.
 * AiService is mocked, so no database, embedding server or chat provider is needed,
 * and the JWT guard is replaced by one that lets requests through.
 * Real retrieval quality is covered by `yarn eval`, not here.
 */
describe('HTTP layer (e2e, no external services)', () => {
  let app: INestApplication<App>;

  const aiMock = {
    ingest: vi.fn().mockResolvedValue({ id: 1, source: 'doc', chunks: 1 }),
    ask: vi.fn().mockResolvedValue({ answer: 'ok', sources: [] }),
    askStream: vi.fn(async function* () {
      yield { type: 'sources', data: [] };
      yield { type: 'token', data: 'Hello' };
      yield { type: 'done', data: { model: 'test-model', latencyMs: 1 } };
    }),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [AppController, AiController],
      providers: [AppService, { provide: AiService, useValue: aiMock }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(createValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health returns ok', async () => {
    await request(app.getHttpServer()).get('/health').expect(200).expect({ status: 'ok' });
  });

  describe('POST /ai/ask', () => {
    it('returns the answer for a valid question and trims it', async () => {
      await request(app.getHttpServer())
        .post('/ai/ask')
        .send({ question: '  How many days for a refund?  ' })
        .expect(201)
        .expect({ answer: 'ok', sources: [] });
      expect(aiMock.ask).toHaveBeenCalledWith('How many days for a refund?');
    });

    it.each([
      ['empty string', { question: '' }],
      ['whitespace only', { question: '   ' }],
      ['missing', {}],
      ['not a string', { question: 123 }],
      ['too long', { question: 'a'.repeat(1001) }],
    ])('rejects a question that is %s with 400', async (_name, body) => {
      aiMock.ask.mockClear();
      await request(app.getHttpServer()).post('/ai/ask').send(body).expect(400);
      expect(aiMock.ask).not.toHaveBeenCalled();
    });
  });

  describe('POST /ai/documents', () => {
    it('ingests a valid document', async () => {
      await request(app.getHttpServer())
        .post('/ai/documents')
        .send({ content: 'Refunds within 30 days.', source: 'refund-policy' })
        .expect(201);
      expect(aiMock.ingest).toHaveBeenCalledWith('Refunds within 30 days.', 'refund-policy');
    });

    it.each([
      ['empty content', { content: '' }],
      ['missing content', {}],
      ['bad source characters', { content: 'text', source: 'bad source!' }],
      ['source too long', { content: 'text', source: 'a'.repeat(101) }],
    ])('rejects %s with 400', async (_name, body) => {
      aiMock.ingest.mockClear();
      await request(app.getHttpServer()).post('/ai/documents').send(body).expect(400);
      expect(aiMock.ingest).not.toHaveBeenCalled();
    });
  });

  describe('POST /ai/ask/stream', () => {
    it('streams sources, token and done events as text/event-stream', async () => {
      const res = await request(app.getHttpServer())
        .post('/ai/ask/stream')
        .send({ question: 'How long is delivery?' })
        .buffer(true)
        .parse((r, cb) => {
          let data = '';
          r.setEncoding('utf8');
          r.on('data', (chunk: string) => (data += chunk));
          r.on('end', () => cb(null, data));
        })
        .expect(200);

      expect(res.headers['content-type']).toContain('text/event-stream');
      expect(res.headers['x-accel-buffering']).toBe('no');
      const text = res.body as string;
      expect(text).toContain('event: sources\ndata: []');
      expect(text).toContain('event: token\ndata: "Hello"');
      expect(text).toContain('event: done');
    });

    it('returns a normal 400 (not an event stream) for an invalid question', async () => {
      const res = await request(app.getHttpServer()).post('/ai/ask/stream').send({}).expect(400);
      expect(res.headers['content-type']).toContain('application/json');
    });
  });
});
