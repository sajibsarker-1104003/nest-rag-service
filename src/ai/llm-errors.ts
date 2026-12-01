import { HttpException, HttpStatus, ServiceUnavailableException } from '@nestjs/common';
import OpenAI from 'openai';

/**
 * Turn a failure from the embedding server or the chat provider into an HTTP error
 * the client can act on, instead of a generic 500.
 *
 * - timeout / connection refused / provider 5xx -> 503 (try again later)
 * - provider rate limit (429)                   -> 503 with a rate-limit message
 * - anything else                               -> rethrown unchanged
 *
 * The SDK has already retried (`maxRetries`) before this runs.
 */
export function toUpstreamError(err: unknown, upstream: 'embedding' | 'chat'): unknown {
  if (err instanceof HttpException) return err;

  if (err instanceof OpenAI.APIConnectionTimeoutError) {
    return new ServiceUnavailableException(`The ${upstream} service timed out. Try again later.`);
  }
  if (err instanceof OpenAI.APIConnectionError) {
    return new ServiceUnavailableException(`The ${upstream} service is unreachable. Try again later.`);
  }
  if (err instanceof OpenAI.RateLimitError) {
    return new ServiceUnavailableException(`The ${upstream} service is rate limited. Try again later.`);
  }
  if (err instanceof OpenAI.APIError && typeof err.status === 'number' && err.status >= 500) {
    return new ServiceUnavailableException(`The ${upstream} service failed. Try again later.`);
  }
  return err;
}

/** Message safe to send to a client in an SSE `error` event. */
export function streamErrorMessage(err: unknown): string {
  if (err instanceof HttpException && err.getStatus() === HttpStatus.SERVICE_UNAVAILABLE) {
    return err.message;
  }
  return 'stream failed';
}
