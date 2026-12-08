import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { AiService } from '../ai/ai.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { createSearchDocsTool } from './tools/search-docs.tool.js';
import { createListDocsTool } from './tools/list-docs.tool.js';
import { createGetDocTool } from './tools/get-doc.tool.js';
import {
  type ToolDefinition,
  type ToolContext,
  type ToolResult,
  zodToJsonSchema,
} from './tools/tool.interface.js';
import { toUpstreamError } from '../ai/llm-errors.js';
import { withSpan } from '../telemetry/tracing.js';

export type AgentStep = {
  step: number;
  thought?: string;
  tool?: string;
  args?: unknown;
  result?: ToolResult;
  tokens?: number;
};

export type AgentResponse = {
  answer: string;
  steps: AgentStep[];
  model: string;
  totalTokens?: number;
  latencyMs: number;
  stoppedReason: 'final' | 'max_steps' | 'max_tokens' | 'timeout' | 'cost_limit' | 'error';
};

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private chatClient: OpenAI;
  private tools: ToolDefinition[];

  constructor(
    @Inject(ConfigService) private config: ConfigService,
    @Inject(AiService) private ai: AiService,
    @Inject(PrismaService) private prisma: PrismaService,
  ) {
    const maxRetries = Number(this.config.get('LLM_MAX_RETRIES') ?? 2);
    this.chatClient = new OpenAI({
      apiKey: this.config.getOrThrow('CHAT_API_KEY'),
      baseURL: this.config.get('CHAT_BASE_URL') ?? 'https://api.groq.com/openai/v1',
      timeout: Number(this.config.get('CHAT_TIMEOUT_MS') ?? 30_000),
      maxRetries,
    });

    this.tools = [
      createSearchDocsTool(this.ai),
      createListDocsTool(this.prisma),
      createGetDocTool(this.prisma),
    ];
  }

  private get chatModel(): string {
    return this.config.get<string>('CHAT_MODEL') ?? 'openai/gpt-oss-120b';
  }

  private get maxSteps(): number {
    return Number(this.config.get('AGENT_MAX_STEPS') ?? 6);
  }

  private get maxTokens(): number {
    return Number(this.config.get('AGENT_MAX_TOKENS') ?? 4000);
  }

  private get timeoutMs(): number {
    return Number(this.config.get('AGENT_TIMEOUT_MS') ?? 60_000);
  }

  private openaiTools() {
    return this.tools.map((t) => ({
      type: 'function' as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: zodToJsonSchema(t.parameters),
      },
    }));
  }

  /**
   * Run a tool with hard timeout + retries.
   * - Timeout always returns ok:false (no retry on AbortError).
   * - Non-timeout failures retry up to tool.maxRetries.
   * - Parent AbortSignal (agent wall-clock) is linked so tools stop early.
   */
  private async runTool(
    tool: ToolDefinition,
    args: unknown,
    ctx: ToolContext,
  ): Promise<ToolResult> {
    return withSpan(
      `agent.tool.${tool.name}`,
      {
        'tool.name': tool.name,
        'tool.timeout_ms': tool.timeoutMs,
        'tool.max_retries': tool.maxRetries,
        'user.id': ctx.userId,
      },
      async (span) => {
        let lastError = 'unknown';
        for (let attempt = 0; attempt <= tool.maxRetries; attempt++) {
          span.setAttribute('tool.attempt', attempt);
          const controller = new AbortController();
          const onParentAbort = () => controller.abort();
          if (ctx.signal) {
            if (ctx.signal.aborted) {
              span.setAttribute('tool.aborted_by_parent', true);
              return {
                ok: false,
                error: `Tool ${tool.name} aborted (agent timeout)`,
              };
            }
            ctx.signal.addEventListener('abort', onParentAbort, { once: true });
          }
          const timer = setTimeout(() => controller.abort(), tool.timeoutMs);
          try {
            const result = await tool.execute(args, {
              ...ctx,
              signal: controller.signal,
            });
            clearTimeout(timer);
            ctx.signal?.removeEventListener('abort', onParentAbort);
            if (result.ok || attempt === tool.maxRetries) {
              span.setAttribute('tool.ok', result.ok);
              if (!result.ok) span.setAttribute('tool.error', result.error ?? '');
              return result;
            }
            lastError = result.error ?? 'tool failed';
          } catch (err) {
            clearTimeout(timer);
            ctx.signal?.removeEventListener('abort', onParentAbort);
            const name = (err as Error)?.name;
            if (name === 'AbortError') {
              const msg = `Tool ${tool.name} timed out after ${tool.timeoutMs}ms`;
              span.setAttribute('tool.timed_out', true);
              return { ok: false, error: msg };
            }
            lastError = err instanceof Error ? err.message : String(err);
            if (attempt === tool.maxRetries) {
              span.setAttribute('tool.error', lastError);
              return { ok: false, error: lastError };
            }
          }
        }
        return { ok: false, error: lastError };
      },
    );
  }

  /**
   * Run a ReAct-style agent loop with hard limits.
   * Fails gracefully on tool timeouts (returns partial steps + error message).
   */
  async run(userId: number, question: string, signal?: AbortSignal): Promise<AgentResponse> {
    return withSpan(
      'agent.run',
      {
        'user.id': userId,
        'agent.max_steps': this.maxSteps,
        'agent.max_tokens': this.maxTokens,
        'agent.timeout_ms': this.timeoutMs,
        'agent.model': this.chatModel,
      },
      async (rootSpan) => {
        const start = performance.now();
        const steps: AgentStep[] = [];
        let totalTokens = 0;
        let stoppedReason: AgentResponse['stoppedReason'] = 'final';

        const system = `You are a helpful document assistant. You have tools to search and read the user's private documents.
Use tools when you need information. Prefer search_documents for questions about content.
When you have enough information, answer clearly and stop. Do not invent document content.
If tools return nothing useful, say you do not know.`;

        const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
          { role: 'system', content: system },
          { role: 'user', content: question },
        ];

        const deadline = start + this.timeoutMs;
        const agentController = new AbortController();
        const linkedSignal = signal ?? agentController.signal;
        const wallTimer = setTimeout(() => agentController.abort(), this.timeoutMs);

        try {
          for (let step = 1; step <= this.maxSteps; step++) {
            if (linkedSignal.aborted || performance.now() > deadline) {
              stoppedReason = 'timeout';
              break;
            }
            if (totalTokens >= this.maxTokens) {
              stoppedReason = 'max_tokens';
              break;
            }

            let completion: OpenAI.Chat.Completions.ChatCompletion;
            try {
              completion = await withSpan(
                'agent.llm.step',
                { 'agent.step': step },
                async () =>
                  this.chatClient.chat.completions.create({
                    model: this.chatModel,
                    messages,
                    tools: this.openaiTools(),
                    tool_choice: 'auto',
                  }),
              );
            } catch (err) {
              this.logger.error(`Agent LLM step ${step} failed`, err);
              throw toUpstreamError(err, 'chat');
            }

            if (completion.usage) {
              totalTokens +=
                (completion.usage.prompt_tokens ?? 0) +
                (completion.usage.completion_tokens ?? 0);
            }

            const msg = completion.choices[0]?.message;
            if (!msg) {
              stoppedReason = 'error';
              break;
            }

            if (!msg.tool_calls?.length) {
              const answer = msg.content ?? '';
              rootSpan.setAttribute('agent.stopped_reason', 'final');
              rootSpan.setAttribute('agent.steps', steps.length);
              rootSpan.setAttribute('agent.total_tokens', totalTokens);
              return {
                answer,
                steps,
                model: this.chatModel,
                totalTokens,
                latencyMs: performance.now() - start,
                stoppedReason: 'final',
              };
            }

            messages.push(msg);

            for (const tc of msg.tool_calls) {
              if (tc.type !== 'function') continue;
              const name = tc.function.name;
              let args: unknown = {};
              try {
                args = JSON.parse(tc.function.arguments || '{}');
              } catch {
                args = {};
              }

              const tool = this.tools.find((t) => t.name === name);
              const stepRecord: AgentStep = { step, tool: name, args };

              if (!tool) {
                const errResult: ToolResult = { ok: false, error: `Unknown tool: ${name}` };
                stepRecord.result = errResult;
                steps.push(stepRecord);
                messages.push({
                  role: 'tool',
                  tool_call_id: tc.id,
                  content: JSON.stringify(errResult),
                });
                continue;
              }

              const result = await this.runTool(tool, args, {
                userId,
                signal: linkedSignal,
              });
              stepRecord.result = result;
              steps.push(stepRecord);

              messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: JSON.stringify(result),
              });

              if (!result.ok && result.error?.includes('timed out')) {
                this.logger.warn(`Tool ${name} timed out for user ${userId}`);
              }
            }
          }

          if (steps.length >= this.maxSteps && stoppedReason === 'final') {
            stoppedReason = 'max_steps';
          }

          // Ask for a final answer without tools
          try {
            const final = await this.chatClient.chat.completions.create({
              model: this.chatModel,
              messages: [
                ...messages,
                {
                  role: 'user',
                  content:
                    'Stop using tools. Give the best final answer you can from the information above.',
                },
              ],
            });
            const answer =
              final.choices[0]?.message?.content ??
              'I could not complete the task within limits.';
            if (final.usage) {
              totalTokens +=
                (final.usage.prompt_tokens ?? 0) + (final.usage.completion_tokens ?? 0);
            }
            rootSpan.setAttribute('agent.stopped_reason', stoppedReason);
            rootSpan.setAttribute('agent.steps', steps.length);
            rootSpan.setAttribute('agent.total_tokens', totalTokens);
            return {
              answer,
              steps,
              model: this.chatModel,
              totalTokens,
              latencyMs: performance.now() - start,
              stoppedReason,
            };
          } catch {
            return {
              answer: 'Agent stopped due to limits or errors. Partial steps are available.',
              steps,
              model: this.chatModel,
              totalTokens,
              latencyMs: performance.now() - start,
              stoppedReason: stoppedReason === 'final' ? 'error' : stoppedReason,
            };
          }
        } finally {
          clearTimeout(wallTimer);
        }
      },
    );
  }
}
