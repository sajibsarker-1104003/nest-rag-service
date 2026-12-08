import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ToolDefinition, ToolResult } from './tools/tool.interface.js';

/**
 * Unit tests for tool timeout / retry behaviour.
 * We test the runTool contract in isolation by extracting the same algorithm
 * used in AgentService (keeps the test free of Nest DI and OpenAI).
 */

async function runToolLike(
  tool: ToolDefinition,
  args: unknown,
  ctx: { userId: number; signal?: AbortSignal },
): Promise<ToolResult> {
  let lastError = 'unknown';
  for (let attempt = 0; attempt <= tool.maxRetries; attempt++) {
    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    if (ctx.signal) {
      if (ctx.signal.aborted) {
        return { ok: false, error: `Tool ${tool.name} aborted (agent timeout)` };
      }
      ctx.signal.addEventListener('abort', onParentAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), tool.timeoutMs);
    try {
      const result = await tool.execute(args, { ...ctx, signal: controller.signal });
      clearTimeout(timer);
      ctx.signal?.removeEventListener('abort', onParentAbort);
      if (result.ok || attempt === tool.maxRetries) return result;
      lastError = result.error ?? 'tool failed';
    } catch (err) {
      clearTimeout(timer);
      ctx.signal?.removeEventListener('abort', onParentAbort);
      if ((err as Error).name === 'AbortError') {
        return { ok: false, error: `Tool ${tool.name} timed out after ${tool.timeoutMs}ms` };
      }
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt === tool.maxRetries) return { ok: false, error: lastError };
    }
  }
  return { ok: false, error: lastError };
}

describe('agent tool timeout + retry', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it('returns ok:false with timed-out message when tool exceeds timeoutMs', async () => {
    const tool: ToolDefinition = {
      name: 'slow_tool',
      description: 'hangs',
      parameters: {} as any,
      timeoutMs: 50,
      maxRetries: 2,
      async execute(_args, ctx) {
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, 500);
          ctx.signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(t);
              const e = new Error('aborted');
              e.name = 'AbortError';
              reject(e);
            },
            { once: true },
          );
        });
        return { ok: true, data: 'should not reach' };
      },
    };

    const result = await runToolLike(tool, {}, { userId: 1 });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/timed out after 50ms/);
  });

  it('does not retry on timeout', async () => {
    let calls = 0;
    const tool: ToolDefinition = {
      name: 'slow_once',
      description: 'hangs',
      parameters: {} as any,
      timeoutMs: 30,
      maxRetries: 3,
      async execute(_args, ctx) {
        calls += 1;
        await new Promise<void>((_resolve, reject) => {
          const t = setTimeout(() => {}, 500);
          ctx.signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(t);
              const e = new Error('aborted');
              e.name = 'AbortError';
              reject(e);
            },
            { once: true },
          );
        });
        return { ok: true };
      },
    };

    const result = await runToolLike(tool, {}, { userId: 1 });
    expect(result.ok).toBe(false);
    expect(calls).toBe(1);
  });

  it('retries non-timeout failures up to maxRetries', async () => {
    let calls = 0;
    const tool: ToolDefinition = {
      name: 'flaky',
      description: 'fails then ok',
      parameters: {} as any,
      timeoutMs: 1000,
      maxRetries: 2,
      async execute() {
        calls += 1;
        if (calls < 3) return { ok: false, error: 'transient' };
        return { ok: true, data: 'done' };
      },
    };

    const result = await runToolLike(tool, {}, { userId: 1 });
    expect(result.ok).toBe(true);
    expect(result.data).toBe('done');
    expect(calls).toBe(3);
  });

  it('propagates parent abort without waiting for tool timeout', async () => {
    const parent = new AbortController();
    const tool: ToolDefinition = {
      name: 'parent_abort',
      description: 'respects parent',
      parameters: {} as any,
      timeoutMs: 5000,
      maxRetries: 0,
      async execute(_args, ctx) {
        await new Promise<void>((_resolve, reject) => {
          ctx.signal?.addEventListener(
            'abort',
            () => {
              const e = new Error('aborted');
              e.name = 'AbortError';
              reject(e);
            },
            { once: true },
          );
        });
        return { ok: true };
      },
    };

    const p = runToolLike(tool, {}, { userId: 1, signal: parent.signal });
    setTimeout(() => parent.abort(), 20);
    const result = await p;
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/timed out|aborted/);
  });
});
