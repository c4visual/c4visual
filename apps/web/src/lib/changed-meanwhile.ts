import { changedValues, isSameValue } from "@c4visual/api-contract";
import { ApiRequestError, isOutcomeUnknown, orUnknown } from "./api";

/** Somebody else has changed the same since it was seen, so nothing was written (#1047): with what holds by now, and what counted as seen. */
export class ChangedMeanwhile extends Error {
  readonly now: unknown;
  readonly seen: unknown;
  constructor(now: unknown, seen: unknown) {
    super("changed_meanwhile");
    this.now = now;
    this.seen = seen;
  }
}

const isChangedMeanwhile = (error: unknown): boolean =>
  error instanceof ApiRequestError && error.code === "changed_meanwhile";

/** The save failed for this page and may be stored all the same: its answer got lost, or the server broke off after it had written. */
export const mayHaveComeIn = (error: unknown): boolean =>
  isOutcomeUnknown(error) || (error instanceof ApiRequestError && error.status >= 500);

/** Why a save against what was seen failed: also that somebody else has changed the same, and what holds now could not be loaded. */
export const whySaveFailed = <K extends string>(error: unknown, failed: K) =>
  isChangedMeanwhile(error) ? "knowledge.since.notLoaded" : orUnknown(error, failed);

/**
 * After a refusal, when nobody has typed on since the save: whoever saved with Enter still has the cursor in the field, and the note never takes it out of one (`ChangedNote`). Then it may:
 * else the next Enter would replace what stands in a note they were not led to.
 */
export const leaveField = () => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
};

/** A save of which nobody knows whether it came in. */
export interface LostSave<T> {
  readonly seen: T;
  readonly said: T;
}

const read = (values: object, name: string): unknown =>
  Object.hasOwn(values, name) ? (values as Readonly<Record<string, unknown>>)[name] : undefined;

/** Whether all that a save changed is stored as it said. */
export const hasComeIn = <T extends object>({ seen, said }: LostSave<T>, now: T): boolean =>
  changedValues(seen, said).every((name) => isSameValue(read(now, name), read(said, name)));

/** What counts as seen, once it is known what is stored: what a lost save changed and what is stored just so is this person's own. **Each value for itself:** another one may be somebody else's. */
export function knownSince<T extends object>(seen: T, lost: LostSave<T> | undefined, now: T): T {
  if (lost === undefined) return seen;
  const known = new Map(Object.entries(seen));
  for (const name of changedValues(lost.seen, lost.said)) {
    if (!isSameValue(read(now, name), read(lost.said, name))) continue;
    if (Object.hasOwn(now, name)) known.set(name, read(now, name));
    else known.delete(name);
  }
  return Object.fromEntries(known) as T;
}

/** Two of them, neither settled: of a value both have changed the later one counts. */
export function mergedLost<T extends object>(
  before: LostSave<T> | undefined,
  { seen, said }: LostSave<T>,
): LostSave<T> {
  if (before === undefined) return { seen, said };
  const names = changedValues(seen, said) as (keyof T)[];
  const pick = (values: T) => Object.fromEntries(names.map((name) => [name, values[name]]));
  return { seen: { ...before.seen, ...pick(seen) }, said: { ...before.said, ...pick(said) } };
}

interface SeenSave<T, A> extends LostSave<T> {
  /** The save before, when nobody knows yet whether it came in. */
  readonly lost: LostSave<T> | undefined;
  readonly onLost: (lost: LostSave<T>) => void;
  /** It is known now what became of the save before: with what counts as seen from here on. */
  readonly onKnown: (seen: T) => void;
  readonly put: (seen: T) => Promise<A>;
  readonly load: () => Promise<A>;
  readonly valuesOf: (answer: A) => T;
}

/**
 * Saves what somebody says against what they saw (#1047).
 * - **A save whose end is unknown is asked for at once:** what came in is saved, whatever became of the answer.
 * - When that cannot be asked either, `onLost` keeps it, and **the next save asks first** and sends nothing before it knows, unless the page has loaded what is stored since: that settles
 *   it as well (`knownSince`). So nobody else is named for one's own save, and one that did
 *   not come in is not taken for one that did.
 *
 * @throws ChangedMeanwhile when somebody else has changed the same; without an answer to what holds now, the refusal stays what it is
 */
export async function saveSeen<T extends object, A>(save: SeenSave<T, A>): Promise<A> {
  const { said, lost, onLost, onKnown, put, load, valuesOf } = save;
  let { seen } = save;
  if (lost !== undefined) {
    seen = knownSince(seen, lost, valuesOf(await load()));
    onKnown(seen);
  }
  try {
    return await put(seen);
  } catch (error) {
    const isRefused = isChangedMeanwhile(error);
    if (!isRefused && !mayHaveComeIn(error)) throw error;
    const now = await load().catch(() => undefined);
    if (isRefused) throw now === undefined ? error : new ChangedMeanwhile(now, seen);
    if (now !== undefined && hasComeIn({ seen, said }, valuesOf(now))) return now;
    if (now === undefined) onLost({ seen, said });
    throw error;
  }
}
