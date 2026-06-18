import { createHash } from 'node:crypto';

/**
 * Produces a deterministic content hash for an arbitrary JSON-serializable
 * value. Object keys are sorted recursively so logically-equal payloads hash
 * identically regardless of key order. Used to stamp `immutableHash` on
 * published ProcessVersions so any later tampering is detectable.
 */
export function stableHash(value: unknown): string {
  return createHash('sha256').update(canonicalize(value)).digest('hex');
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`)
    .join(',')}}`;
}
