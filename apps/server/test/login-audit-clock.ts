import type { FailedLoginAuditSchedule } from "../src/auth/login-audit.ts";

/** Moves only audit windows: native password checks, database work and all other timers stay real. */
export function loginAuditClock() {
  let now = 0;
  const pending = new Map<symbol, { at: number; callback: () => void }>();
  const windows: number[] = [];
  const schedule: FailedLoginAuditSchedule = (callback, windowMs) => {
    const id = Symbol();
    windows.push(windowMs);
    pending.set(id, { at: now + windowMs, callback });
    return () => void pending.delete(id);
  };
  return {
    schedule,
    windows,
    get pending() {
      return pending.size;
    },
    advanceBy(ms: number) {
      const target = now + ms;
      while (true) {
        const next = [...pending.entries()]
          .filter(([, entry]) => entry.at <= target)
          .sort(([, a], [, b]) => a.at - b.at)[0];
        if (next === undefined) break;
        const [id, entry] = next;
        now = entry.at;
        pending.delete(id);
        entry.callback();
      }
      now = target;
    },
  };
}
