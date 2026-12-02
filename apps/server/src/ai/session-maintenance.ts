import { asc, gt } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { interviews } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { InterviewSessionStore } from "./session-store.ts";

export const INTERVIEW_MAINTENANCE_INTERVAL_MS = 86_400_000;
/** Bounded SQL pages, including catch-up for logical deadlines crossed while the server was down. */
export async function maintainInterviewSessions(
  db: Database,
  store: InterviewSessionStore,
): Promise<number> {
  let cursor: string | undefined;
  let pruned = 0;
  for (;;) {
    const page = await db
      .select({ id: interviews.id, userId: interviews.userId })
      .from(interviews)
      .where(cursor === undefined ? undefined : gt(interviews.id, cursor))
      .orderBy(asc(interviews.id))
      .limit(100);
    if (page.length === 0) return pruned;
    for (const row of page) {
      try {
        if (await store.maintain(row.id, row.userId)) pruned++;
      } catch (error) {
        if (!(error instanceof ApiProblem && error.code === "not_found")) throw error;
      }
    }
    cursor = page.at(-1)?.id;
    if (page.length < 100) return pruned;
  }
}

export function scheduleInterviewMaintenance(options: {
  readonly run: () => Promise<number>;
  readonly log: {
    info(details: object, message: string): void;
    error(details: object, message: string): void;
  };
  readonly intervalMs?: number;
}) {
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const run = () => {
    running ??= (async () => {
      try {
        const pruned = await options.run();
        if (pruned > 0) options.log.info({ pruned }, "Interview sensitive contents pruned");
      } catch (error) {
        options.log.error({ err: error }, "Interview lifecycle maintenance failed");
      }
    })().finally(() => {
      running = undefined;
    });
    return running;
  };
  return {
    run,
    start() {
      if (timer !== undefined) return;
      timer = setInterval(
        () => void run(),
        options.intervalMs ?? INTERVIEW_MAINTENANCE_INTERVAL_MS,
      );
      timer.unref();
    },
    async stop() {
      clearInterval(timer);
      timer = undefined;
      await running;
    },
  };
}
