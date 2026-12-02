import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { JwtStrategy } from './jwt.strategy.js';

describe('JwtStrategy', () => {
  it('validates payload and returns safe user object', async () => {
    const firstMock = vi.fn().mockResolvedValue({
      id: 7,
      email: 'owner@example.com',
      name: 'Owner',
      password: 'secret',
    });
    const prismaMock = {
      users: { orm: { public: { User: { where: vi.fn().mockReturnValue({ first: firstMock }) } } } },
    };
    const configMock = { getOrThrow: vi.fn().mockReturnValue('test-secret') };

    const strategy = new JwtStrategy(
      prismaMock as any,
      configMock as unknown as ConfigService,
    );

    const user = await strategy.validate({ sub: 7, email: 'owner@example.com' });
    expect(user).toEqual({ id: 7, email: 'owner@example.com', name: 'Owner' });
  });

  it('returns null when user no longer exists', async () => {
    const prismaMock = {
      users: { orm: { public: { User: { where: vi.fn().mockReturnValue({ first: vi.fn().mockResolvedValue(null) }) } } } },
    };
    const configMock = { getOrThrow: vi.fn().mockReturnValue('test-secret') };

    const strategy = new JwtStrategy(
      prismaMock as any,
      configMock as unknown as ConfigService,
    );

    expect(await strategy.validate({ sub: 99, email: 'gone@example.com' })).toBeNull();
  });
});
