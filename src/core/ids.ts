import { randomUUID } from 'node:crypto';

/**
 * Generates a prefixed, sortable-enough unique id. The prefix documents the
 * entity type at a glance (e.g. `ws_…`, `run_…`) which helps auditing and logs.
 */
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}
