import { ApiRequestError, isOutcomeUnknown, orUnknown } from "./api";

/** Somebody else has changed the same since it was loaded, so nothing was written (#1047): with what holds by now. */
export class ChangedMeanwhile<T> extends Error {
  readonly now: T;
  constructor(now: T) {
    super("changed_meanwhile");
    this.now = now;
  }
}

const isChangedMeanwhile = (error: unknown): boolean =>
  error instanceof ApiRequestError && error.code === "changed_meanwhile";

/** The save failed for this page and may be stored all the same: its answer got lost, or the server broke off after it had written. Then the page has to ask what holds now. */
export const mayHaveComeIn = (error: unknown): boolean =>
  isOutcomeUnknown(error) || (error instanceof ApiRequestError && error.status >= 500);

/** Why a save against what was seen failed: also that somebody else has changed the same, and what holds now could not be loaded. */
export const whySaveFailed = <K extends string>(error: unknown, failed: K) =>
  isChangedMeanwhile(error) ? "knowledge.since.notLoaded" : orUnknown(error, failed);

/** Does `save`, and says what holds by now when that is what it was refused for: the form is busy until it can show it. Without an answer to that the refusal stays what it is.
 * `own`: what to do instead when what holds is only what this person has sent themself, with a save whose answer got lost: once more against that, and nobody else is named. */
export async function againstSeen<R, T>(
  save: () => Promise<R>,
  load: () => Promise<T>,
  own?: (now: T) => (() => Promise<R>) | undefined,
): Promise<R> {
  try {
    return await save();
  } catch (error) {
    if (!isChangedMeanwhile(error)) throw error;
    const now = await load().catch(() => undefined);
    if (now === undefined) throw error;
    const again = own?.(now);
    if (again !== undefined) return againstSeen(again, load);
    throw new ChangedMeanwhile(now);
  }
}
