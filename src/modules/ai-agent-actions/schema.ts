import { z } from 'zod';

/**
 * Minimal JSON-Schema → Zod compiler covering the subset an AI Agent Action
 * output contract needs: typed object properties (string/number/boolean/enum),
 * required keys, and `additionalProperties: false`. AI output is validated
 * against this and quarantined on mismatch (AGENTS.md §9.1).
 */
export interface JsonSchema {
  type?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  enum?: unknown[];
  items?: JsonSchema;
  additionalProperties?: boolean;
}

export function buildZodSchema(schema: JsonSchema): z.ZodTypeAny {
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return z.enum(schema.enum.map(String) as [string, ...string[]]);
  }
  switch (schema.type) {
    case 'string':
      return z.string();
    case 'number':
      return z.number();
    case 'integer':
      return z.number().int();
    case 'boolean':
      return z.boolean();
    case 'array':
      return z.array(schema.items ? buildZodSchema(schema.items) : z.unknown());
    case 'object': {
      const shape: Record<string, z.ZodTypeAny> = {};
      const required = new Set(schema.required ?? []);
      for (const [key, prop] of Object.entries(schema.properties ?? {})) {
        const field = buildZodSchema(prop);
        shape[key] = required.has(key) ? field : field.optional();
      }
      const obj = z.object(shape);
      return schema.additionalProperties === false ? obj.strict() : obj;
    }
    default:
      return z.unknown();
  }
}
