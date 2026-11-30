import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { LoginDto } from './login.dto.js';
import { RegisterDto } from './register.dto.js';
import { UpdateUserDto } from './update-user.dto.js';

const invalid = async <T extends object>(cls: new () => T, body: unknown) =>
  (await validate(plainToInstance(cls, body))).length > 0;

describe('RegisterDto', () => {
  it('accepts a valid registration, with or without a name', async () => {
    expect(await invalid(RegisterDto, { email: 'a@b.com', password: 'password123' })).toBe(false);
    expect(await invalid(RegisterDto, { email: 'a@b.com', password: 'password123', name: 'Sajib' })).toBe(false);
  });

  it('rejects a bad email, a short password and a password over 72 characters', async () => {
    expect(await invalid(RegisterDto, { email: 'not-an-email', password: 'password123' })).toBe(true);
    expect(await invalid(RegisterDto, { email: 'a@b.com', password: 'short' })).toBe(true);
    expect(await invalid(RegisterDto, { email: 'a@b.com', password: 'a'.repeat(73) })).toBe(true);
  });

  it('rejects missing fields', async () => {
    expect(await invalid(RegisterDto, {})).toBe(true);
    expect(await invalid(RegisterDto, { email: 'a@b.com' })).toBe(true);
  });
});

describe('LoginDto', () => {
  it('accepts email and any non-empty password', async () => {
    expect(await invalid(LoginDto, { email: 'a@b.com', password: 'x' })).toBe(false);
  });

  it('rejects a bad email or an empty password', async () => {
    expect(await invalid(LoginDto, { email: 'nope', password: 'x' })).toBe(true);
    expect(await invalid(LoginDto, { email: 'a@b.com', password: '' })).toBe(true);
  });
});

describe('UpdateUserDto', () => {
  it('accepts an empty body and partial updates', async () => {
    expect(await invalid(UpdateUserDto, {})).toBe(false);
    expect(await invalid(UpdateUserDto, { name: 'New Name' })).toBe(false);
  });

  it('rejects a bad email or a short password when they are sent', async () => {
    expect(await invalid(UpdateUserDto, { email: 'nope' })).toBe(true);
    expect(await invalid(UpdateUserDto, { password: 'short' })).toBe(true);
  });
});
