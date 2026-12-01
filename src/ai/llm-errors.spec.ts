import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import OpenAI from 'openai';
import { describe, expect, it } from 'vitest';
import { streamErrorMessage, toUpstreamError } from './llm-errors.js';

describe('toUpstreamError', () => {
  it('maps a timeout to 503', () => {
    const out = toUpstreamError(new OpenAI.APIConnectionTimeoutError(), 'chat');
    expect(out).toBeInstanceOf(ServiceUnavailableException);
    expect((out as ServiceUnavailableException).message).toContain('chat service timed out');
  });

  it('maps a connection error to 503', () => {
    const out = toUpstreamError(new OpenAI.APIConnectionError({ message: 'ECONNREFUSED' }), 'embedding');
    expect(out).toBeInstanceOf(ServiceUnavailableException);
    expect((out as ServiceUnavailableException).message).toContain('embedding service is unreachable');
  });

  it('leaves Nest HTTP errors unchanged', () => {
    const err = new BadRequestException('bad');
    expect(toUpstreamError(err, 'chat')).toBe(err);
  });

  it('leaves unknown errors unchanged', () => {
    const err = new Error('boom');
    expect(toUpstreamError(err, 'chat')).toBe(err);
  });
});

describe('streamErrorMessage', () => {
  it('passes through a 503 message', () => {
    expect(streamErrorMessage(new ServiceUnavailableException('try later'))).toBe('try later');
  });

  it('hides other errors behind a generic message', () => {
    expect(streamErrorMessage(new Error('secret db detail'))).toBe('stream failed');
  });
});
