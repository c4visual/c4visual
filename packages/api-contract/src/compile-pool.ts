import { z } from "zod";

const count = z.number().int().nonnegative();
const duration = z.number().nonnegative();
const classes = z.strictObject({ interactive: count, interview: count });
/** Process-lifetime aggregates only: never draft content, paths, user or session ids. */
export const CompilePoolStats = z.strictObject({
  capacity: count,
  workers: count,
  terminating: count,
  interviewLimit: count,
  running: classes,
  queued: classes,
  completed: count,
  failed: count,
  overloaded: count,
  cancelled: count,
  queueTimeouts: count,
  executionTimeouts: count,
  /** Workers that stopped on their own (exit, uncaught error, out of memory), not by the pool. */
  crashes: count,
  latency: z.strictObject({
    started: count,
    finished: count,
    queueWaitMsTotal: duration,
    queueWaitMsMax: duration,
    executionMsTotal: duration,
    executionMsMax: duration,
  }),
});
export type CompilePoolStats = z.infer<typeof CompilePoolStats>;
