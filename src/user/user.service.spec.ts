import { ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserService } from './user.service.js';

describe('UserService', () => {
  let service: UserService;
  let userTableMock: any;
  let jwtMock: { sign: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    userTableMock = {
      where: vi.fn().mockReturnThis(),
      first: vi.fn(),
      create: vi.fn(),
      all: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    };
    const prismaMock = { users: { orm: { public: { User: userTableMock } } } };
    jwtMock = { sign: vi.fn().mockReturnValue('signed-jwt') };

    service = new UserService(prismaMock as any, jwtMock as unknown as JwtService);
  });

  it('registers a new user, hashes password, and strips password from response', async () => {
    userTableMock.first.mockResolvedValueOnce(null);
    userTableMock.create.mockImplementationOnce(async (data: any) => ({
      id: 1,
      ...data,
    }));

    const user = await service.register({
      email: 'sajib@example.com',
      password: 'password123',
      name: 'Sajib',
    });

    expect(user).toEqual({ id: 1, email: 'sajib@example.com', name: 'Sajib' });
    expect((user as any).password).toBeUndefined();
  });

  it('throws ConflictException when registering duplicate email', async () => {
    userTableMock.first.mockResolvedValueOnce({ id: 1, email: 'sajib@example.com' });

    await expect(
      service.register({ email: 'sajib@example.com', password: 'password123' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('logs in valid user and returns JWT access_token', async () => {
    const hash = await bcrypt.hash('password123', 10);
    userTableMock.first.mockResolvedValueOnce({
      id: 1,
      email: 'sajib@example.com',
      name: 'Sajib',
      password: hash,
    });

    const result = await service.login({ email: 'sajib@example.com', password: 'password123' });

    expect(result).toEqual({
      access_token: 'signed-jwt',
      user: { id: 1, email: 'sajib@example.com', name: 'Sajib' },
    });
    expect(jwtMock.sign).toHaveBeenCalledWith({ sub: 1, email: 'sajib@example.com' });
  });

  it('throws UnauthorizedException for wrong password', async () => {
    const hash = await bcrypt.hash('password123', 10);
    userTableMock.first.mockResolvedValueOnce({
      id: 1,
      email: 'sajib@example.com',
      password: hash,
    });

    await expect(
      service.login({ email: 'sajib@example.com', password: 'wrongpass' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('throws NotFoundException when finding missing user', async () => {
    userTableMock.first.mockResolvedValueOnce(null);
    await expect(service.findOne(999)).rejects.toBeInstanceOf(NotFoundException);
  });
});
