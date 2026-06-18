/**
 * Clock abstraction so runtime/audit timestamps are injectable and tests stay
 * deterministic. Production uses `systemClock`; tests use a fixed clock.
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

/** A clock that returns a fixed instant, optionally advancing by `stepMs` per call. */
export function fixedClock(start: Date | string, stepMs = 0): Clock {
  let current = new Date(start).getTime();
  return {
    now() {
      const at = new Date(current);
      current += stepMs;
      return at;
    },
  };
}
