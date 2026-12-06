import { z } from 'zod';

export type ToolContext = {
  userId: number;
  signal?: AbortSignal;
};

export type ToolResult = {
  ok: boolean;
  data?: unknown;
  error?: string;
};

export interface ToolDefinition {
  name: string;
  description: string;
  /** Zod schema for parameters (used for validation and for the model schema). */
  parameters: z.ZodTypeAny;
  /** Hard timeout in ms for this tool. */
  timeoutMs: number;
  /** Max retries on failure (not on timeout). */
  maxRetries: number;
  execute(args: unknown, ctx: ToolContext): Promise<ToolResult>;
}

/** Convert a Zod schema to a simple JSON Schema-like object for the LLM tool definition. */
export function zodToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  // Minimal converter for object schemas used by tools.
  if (schema instanceof z.ZodObject) {
    const shape = schema.shape;
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [key, value] of Object.entries(shape)) {
      const v = value as z.ZodTypeAny;
      if (v instanceof z.ZodString) {
        properties[key] = { type: 'string', description: v.description };
      } else if (v instanceof z.ZodNumber) {
        properties[key] = { type: 'number', description: v.description };
      } else if (v instanceof z.ZodBoolean) {
        properties[key] = { type: 'boolean', description: v.description };
      } else if (v instanceof z.ZodOptional) {
        const inner = v._def.innerType;
        if (inner instanceof z.ZodString) properties[key] = { type: 'string', description: inner.description };
        else if (inner instanceof z.ZodNumber) properties[key] = { type: 'number', description: inner.description };
        else properties[key] = { type: 'string' };
        continue; // optional
      } else {
        properties[key] = { type: 'string' };
      }
      if (!(v instanceof z.ZodOptional)) required.push(key);
    }
    return {
      type: 'object',
      properties,
      required,
      additionalProperties: false,
    };
  }
  return { type: 'object', properties: {} };
}
