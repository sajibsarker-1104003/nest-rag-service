import { z } from 'zod';
import type { ToolDefinition, ToolContext, ToolResult } from './tool.interface.js';
import type { AiService } from '../../ai/ai.service.js';

const params = z.object({
  query: z.string().min(1).max(500).describe('Natural language search query over the user documents'),
  limit: z.number().int().min(1).max(10).optional().describe('Max chunks to return (default 5)'),
});

export function createSearchDocsTool(ai: AiService): ToolDefinition {
  return {
    name: 'search_documents',
    description:
      'Semantic search over the signed-in user documents. Returns the most similar chunks with distances. Use this to find relevant context before answering.',
    parameters: params,
    timeoutMs: 15_000,
    maxRetries: 1,
    async execute(rawArgs: unknown, ctx: ToolContext): Promise<ToolResult> {
      const parsed = params.safeParse(rawArgs);
      if (!parsed.success) {
        return { ok: false, error: `Invalid arguments: ${parsed.error.message}` };
      }
      const { query, limit = 5 } = parsed.data;
      try {
        // Reuse the private retrieve path via a public method we will add, or call through ask internals.
        // For now we call a public helper that AiService will expose.
        const matches = await (ai as any).retrievePublic(ctx.userId, query, limit);
        return {
          ok: true,
          data: {
            count: matches.length,
            chunks: matches.map((m: any) => ({
              documentId: m.documentId,
              chunkId: m.id,
              chunkIndex: m.chunkIndex,
              source: m.source,
              distance: m.distance,
              content: m.content.slice(0, 800),
            })),
          },
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  };
}
