import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { AskDto, IngestDto } from './ai.dto.js';

async function errorsFor<T extends object>(cls: new () => T, body: unknown) {
  const instance = plainToInstance(cls, body);
  return validate(instance, { whitelist: true });
}

describe('AskDto', () => {
  it('accepts a normal question and trims it', async () => {
    const dto = plainToInstance(AskDto, { question: '  hi?  ' });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.question).toBe('hi?');
  });

  it('rejects empty, blank, missing and non-string values', async () => {
    for (const body of [{ question: '' }, { question: '   ' }, {}, { question: 5 }]) {
      expect((await errorsFor(AskDto, body)).length).toBeGreaterThan(0);
    }
  });

  it('rejects a question longer than 1000 characters', async () => {
    expect((await errorsFor(AskDto, { question: 'a'.repeat(1001) })).length).toBeGreaterThan(0);
  });
});

describe('IngestDto', () => {
  it('accepts content with and without a source', async () => {
    expect(await errorsFor(IngestDto, { content: 'text' })).toHaveLength(0);
    expect(await errorsFor(IngestDto, { content: 'text', source: 'refund-policy' })).toHaveLength(0);
  });

  it('rejects empty content and content over 20000 characters', async () => {
    expect((await errorsFor(IngestDto, { content: '' })).length).toBeGreaterThan(0);
    expect((await errorsFor(IngestDto, { content: 'a'.repeat(20001) })).length).toBeGreaterThan(0);
  });

  it('rejects a source with spaces or symbols', async () => {
    expect((await errorsFor(IngestDto, { content: 'x', source: 'bad source!' })).length).toBeGreaterThan(0);
  });
});
