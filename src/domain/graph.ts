import { z } from 'zod';
import { CONDITION_OPERATORS, NODE_TYPES } from './enums.ts';

/**
 * Process graph schema. The graph is the heart of a ProcessVersion: a typed,
 * serializable set of nodes and edges. It is validated structurally here (shape)
 * and semantically by the graph validator (reachability, invariants).
 *
 * Conditions use a safe, declarative expression format — never arbitrary code
 * (AGENTS.md §11.3). `field` is a dot-path into the run variables.
 */

export const GRAPH_SCHEMA_VERSION = 1;

export const conditionExpressionSchema = z.object({
  field: z.string().min(1),
  operator: z.enum(CONDITION_OPERATORS),
  // Unary operators (is_empty/is_not_empty) ignore `value`.
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
});
export type ConditionExpression = z.infer<typeof conditionExpressionSchema>;

export const positionSchema = z.object({
  x: z.number(),
  y: z.number(),
});

/**
 * Node config is type-specific. We keep it as an open record at the schema layer
 * and enforce per-type required keys in the validator, so adding a node type
 * does not require a schema migration.
 */
export const nodeSchema = z.object({
  id: z.string().min(1),
  type: z.enum(NODE_TYPES),
  name: z.string().min(1),
  config: z.record(z.string(), z.unknown()).default({}),
  position: positionSchema.optional(),
});
export type GraphNode = z.infer<typeof nodeSchema>;

export const edgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  /** Optional guard. Edge is taken only if the condition evaluates true. */
  condition: conditionExpressionSchema.optional(),
  /** Marks the fallback edge out of a condition node when no guard matches. */
  isDefault: z.boolean().optional(),
});
export type GraphEdge = z.infer<typeof edgeSchema>;

export const graphSchema = z.object({
  schemaVersion: z.literal(GRAPH_SCHEMA_VERSION),
  nodes: z.array(nodeSchema),
  edges: z.array(edgeSchema),
});
export type ProcessGraph = z.infer<typeof graphSchema>;

/** An empty but structurally valid draft graph. */
export function emptyGraph(): ProcessGraph {
  return { schemaVersion: GRAPH_SCHEMA_VERSION, nodes: [], edges: [] };
}
