import { z } from 'zod';
import type { ToolDefinition, ToolContext, ToolResult } from './tool.interface.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

const params = z.object({
  limit: z.number().int().min(1).max(50).optional().describe('Max documents to return (default 20)'),
});

export function createListDocsTool(prisma: PrismaService): ToolDefinition {
  return {
    name: 'list_documents',
    description:
      'List the signed-in user documents (id, source, createdAt, preview). Use to see what is available before searching.',
    parameters: params,
    timeoutMs: 8_000,
    maxRetries: 1,
    async execute(rawArgs: unknown, ctx: ToolContext): Promise<ToolResult> {
      const parsed = params.safeParse(rawArgs);
      if (!parsed.success) {
        return { ok: false, error: `Invalid arguments: ${parsed.error.message}` };
      }
      const limit = parsed.data.limit ?? 20;
      try {
        // Prisma ORM collection API in this project: .where().all() / .first()
        // (no .take / multi-arg orderBy on the chain used here)
        const docs = await prisma.docs.orm.public.Document
          .where({ userId: ctx.userId })
          .all();

        const sorted = [...docs].sort((a: any, b: any) => (b.id ?? 0) - (a.id ?? 0));
        const page = sorted.slice(0, limit);

        return {
          ok: true,
          data: {
            count: page.length,
            documents: page.map((d: any) => ({
              id: d.id,
              source: d.source,
              createdAt: d.createdAt,
              preview: String(d.content ?? '').slice(0, 120),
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
