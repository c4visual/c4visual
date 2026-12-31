// Somebody saves values that others may save, too (#1015, #1047): the request says what the person saw, and server and page decide by this one rule what is written. Pure.

/** One form for what two sides may write differently: a space at the end, an empty text or a value that is missing for none. */
const plain = (value: unknown): unknown => {
  const text = typeof value === "string" ? value.trim() : value;
  return text === "" || text === undefined ? null : text;
};

export const isSameValue = (a: unknown, b: unknown): boolean => plain(a) === plain(b);

/** Single values by their names; one that is missing is none. */
type Values = object;

const read = (values: Values, name: string): unknown =>
  Object.hasOwn(values, name) ? (values as Readonly<Record<string, unknown>>)[name] : undefined;

export interface MergedValues<T> {
  /** What to write. A value nobody has any more is missing. */
  readonly stored: T;
  /** What both have changed, to different things: then nothing of it is written. Sorted. */
  readonly clashes: readonly (keyof T & string)[];
}

/**
 * What a save writes: what the person changed against what they saw, and for all the rest what is stored by now. It clashes where somebody else has changed the same to something else.
 * By value and not by time: trying again after an answer that got lost never refuses itself, and what went to and fro is what they saw.
 *
 * Without `seen` the person saw nothing we know of (a page from before), and all of it is written. `together`: values that are one statement, of which half and half would be nobody's.
 */
export function mergeSeen<T extends Values>(
  now: T,
  seen: T | undefined,
  said: T,
  together: readonly (readonly (keyof T & string)[])[] = [],
): MergedValues<T> {
  if (seen === undefined) return { stored: said, clashes: [] };
  const names = [
    ...new Set([...Object.keys(now), ...Object.keys(seen), ...Object.keys(said)]),
  ].sort() as (keyof T & string)[];
  const grouped = new Set(together.flat());
  const clashes: (keyof T & string)[] = [];
  const stored = new Map<string, unknown>();
  for (const group of [
    ...together,
    ...names.filter((name) => !grouped.has(name)).map((name) => [name]),
  ]) {
    const areSame = (a: T, b: T) =>
      group.every((name) => isSameValue(read(a, name), read(b, name)));
    const isLeft = areSame(said, seen);
    if (!isLeft && !areSame(now, seen) && !areSame(now, said))
      clashes.push(...group.filter((name) => !isSameValue(read(now, name), read(said, name))));
    const from = isLeft ? now : said;
    for (const name of group) if (Object.hasOwn(from, name)) stored.set(name, read(from, name));
  }
  return {
    stored: Object.fromEntries(
      names.flatMap((name) => (stored.has(name) ? [[name, stored.get(name)]] : [])),
    ) as T,
    clashes: clashes.sort(),
  };
}

/** What is another by now than a person saw, by name. */
export function changedValues<T extends Values>(seen: T, now: T): (keyof T & string)[] {
  return (
    [...new Set([...Object.keys(seen), ...Object.keys(now)])].sort() as (keyof T & string)[]
  ).filter((name) => !isSameValue(read(seen, name), read(now, name)));
}
