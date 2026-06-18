import { systemClock, type Clock } from '../core/clock.ts';
import { createInMemoryStore, type Store } from '../persistence/store.ts';
import { AuditRecorder } from '../modules/audit/audit.ts';

/**
 * AppContext is the runtime composition root. It bundles the shared singletons
 * (store, clock, audit) that services depend on. Tests build an isolated context
 * with a fixed clock; production uses the system clock and in-memory store.
 */
export interface AppContext {
  store: Store;
  clock: Clock;
  audit: AuditRecorder;
}

export interface CreateAppContextOptions {
  store?: Store;
  clock?: Clock;
}

export function createAppContext(
  options: CreateAppContextOptions = {},
): AppContext {
  const store = options.store ?? createInMemoryStore();
  const clock = options.clock ?? systemClock;
  const audit = new AuditRecorder(store, clock);
  return { store, clock, audit };
}
