import { ApiRequestError } from "./api";

/** Somebody else has changed the same since it was loaded, so nothing was written (#1047): with what holds by now. */
export class ChangedMeanwhile<T> extends Error {
  readonly now: T;
  constructor(now: T) {
    super("changed_meanwhile");
    this.now = now;
  }
}

/** Does `save`, and says what holds by now when that is what it was refused for: the form is busy until it can show it. Without an answer to that the refusal stays what it is. */
export async function againstSeen<R, T>(
  save: () => Promise<R>,
  load: () => Promise<T>,
): Promise<R> {
  try {
    return await save();
  } catch (error) {
    if (!(error instanceof ApiRequestError && error.code === "changed_meanwhile")) throw error;
    const now = await load().catch(() => undefined);
    throw now === undefined ? error : new ChangedMeanwhile(now);
  }
}
