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

  private async runTool(
    tool: ToolDefinition,
    args: unknown,
    ctx: ToolContext,
  ): Promise<ToolResult> {
    let lastError = 'unknown';
    for (let attempt = 0; attempt <= tool.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), tool.timeoutMs);
      try {
        const result = await tool.execute(args, {
          ...ctx,
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (result.ok || attempt === tool.maxRetries) return result;
        lastError = result.error ?? 'tool failed';
      } catch (err) {
        clearTimeout(timer);
        if ((err as Error).name === 'AbortError') {
          return { ok: false, error: `Tool ${tool.name} timed out after ${tool.timeoutMs}ms` };
        }
        lastError = err instanceof Error ? err.message : String(err);
        if (attempt === tool.maxRetries) {
          return { ok: false, error: lastError };
        }
      }
    }
    return { ok: false, error: lastError };
  }

  /**
   * Run a ReAct-style agent loop with hard limits.
   * Fails gracefully on tool timeouts (returns partial steps + error message).
   */
  async run(userId: number, question: string, signal?: AbortSignal): Promise<AgentResponse> {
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

    for (let step = 1; step <= this.maxSteps; step++) {
      if (signal?.aborted) {
        stoppedReason = 'timeout';
        break;
      }
      if (performance.now() > deadline) {
        stoppedReason = 'timeout';
        break;
      }
      if (totalTokens >= this.maxTokens) {
        stoppedReason = 'max_tokens';
        break;
      }

      let completion: OpenAI.Chat.Completions.ChatCompletion;
      try {
        completion = await this.chatClient.chat.completions.create({
          model: this.chatModel,
          messages,
          tools: this.openaiTools(),
          tool_choice: 'auto',
        });
      } catch (err) {
        this.logger.error(`Agent chat failed at step ${step}: ${err}`);
        throw toUpstreamError(err, 'chat');
      }

      const usage = completion.usage;
      if (usage) totalTokens += (usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0);

      const choice = completion.choices[0];
      const msg = choice?.message;
      if (!msg) {
        stoppedReason = 'error';
        break;
      }

      // Final answer path
      if (!msg.tool_calls?.length) {
        const answer = msg.content ?? '';
        steps.push({ step, thought: answer.slice(0, 200) });
        return {
          answer,
          steps,
          model: this.chatModel,
          totalTokens,
          latencyMs: performance.now() - start,
          stoppedReason: 'final',
        };
      }

      // Tool calls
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

        const result = await this.runTool(tool, args, { userId, signal });
        stepRecord.result = result;
        steps.push(stepRecord);

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(result),
        });

        if (!result.ok && result.error?.includes('timed out')) {
          // Graceful: continue the loop so the model can react, but mark it.
          this.logger.warn(`Tool ${name} timed out for user ${userId}`);
        }
      }
    }

    if (steps.length >= this.maxSteps) stoppedReason = 'max_steps';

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
      const answer = final.choices[0]?.message?.content ?? 'I could not complete the task within limits.';
      if (final.usage) {
        totalTokens += (final.usage.prompt_tokens ?? 0) + (final.usage.completion_tokens ?? 0);
      }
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
  }
}
