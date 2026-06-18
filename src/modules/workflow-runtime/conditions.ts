import type { ConditionExpression } from '../../domain/graph.ts';

/**
 * Evaluates a declarative condition expression against run variables. This is the
 * safe alternative to arbitrary code conditions (AGENTS.md §11.3): only the
 * whitelisted operators below are supported, and `field` is a read-only dot-path
 * into the variables object.
 */
export function evaluateCondition(
  expr: ConditionExpression,
  variables: Record<string, unknown>,
): boolean {
  const left = readPath(variables, expr.field);
  const right = expr.value;

  switch (expr.operator) {
    case 'equals':
      return left === right;
    case 'not_equals':
      return left !== right;
    case 'greater_than':
      return toNumber(left) > toNumber(right);
    case 'greater_than_or_equal':
      return toNumber(left) >= toNumber(right);
    case 'less_than':
      return toNumber(left) < toNumber(right);
    case 'less_than_or_equal':
      return toNumber(left) <= toNumber(right);
    case 'contains':
      return contains(left, right);
    case 'is_empty':
      return isEmpty(left);
    case 'is_not_empty':
      return !isEmpty(left);
    default:
      return false;
  }
}

/** Reads a dot-path (e.g. `approval.decision`) without prototype traversal. */
export function readPath(
  source: Record<string, unknown>,
  path: string,
): unknown {
  let current: unknown = source;
  for (const key of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(current, key)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return Number.NaN;
}

function contains(haystack: unknown, needle: unknown): boolean {
  if (typeof haystack === 'string') return haystack.includes(String(needle));
  if (Array.isArray(haystack)) return haystack.includes(needle);
  return false;
}

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}
