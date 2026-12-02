import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AiController } from '../src/ai/ai.controller.js';
import { AiService } from '../src/ai/ai.service.js';
import { JwtStrategy } from '../src/auth/jwt.strategy/jwt.strategy.js';
import { createValidationPipe } from '../src/common/validation-pipe.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { UserController } from '../src/user/user.controller.js';
import { UserService } from '../src/user/user.service.js';

vi.mock('../src/prisma/prisma.service.js', () => ({ PrismaService: class {} }));

describe('Real JWT Auth + User Isolation (e2e)', () => {
  let app: INestApplication<App>;
  const JWT_SECRET = 'e2e-test-jwt-secret-key-123456';

  const users = new Map<number, { id: number; email: string; password: string; name: string | null }>();
  let nextUserId = 1;

  const prismaMock = {
    users: {
      orm: {
        public: {
          User: {
            where: (filter: { id?: number; email?: string }) => ({
              first: async () => {
                for (const u of users.values()) {
                  if (filter.id !== undefined && u.id === filter.id) return u;
                  if (filter.email !== undefined && u.email === filter.email) return u;
                }
                return null;
              },
            }),
            create: async (data: { email: string; password: string; name: string | null }) => {
              const user = { id: nextUserId++, ...data };
              users.set(user.id, user);
              return user;
            },
            all: async () => [...users.values()],
          },
        },
      },
    },
  };

  const aiMock = {
    ingest: vi.fn(async (userId: number, _content: string, source?: string) => ({
      id: 100 + userId,
      source: source ?? null,
      chunks: 1,
    })),
    ask: vi.fn(async (userId: number, question: string) => ({
      answer: `Answer for user ${userId}: ${question}`,
      sources: [],
    })),
    askStream: vi.fn(async function* (userId: number) {
      yield { type: 'sources', data: [] };
      yield { type: 'token', data: `Stream for user ${userId}` };
      yield { type: 'done', data: { model: 'test', latencyMs: 5 } };
    }),
  };

  beforeAll(async () => {
    const configMock = {
      getOrThrow: (key: string) => {
        if (key === 'JWT_SECRET') return JWT_SECRET;
        throw new Error(`Missing ${key}`);
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({ secret: JWT_SECRET, signOptions: { expiresIn: '1d' } }),
      ],
      controllers: [UserController, AiController],
      providers: [
        UserService,
        JwtStrategy,
        { provide: PrismaService, useValue: prismaMock },
        { provide: ConfigService, useValue: configMock },
        { provide: AiService, useValue: aiMock },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(createValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('blocks unauthenticated access to /ai/ask and /ai/ask/stream with 401 JSON', async () => {
    await request(app.getHttpServer())
      .post('/ai/ask')
      .send({ question: 'Hello?' })
      .expect(401);

    const streamRes = await request(app.getHttpServer())
      .post('/ai/ask/stream')
      .send({ question: 'Hello?' })
      .expect(401);
    expect(streamRes.headers['content-type']).toContain('application/json');
  });

  it('registers two distinct users, issues real JWTs, and isolates userId per request', async () => {
    await request(app.getHttpServer())
      .post('/user/register')
      .send({ email: 'alice@example.com', password: 'password123', name: 'Alice' })
      .expect(201);

    await request(app.getHttpServer())
      .post('/user/register')
      .send({ email: 'bob@example.com', password: 'password123', name: 'Bob' })
      .expect(201);

    const aliceLogin = await request(app.getHttpServer())
      .post('/user/login')
      .send({ email: 'alice@example.com', password: 'password123' })
      .expect(201);
    const bobLogin = await request(app.getHttpServer())
      .post('/user/login')
      .send({ email: 'bob@example.com', password: 'password123' })
      .expect(201);

    const aliceToken = aliceLogin.body.access_token;
    const bobToken = bobLogin.body.access_token;

    await request(app.getHttpServer())
      .post('/ai/documents')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ content: 'Alice private secret', source: 'alice-doc' })
      .expect(201);

    expect(aiMock.ingest).toHaveBeenCalledWith(1, 'Alice private secret', 'alice-doc');

    const bobAsk = await request(app.getHttpServer())
      .post('/ai/ask')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ question: 'What is Alice secret?' })
      .expect(201);

    expect(aiMock.ask).toHaveBeenCalledWith(2, 'What is Alice secret?');
    expect(bobAsk.body.answer).toContain('Answer for user 2');
  });
});
