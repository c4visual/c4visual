import type { SourceRow, StateRow } from "./rows.ts";

// Which came first, an answer given for a source or the state that was prepared with answers of its own (#997). `answersOf` tells it by the times that are stored, and a clock does not:
// two changes fall into one millisecond, and a clock is set back. So whoever answers and whoever opens a state takes the lock of the source first (`lockSource`), and the time that is
// stored is later than what is there by then. **It may be ahead of the clock. That is no mistake:** with `now()` in its place a „Nein“ for the AI would lose against a „Ja“ it came after.
// Nothing else writes `basisAt`, `aiAt` or the `createdAt` of a state (`knowledge-order.test.ts`).

/** `now`, or as little later as it takes to come after all of `others`. */
export const laterThan = (now: Date, others: readonly (Date | null | undefined)[]): Date =>
  new Date(Math.max(now.getTime(), ...others.flatMap((one) => (one ? [one.getTime() + 1] : []))));

/** When a question of the source is answered, whose lock is held; `open`: the state that is open now. */
export const timeOfAnswer = (now: Date, open: Pick<StateRow, "createdAt"> | undefined): Date =>
  laterThan(now, [open?.createdAt]);

/** When a state of the source is opened, whose lock is held. */
export const timeOfOpening = (now: Date, source: Pick<SourceRow, "basisAt" | "aiAt">): Date =>
  laterThan(now, [source.basisAt, source.aiAt]);
