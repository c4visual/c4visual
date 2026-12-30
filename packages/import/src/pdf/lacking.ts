import { nameOf, valuesOf, wordsOf } from "./entries";
import { Objects } from "./objects";

// Pages whose content is not all in the file, or breaks off. pdf.js reads what is there and says nothing of the rest.

export interface Lack {
  /** Nothing of its content is there. */
  readonly isAll: boolean;
  /** Something is not, or is damaged, and no older page with this number is whole. */
  readonly isPart: boolean;
}

const REFERENCES = /(?<![^ ])(\d{1,9}) \d{1,5} R(?![^ ])/g;
const NAMED = /\/([^\s/]*) (\d{1,9}) \d{1,5} R(?![^ ])/g;
/** Forms in forms, and lists of pages in lists. */
const DEPTH_MAX = 20;
/** Different forms and pictures of one content. */
const DRAWN_MAX = 10_000;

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
    const inList = (list: string) => [...new Set(numbersIn(list))];
    if (contents.startsWith("[")) return inList(contents);
    const [named] = numbersIn(contents);
    if (named === undefined) return [];
    // One reference leads to the content, or to the list of its parts.
    if (objects.entriesOf(named) !== undefined) return [named];
    const found = objects.of(named);
    if (found?.startsWith("[") === true) return inList(wordsOf(found));
    return found === undefined && objects.isUnread ? undefined : [named];
  });
  const isThere = (parts: readonly number[]) => parts.every((part) => objects.isPlain(part));
  const contentsOf = (page: string) => partsOf(valuesOf(page).get("Contents") ?? "");

  /** Those with all of their parts, as far as these are to be seen. */
  const complete: number[] = [];
  for (const page of pages) {
    const last = objects.of(page);
    const parts = last === undefined ? [] : contentsOf(last);
    if (objects.isSpent) return lacking;
    const isAll =
      parts === undefined ||
      (parts.length > 0 && parts.every((part) => !objects.isPlain(part) || objects.isNull(part)));
    const isWhole = parts !== undefined && isThere(parts);
    if (isWhole) complete.push(page);
    // Nobody can say it where the list of the parts was not found.
    const isPart =
      !isWhole &&
      parts !== undefined &&
      ![...objects.versionsOf(page)].some((text) => isThere(contentsOf(text) ?? []));
    if (objects.isSpent) return lacking;
    if (isAll || isPart) lacking.set(page, { isAll, isPart });
  }

  const isWhole = once((number: number) => objects.isWhole(number));
  const entriesOf = once((number: number) => {
    const values = valuesOf(objects.of(number) ?? "");
    return {
      resources: values.get("Resources"),
      parent: values.get("Parent"),
      xObject: values.get("XObject"),
    };
  });
  const listOf = once((number: number) => wordsOf(objects.of(number) ?? ""));
  const drawnIn = once((number: number): ReadonlySet<string> => {
    const names = new Set<string>();
    const data = objects.dataOf(number) ?? "";
    for (const [, name = ""] of data.matchAll(/\/([^\s\0()<>[\]{}/%]{1,200})\s{1,99}Do\b/g)) {
      names.add(nameOf(name));
      if (names.size > DRAWN_MAX) break;
    }
    return names;
  });
  /** The forms and pictures that a page or a form may draw. A page may leave it to the list it stands in to name them. */
  const xObjectsOf = (own: ReadonlyMap<string, string>): string => {
    let [resources, parent] = [own.get("Resources"), own.get("Parent")];
    for (let depth = 0; resources === undefined && depth < DEPTH_MAX; depth++) {
      const [above] = numbersIn(parent ?? "");
      if (above === undefined) return "";
      ({ resources, parent } = entriesOf(above));
    }
    if (resources === undefined) return "";
    const [named] = resources.startsWith("<<") ? [] : numbersIn(resources);
    const listed =
      named === undefined ? valuesOf(resources).get("XObject") : entriesOf(named).xObject;
    if (listed === undefined || listed.startsWith("<<")) return listed ?? "";
    const [list] = numbersIn(listed);
    return list === undefined ? "" : listOf(list);
  };
  const forms = new Map<number, boolean>();
  const known = new Map<string, ReadonlySet<string>>();
  /** The names of the forms in a list that end too early, or draw one that does. */
  function brokenIn(list: string, depth: number): ReadonlySet<string> {
    const found = known.get(list);
    if (found !== undefined) return found;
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
    known.set(list, broken);
    return broken;
  }
  /** Whether one of these contents draws a form that ends too early. Several pages may name the same forms, and only one draws them. */
  function drawsBroken(
    contents: readonly number[],
    entries: ReadonlyMap<string, string>,
    depth: number,
  ): boolean {
    if (depth > DEPTH_MAX) return false;
    const broken = brokenIn(xObjectsOf(entries), depth);
    return (
      broken.size > 0 && contents.some((one) => [...drawnIn(one)].some((name) => broken.has(name)))
    );
  }
  const isDamaged = (page: string): boolean => {
    const entries = valuesOf(page);
    const parts = partsOf(entries.get("Contents") ?? "") ?? [];
    return !isThere(parts) || !parts.every(isWhole) || drawsBroken(parts, entries, 0);
  };
  for (const page of complete) {
    if (!isDamaged(objects.of(page) ?? "") || ![...objects.versionsOf(page)].every(isDamaged))
      continue;
    if (objects.isSpent) break;
    lacking.set(page, { isAll: lacking.get(page)?.isAll === true, isPart: true });
  }
  return lacking;
}
