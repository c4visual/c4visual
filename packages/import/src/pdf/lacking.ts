import { nameOf, valuesOf } from "./entries";
import { Objects } from "./objects";

// Pages whose content is not all in the file, or breaks off. pdf.js reads what is there and says nothing of the rest.

export interface Lack {
  /** Nothing of its content is there. */
  readonly isAll: boolean;
  /** Something is not, or is damaged, and no older page with this number is whole. */
  readonly isPart: boolean;
}

const REFERENCES = /(?<![^ ])(\d{1,9}) \d{1,5} R(?![^ ])/g;
const NAMED = /\/(\S*) (\d{1,9}) \d{1,5} R(?![^ ])/g;
/** Forms in forms, and lists of pages in lists. */
const DEPTH_MAX = 20;

const numbersIn = (value: string): number[] =>
  Array.from(value.matchAll(REFERENCES), ([, number]) => Number(number));

/** Remembers what was found out about a value or an object: many pages say the same. */
function once<Key, Found>(find: (key: Key) => Found): (key: Key) => Found {
  const known = new Map<Key, Found>();
  return (key) => {
    const found = known.get(key);
    if (found !== undefined) return found;
    const own = find(key);
    known.set(key, own);
    return own;
  };
}

/**
 * What the content of these pages lacks, by their objects. A page that is empty on purpose names a content that is there, or none at all. In doubt nothing is said, and no
 * more of a file that costs too much to look through.
 */
export function pagesLacking(data: Uint8Array, pages: Iterable<number>): Map<number, Lack> {
  const objects = new Objects(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  const lacking = new Map<number, Lack>();
  const partsOf = once((contents: string): readonly number[] | undefined => {
    if (contents.startsWith("[")) return [...new Set(numbersIn(contents))];
    const [named] = numbersIn(contents);
    if (named === undefined) return [];
    // One reference leads to the content, or to the list of its parts.
    if (objects.entriesOf(named) !== undefined) return [named];
    const found = objects.of(named);
    if (found?.startsWith("[") === true)
      return [...new Set(numbersIn(valuesOf(`<< /List ${found} >>`).get("List") ?? ""))];
    return found === undefined && objects.isUnread ? undefined : [named];
  });
  const isThere = (parts: readonly number[]) => parts.every((part) => objects.isPlain(part));
  const contentsOf = (page: string) => partsOf(valuesOf(page).get("Contents") ?? "");

  const whole: number[] = [];
  for (const page of pages) {
    const last = objects.of(page);
    const parts = last === undefined ? undefined : contentsOf(last);
    if (objects.isSpent) return lacking;
    if (parts === undefined) continue;
    const isAll =
      parts.length > 0 && parts.every((part) => !objects.isPlain(part) || objects.isNull(part));
    if (isThere(parts)) {
      if (isAll) lacking.set(page, { isAll, isPart: false });
      whole.push(page);
      continue;
    }
    let isPart = true;
    for (const text of objects.versionsOf(page)) {
      const others = contentsOf(text);
      if (others === undefined || isThere(others)) isPart = false;
    }
    if (objects.isSpent) return lacking;
    lacking.set(page, { isAll, isPart });
  }

  const isWhole = once((number: number) => objects.isWhole(number));
  const entriesOf = once((number: number) => valuesOf(objects.of(number) ?? ""));
  const drawnIn = once((number: number): ReadonlySet<string> => {
    const drawn = (objects.dataOf(number) ?? "").matchAll(
      /\/([^\s\0()<>[\]{}/%]{1,200})\s{1,99}Do\b/g,
    );
    return new Set(Array.from(drawn, ([, name = ""]) => nameOf(name)));
  });
  const forms = new Map<number, boolean>();
  /** The names of the forms in a list that end too early, or draw one that does. */
  const brokenIn = (depth: number) => (list: string) => {
    const broken = new Set<string>();
    for (const [, name = "", reference] of list.matchAll(NAMED)) {
      const number = Number(reference);
      if (objects.isSpent) break;
      if (!forms.has(number)) {
        // One that leads back to itself is asked once.
        forms.set(number, false);
        const entries = valuesOf(objects.entriesOf(number) ?? "");
        if (entries.get("Subtype") === "/Form")
          forms.set(number, !isWhole(number) || drawsBroken([number], entries, depth + 1));
      }
      if (forms.get(number) === true) broken.add(nameOf(name));
    }
    return broken;
  };
  const ofPages = once(brokenIn(0));
  /** Whether one of these contents draws a form that ends too early. Several pages may name the same forms, and only one draws them. */
  function drawsBroken(
    contents: readonly number[],
    entries: ReadonlyMap<string, string>,
    depth: number,
  ): boolean {
    if (depth > DEPTH_MAX) return false;
    const listed = xObjectsOf(entries, entriesOf);
    const broken = depth === 0 ? ofPages(listed) : brokenIn(depth)(listed);
    return (
      broken.size > 0 && contents.some((one) => [...drawnIn(one)].some((name) => broken.has(name)))
    );
  }
  for (const page of whole) {
    if (objects.isSpent) break;
    const entries = valuesOf(objects.of(page) ?? "");
    const parts = partsOf(entries.get("Contents") ?? "") ?? [];
    if ((!parts.every(isWhole) || drawsBroken(parts, entries, 0)) && !objects.isSpent)
      lacking.set(page, { isAll: lacking.get(page)?.isAll === true, isPart: true });
  }
  return lacking;
}

/** The forms and pictures that a page or a form may draw. A page may leave it to the list it stands in to name them. */
function xObjectsOf(
  own: ReadonlyMap<string, string>,
  entriesOf: (number: number) => ReadonlyMap<string, string>,
): string {
  /** A value itself, or the entries it leads to. */
  const follow = (value: string): ReadonlyMap<string, string> => {
    const [number] = value.startsWith("<<") ? [] : numbersIn(value);
    return number === undefined ? valuesOf(value) : entriesOf(number);
  };
  let entries = own;
  for (let depth = 0; depth < DEPTH_MAX; depth++) {
    const resources = entries.get("Resources");
    if (resources !== undefined) {
      const listed = follow(resources).get("XObject") ?? "";
      if (listed.startsWith("<<")) return listed;
      return Array.from(follow(listed), ([name, value]) => `/${name} ${value}`).join(" ");
    }
    const [parent] = numbersIn(entries.get("Parent") ?? "");
    if (parent === undefined) return "";
    entries = entriesOf(parent);
  }
  return "";
}
