import { z } from 'zod';
import type { ToolDefinition, ToolContext, ToolResult } from './tool.interface.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

const params = z.object({
  documentId: z.number().int().positive().describe('Document id to fetch (must belong to the user)'),
});

export function createGetDocTool(prisma: PrismaService): ToolDefinition {
  return {
    name: 'get_document',
    description:
      'Fetch the full content of one document by id. Only returns documents owned by the signed-in user.',
    parameters: params,
    timeoutMs: 5_000,
    maxRetries: 1,
    async execute(rawArgs: unknown, ctx: ToolContext): Promise<ToolResult> {
      const parsed = params.safeParse(rawArgs);
      if (!parsed.success) {
        return { ok: false, error: `Invalid arguments: ${parsed.error.message}` };
      }
      const { documentId } = parsed.data;
      try {
        const doc = await prisma.docs.orm.public.Document
          .where({ id: documentId, userId: ctx.userId })
          .first();
        if (!doc) {
          return { ok: false, error: `Document ${documentId} not found or not owned by you` };
        }
        return {
          ok: true,
          data: {
            id: doc.id,
            source: doc.source,
            content: doc.content,
            createdAt: doc.createdAt,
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
