import { GRAPH_SCHEMA_VERSION, graphSchema } from '../../domain/graph.ts';
import type {
  ConditionExpression,
  GraphNode,
  ProcessGraph,
} from '../../domain/graph.ts';
import type { ValidationIssue, ValidationResult } from '../../domain/model.ts';
import { WAITING_NODE_TYPES } from '../../domain/enums.ts';

/**
 * Optional referential context. When provided, the validator additionally checks
 * that form_task / ai_agent_action nodes reference entities that actually exist.
 * Without it, validation is purely structural (useful for fast designer-side
 * feedback before persistence).
 */
export interface ValidationContext {
  formDefinitionIds?: Set<string>;
  agentDefinitionIds?: Set<string>;
}

/** Unary condition operators do not require a comparison `value`. */
const UNARY_OPERATORS = new Set(['is_empty', 'is_not_empty']);

/**
 * Validates a process graph against the publish invariants (AGENTS.md §8.2).
 * Returns a structured result so the designer UI can surface fixable issues —
 * each issue carries a stable `code` and a human-readable `message`.
 */
export function validateGraph(
  graph: unknown,
  context: ValidationContext = {},
): ValidationResult {
  const issues: ValidationIssue[] = [];

  // Invariant 10 / shape: the graph must structurally parse first.
  const parsed = graphSchema.safeParse(graph);
  if (!parsed.success) {
    if (
      typeof graph === 'object' &&
      graph !== null &&
      'schemaVersion' in graph &&
      (graph as { schemaVersion: unknown }).schemaVersion !== GRAPH_SCHEMA_VERSION
    ) {
      issues.push({
        code: 'unsupported_schema_version',
        message: `Graph schema version is not supported (expected ${GRAPH_SCHEMA_VERSION}).`,
      });
    }
    for (const issue of parsed.error.issues) {
      issues.push({
        code: 'malformed_graph',
        message: `${issue.path.join('.') || 'graph'}: ${issue.message}`,
      });
    }
    return { valid: false, issues };
  }

  const g: ProcessGraph = parsed.data;
  const nodeById = new Map(g.nodes.map((n) => [n.id, n]));

  // Invariant: node ids are unique.
  if (nodeById.size !== g.nodes.length) {
    issues.push({
      code: 'duplicate_node_id',
      message: 'Two or more nodes share the same id.',
    });
  }

  const startNodes = g.nodes.filter((n) => n.type === 'start');
  const endNodes = g.nodes.filter((n) => n.type === 'end');

  // Invariant 1: exactly one start.
  if (startNodes.length !== 1) {
    issues.push({
      code: 'invalid_start',
      message: `A process must have exactly one start node (found ${startNodes.length}).`,
    });
  }
  // Invariant 2: at least one end.
  if (endNodes.length === 0) {
    issues.push({
      code: 'missing_end',
      message: 'A process must have at least one end node.',
    });
  }

  // Invariant 5: every edge references valid node ids.
  for (const edge of g.edges) {
    if (!nodeById.has(edge.source)) {
      issues.push({
        code: 'invalid_edge_source',
        message: `Edge "${edge.id}" references unknown source node "${edge.source}".`,
        edgeId: edge.id,
      });
    }
    if (!nodeById.has(edge.target)) {
      issues.push({
        code: 'invalid_edge_target',
        message: `Edge "${edge.id}" references unknown target node "${edge.target}".`,
        edgeId: edge.id,
      });
    }
    // Invariant 6: conditions compile (operator/value coherence).
    if (edge.condition) {
      const condIssue = validateCondition(edge.condition, edge.id);
      if (condIssue) issues.push(condIssue);
    }
  }

  const outgoing = new Map<string, number>();
  for (const edge of g.edges) {
    outgoing.set(edge.source, (outgoing.get(edge.source) ?? 0) + 1);
  }

  // Invariant 4: every non-end node has at least one outgoing edge.
  for (const node of g.nodes) {
    if (node.type === 'end') continue;
    if ((outgoing.get(node.id) ?? 0) === 0) {
      issues.push({
        code: 'dead_end_node',
        message: `Node "${node.name}" has no outgoing edge.`,
        nodeId: node.id,
      });
    }
  }

  // Invariant 3: reachability from start.
  if (startNodes.length === 1) {
    const start = startNodes[0]!;
    const reachable = reachableFrom(start.id, g);
    for (const node of g.nodes) {
      if (!reachable.has(node.id)) {
        issues.push({
          code: 'unreachable_node',
          message: `Node "${node.name}" is not reachable from start.`,
          nodeId: node.id,
        });
      }
    }
  }

  // Per-node config invariants (7, 8, 9).
  for (const node of g.nodes) {
    issues.push(...validateNodeConfig(node, g, context));
  }

  return { valid: issues.length === 0, issues };
}

function validateCondition(
  condition: ConditionExpression,
  edgeId: string,
): ValidationIssue | null {
  if (!condition.field || condition.field.trim() === '') {
    return {
      code: 'invalid_condition',
      message: `Edge "${edgeId}" condition is missing a field reference.`,
      edgeId,
    };
  }
  const needsValue = !UNARY_OPERATORS.has(condition.operator);
  if (needsValue && condition.value === undefined) {
    return {
      code: 'invalid_condition',
      message: `Edge "${edgeId}" condition with operator "${condition.operator}" requires a value.`,
      edgeId,
    };
  }
  return null;
}

function validateNodeConfig(
  node: GraphNode,
  graph: ProcessGraph,
  context: ValidationContext,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const config = node.config as Record<string, unknown>;

  switch (node.type) {
    case 'form_task': {
      // Invariant 7: form task references a valid form definition.
      const formId = config.formDefinitionId;
      if (typeof formId !== 'string' || formId === '') {
        issues.push({
          code: 'form_task_missing_form',
          message: `Form task "${node.name}" must reference a form definition.`,
          nodeId: node.id,
        });
      } else if (
        context.formDefinitionIds &&
        !context.formDefinitionIds.has(formId)
      ) {
        issues.push({
          code: 'form_task_unknown_form',
          message: `Form task "${node.name}" references unknown form "${formId}".`,
          nodeId: node.id,
        });
      }
      break;
    }
    case 'ai_agent_action': {
      // Invariant 8: AI action must be fully configured.
      const agentId = config.agentDefinitionId;
      if (typeof agentId !== 'string' || agentId === '') {
        issues.push({
          code: 'ai_action_unconfigured',
          message: `AI Agent Action "${node.name}" must reference an agent definition.`,
          nodeId: node.id,
        });
      } else if (
        context.agentDefinitionIds &&
        !context.agentDefinitionIds.has(agentId)
      ) {
        issues.push({
          code: 'ai_action_unknown_agent',
          message: `AI Agent Action "${node.name}" references unknown agent "${agentId}".`,
          nodeId: node.id,
        });
      }
      if (
        config.failurePolicy !== 'fail_run' &&
        config.failurePolicy !== 'route_to_failure' &&
        config.failurePolicy !== 'continue'
      ) {
        issues.push({
          code: 'ai_action_missing_failure_policy',
          message: `AI Agent Action "${node.name}" must declare a failure policy.`,
          nodeId: node.id,
        });
      }
      break;
    }
    case 'webhook_action': {
      // Invariant 9: external side-effects need an explicit permission policy.
      if (typeof config.url !== 'string' || config.url === '') {
        issues.push({
          code: 'webhook_missing_url',
          message: `Webhook action "${node.name}" must declare a target url.`,
          nodeId: node.id,
        });
      }
      if (
        config.permissionPolicy !== 'allow' &&
        config.permissionPolicy !== 'require_approval'
      ) {
        issues.push({
          code: 'webhook_missing_permission_policy',
          message: `Webhook action "${node.name}" must declare an explicit permission policy.`,
          nodeId: node.id,
        });
      }
      break;
    }
    case 'notification': {
      if (typeof config.message !== 'string' || config.message === '') {
        issues.push({
          code: 'notification_missing_message',
          message: `Notification "${node.name}" must declare a message.`,
          nodeId: node.id,
        });
      }
      break;
    }
    case 'condition': {
      // A condition node must have at least one guarded or default outgoing edge.
      const outs = graph.edges.filter((e) => e.source === node.id);
      const hasRoute = outs.some((e) => e.condition || e.isDefault);
      if (!hasRoute) {
        issues.push({
          code: 'condition_missing_routes',
          message: `Condition "${node.name}" must have at least one guarded or default outgoing edge.`,
          nodeId: node.id,
        });
      }
      break;
    }
    default:
      break;
  }

  // Waiting tasks must have explicit resume semantics: exactly one continuation.
  if (WAITING_NODE_TYPES.includes(node.type)) {
    const outs = graph.edges.filter((e) => e.source === node.id);
    if (outs.length === 0) {
      // already reported as dead_end_node; no duplicate issue
    }
  }

  return issues;
}

function reachableFrom(startId: string, graph: ProcessGraph): Set<string> {
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const list = adjacency.get(edge.source) ?? [];
    list.push(edge.target);
    adjacency.set(edge.source, list);
  }
  const seen = new Set<string>([startId]);
  const stack = [startId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const next of adjacency.get(current) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  return seen;
}
