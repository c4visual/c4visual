import { inflateRawSync, inflateSync } from "node:zlib";

// A file whose list of pages names one that is not in it. pdf.js stops at the first of them and forgets all pages behind it without a word. So the missing ones are
// written behind the file as empty pages, as a program does that adds a change to a PDF file, and pdf.js finds all the others.

/** What is unpacked and looked at of one file, in bytes: the file is hostile, and each number of an object may be named again and again. */
const LOOKED_MAX = 100_000_000;
/** What looking into a stream costs at least, whatever comes out of it. */
const LOOK = 20_000;
/** The text of one object that is looked at, and of the entries before a stream. */
const OBJECT_MAX = 4_000_000;
const ENTRIES_MAX = 2000;
/** What is unpacked to see whether contents come to their end, of all and of one. */
const UNPACKED_MAX = 300_000_000;
const STREAM_MAX = 20_000_000;
const OBJECTS_MAX = 1_000_000;
const PAGES_MAX = 20_000;
const DEPTH_MAX = 60;

type Reference = readonly [number: number, generation: number];

/** The reference behind the first `key` of an object. */
const referenceIn = (text: string, key: string): Reference | undefined => {
  const at = text.indexOf(key);
  const found = /^\s{0,99}(\d{1,9})\s{1,99}(\d{1,5})\s{1,99}R\b/.exec(
    text.slice(at + key.length, at + key.length + 400),
  );
  return at === -1 || found === null ? undefined : [Number(found[1]), Number(found[2])];
};

/** An entry that leads to an object: its name and the number of that. */
const NAMED = /\/([^\s/<>[\](){}%]{1,200})\s{1,99}(\d{1,9})\s{1,99}\d{1,5}\s{1,99}R\b/g;
const REFERENCES = /(\d{1,9})\s{1,99}(\d{1,5})\s{1,99}R\b/g;

const isDictionary = (text: string | undefined): text is string => text?.startsWith("<<") === true;

/** Without the comments and spaces before it. */
const stripped = (text: string): string => {
  let at = 0;
  for (;;) {
    while (at < text.length && /[\s\0]/.test(text[at] as string)) at++;
    if (text[at] !== "%") return at === 0 ? text : text.slice(at);
    while (at < text.length && !/[\r\n]/.test(text[at] as string)) at++;
  }
};

/** Where an object stands: at a place of the file, or in a stream that was unpacked. `before`: an earlier one with the same number. */
interface Place {
  readonly at: number;
  readonly to?: number;
  readonly from?: string;
  readonly before: Place | undefined;
}

/** A content becomes ten times as long, not a thousand times. One that does may cost more than it is worth. */
const unpackedAtMost = (data: Buffer): number =>
  Math.min(STREAM_MAX, Math.max(100_000, 50 * data.length));

/** The objects of a file by their number. */
class Objects {
  readonly #file: Buffer;
  readonly #places = new Map<number, Place>();
  #left = LOOKED_MAX;
  /** What may still be unpacked to see whether it comes to its end. Of an encrypted file nobody can say it here. */
  #unpacked: number;
  readonly #whole = new Map<number, boolean>();
  #count = 0;

  constructor(file: Buffer) {
    this.#file = file;
    this.#unpacked = file.includes("/Encrypt") ? 0 : UNPACKED_MAX;
    // Whether they stand for themselves or in a stream of several, in the order of the file. Each search goes on where the last one ended.
    let packed = file.indexOf("/ObjStm");
    let at = this.#next(0);
    while (at !== undefined && !this.isSpent) {
      const next = this.#next(at.behind);
      this.#add(at.number, { at: at.behind });
      while (packed !== -1 && packed < at.behind) packed = file.indexOf("/ObjStm", at.behind);
      if (packed !== -1 && (next === undefined || packed < next.behind)) this.#unpack(at.behind);
      at = next;
    }
  }

  #add(number: number, place: Omit<Place, "before">): void {
    this.#places.set(number, { ...place, before: this.#places.get(number) });
    if (++this.#count > OBJECTS_MAX) this.#left = 0;
  }

  /** The next "12 0 obj", with whatever spaces between. */
  #next(from: number): { readonly number: number; readonly behind: number } | undefined {
    for (
      let at = this.#file.indexOf("obj", from);
      at !== -1;
      at = this.#file.indexOf("obj", at + 3)
    ) {
      // Mostly the end of one, "endobj".
      if ((this.#file[at - 1] ?? 0) > 32) continue;
      const before = this.#file.toString("latin1", Math.max(0, at - 40), at);
      const found = /(\d{1,9})[\s\0]{1,12}\d{1,5}[\s\0]{1,12}$/.exec(before);
      if (found !== null) return { number: Number(found[1]), behind: at + 3 };
    }
    return undefined;
  }

  /** The last one with a number that is a dictionary, or the last one: a text of the file may look like the beginning of one. `undefined`: it is not there. */
  of(number: number): string | undefined {
    const last = this.#places.get(number);
    let first: string | undefined;
    for (let place = last, tries = 0; place && tries < 20 && !this.isSpent; tries++) {
      const text = this.#textAt(place);
      if (isDictionary(text)) return text;
      first ??= text;
      place = place.before;
    }
    return first;
  }

  #textAt({ at, to, from }: Place): string {
    if (from !== undefined) {
      const text = from.slice(at, Math.min(to ?? Infinity, at + OBJECT_MAX));
      this.#left -= text.length + 100;
      return stripped(text);
    }
    const about = this.#file.subarray(at, at + OBJECT_MAX);
    const end = about.indexOf("endobj");
    this.#left -= (end === -1 ? about.length : end) + 100;
    return stripped(about.toString("latin1", 0, end === -1 ? undefined : end));
  }

  /** Whether an object stands for itself in the file, as every stream does. */
  isPlain(number: number): boolean {
    let place = this.#places.get(number);
    while (place?.from !== undefined) place = place.before;
    return (
      place !== undefined &&
      !/^\s*null\b/.test(this.#file.toString("latin1", place.at, place.at + 40))
    );
  }

  /** Each place where an object stands for itself, the last one first. */
  *#plain(number: number): Generator<number> {
    let tries = 0;
    for (let place = this.#places.get(number); place && tries < 20; place = place.before)
      if (place.from === undefined) {
        tries++;
        this.#left -= 100;
        yield place.at;
      }
  }

  /** What a stream says of itself; `undefined`: it is none. */
  entriesOf(number: number): string | undefined {
    for (const at of this.#plain(number)) {
      const about = this.#file.subarray(at, at + OBJECT_MAX);
      const end = about.indexOf("stream");
      this.#left -= end === -1 ? about.length : end;
      const entries = about.toString("latin1", 0, Math.max(0, end));
      return end === -1 || entries.includes("endobj") ? undefined : entries;
    }
    return undefined;
  }

  /**
   * Whether the data of a stream come to their end. `false` only where it is certain: they are packed in the one way nearly all are, and every one with this number breaks
   * off or cannot be unpacked.
   */
  isWhole(number: number): boolean {
    const known = this.#whole.get(number);
    if (known !== undefined) return known;
    const places = [...this.#plain(number)];
    const isWhole = places.length === 0 || places.some((at) => this.#endsAt(at));
    this.#whole.set(number, isWhole);
    return isWhole;
  }

  /** The forms and pictures that a content draws, by their names; `undefined`: nobody can say it. */
  drawnIn(number: number): Set<string> | undefined {
    const [at] = this.#plain(number);
    const stream = at === undefined ? undefined : this.#streamAt(at);
    if (stream === undefined) return undefined;
    let { data } = stream;
    if (stream.isPacked)
      try {
        data = inflateRawSync(data.subarray(2), { maxOutputLength: unpackedAtMost(data) });
      } catch {
        return undefined;
      }
    this.#unpacked -= data.length;
    const names = data.toString("latin1").matchAll(/\/([^\s/<>[\](){}%]{1,200})\s{1,99}Do\b/g);
    return new Set(Array.from(names, ([, name = ""]) => name));
  }

  /** The data of a stream that is not packed, or in the one way nearly all are. */
  #streamAt(at: number): { readonly data: Buffer; readonly isPacked: boolean } | undefined {
    const about = this.#file.subarray(at, at + OBJECT_MAX);
    const begin = about.indexOf("stream");
    this.#left -= begin === -1 ? about.length : begin;
    if (begin === -1 || this.#unpacked <= 0) return undefined;
    const entries = about.toString("latin1", 0, begin);
    const isPacked =
      /\/Filter\s{0,99}(?:\/(?:FlateDecode|Fl)\b|\[\s{0,99}\/(?:FlateDecode|Fl)\s{0,99}\])/.test(
        entries,
      );
    const line = /^stream[ \t]{0,99}(?:\r\n?|\n)/.exec(
      about.toString("latin1", begin, begin + 200),
    )?.[0];
    if (line === undefined || (!isPacked && entries.includes("/Filter"))) return undefined;
    const start = at + begin + line.length;
    const end = this.#file.indexOf("endstream", start);
    const data = this.#file.subarray(start, end === -1 ? undefined : end);
    this.#unpacked -= data.length;
    return { data, isPacked };
  }

  #endsAt(at: number): boolean {
    const stream = this.#streamAt(at);
    // One of a few bytes has nothing in it.
    if (stream === undefined || !stream.isPacked || stream.data.length < 4) return true;
    const { data } = stream;
    const [method = 0, flags = 0] = data;
    if ((method & 15) !== 8 || ((method << 8) + flags) % 31 !== 0) return false;
    const maxOutputLength = unpackedAtMost(data);
    this.#unpacked -= maxOutputLength;
    try {
      this.#unpacked += maxOutputLength - inflateSync(data, { maxOutputLength }).length;
      return true;
    } catch (error) {
      const { code } = error as { readonly code?: string };
      // Some programs write everything and do not say that it was all.
      const isOpen = /\0\0\xff\xff\s{0,2}$/.test(data.toString("latin1", data.length - 6));
      if (code === "Z_BUF_ERROR" ? isOpen : code !== "Z_DATA_ERROR") return true;
    }
    // Some leave the sum at the end out or get it wrong, and the text is whole. Where much stands behind the end, damaged data only look like one.
    this.#unpacked -= maxOutputLength;
    try {
      const options = { maxOutputLength, info: true };
      const { engine } = inflateRawSync(data.subarray(2), options) as unknown as {
        readonly engine: { readonly bytesWritten: number };
      };
      return !/[^\s\0]/.test(data.toString("latin1", 2 + engine.bytesWritten + 8));
    } catch {
      return false;
    }
  }

  /** Whether so much was looked at that nothing more is said. */
  get isSpent(): boolean {
    return this.#left <= 0;
  }

  /** Takes the objects out of a stream. */
  #unpack(from: number): void {
    this.#left -= LOOK;
    const about = this.#file.toString("latin1", from, from + ENTRIES_MAX);
    const begin = about.indexOf("stream");
    const numberOf = (key: string) =>
      Number(new RegExp(`/${key}\\s{0,99}(\\d{1,9})`).exec(about.slice(0, begin))?.[1]);
    const [count, first] = [numberOf("N"), numberOf("First")];
    if (begin === -1 || !(count > 0) || !(first > 0) || this.isSpent) return;
    const start = from + begin + (about[begin + 6] === "\r" ? 8 : 7);
    let data = this.#file.subarray(start, start + this.#left);
    if (about.slice(0, begin).includes("/Filter")) {
      try {
        // It ends by itself, whatever stands behind it.
        data = inflateSync(data, { maxOutputLength: this.#left });
      } catch {
        this.#left -= OBJECT_MAX;
        return;
      }
    }
    this.#left -= data.length;
    const text = data.toString("latin1");
    // Two numbers for each: its own, and where it begins behind `first`.
    const numbers = /\d{1,9}/g;
    const next = () => {
      const found = numbers.exec(text);
      return found === null || found.index >= first ? undefined : Number(found[0]);
    };
    let [number, at] = [next(), next()];
    for (let one = 0; one < count && number !== undefined && at !== undefined; one++) {
      const [following, to] = [next(), next()];
      this.#add(number, {
        ...{ from: text, at: first + at },
        ...(to === undefined ? {} : { to: first + to }),
      });
      if (this.isSpent) return;
      [number, at] = [following, to];
    }
  }
}

/** The pages a file names that are not in it; `undefined`: its list of pages cannot be read here. */
function missingPages(objects: Objects, root: Reference): Reference[] | undefined {
  const pages = referenceIn(objects.of(root[0]) ?? "", "/Pages");
  if (pages === undefined) return undefined;
  const missing: Reference[] = [];
  const seen = new Set<number>();
  let count = 0;
  const walk = (one: Reference, depth: number): boolean => {
    if (depth > DEPTH_MAX || ++count > PAGES_MAX || objects.isSpent) return false;
    const text = objects.of(one[0]);
    if (!isDictionary(text)) {
      missing.push(one);
      return depth > 0;
    }
    const at = text.indexOf("/Kids");
    if (at === -1) return true;
    if (seen.has(one[0])) return false;
    seen.add(one[0]);
    const named = referenceIn(text, "/Kids");
    const kids = named === undefined ? text.slice(at + 5) : objects.of(named[0]);
    const end = kids?.indexOf("]") ?? -1;
    if (kids === undefined || end === -1) return false;
    // One by one: a list may name more of them than anybody counts.
    for (const [, number, generation] of kids.slice(0, end).matchAll(REFERENCES))
      if (!walk([Number(number), Number(generation)], depth + 1)) return false;
    return true;
  };
  return walk(pages, 0) && !objects.isSpent ? missing : undefined;
}

export interface Repaired {
  readonly file: Uint8Array;
  /** The numbers of the objects that stand for a missing page. */
  readonly missing: ReadonlySet<number>;
}

/** The file with an empty page for each one that is missing, but for `opened`, the objects pdf.js has found. `undefined`: none is, or nobody can say which. */
export function withMissingPages(
  data: Uint8Array,
  opened: ReadonlySet<number>,
): Repaired | undefined {
  const file = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const last = (key: string) => {
    const at = file.lastIndexOf(key);
    return at === -1 ? "" : file.toString("latin1", at, at + 400);
  };
  const root = referenceIn(last("/Root"), "/Root");
  // What is written behind an encrypted file would have to be encrypted, too.
  if (root === undefined || file.includes("/Encrypt")) return undefined;
  const missing = missingPages(new Objects(file), root)?.filter(([number]) => !opened.has(number));
  if (missing === undefined || missing.length === 0) return undefined;
  const before = /^startxref\s+(\d{1,12})/.exec(last("startxref"))?.[1];
  const own = new Map(missing);
  let written = "\n";
  let table = "";
  for (const [number, generation] of [...own].sort(([a], [b]) => a - b)) {
    const place = String(file.length + written.length).padStart(10, "0");
    table += `${number} 1\n${place} ${String(generation).padStart(5, "0")} n \n`;
    written += `${number} ${generation} obj\n<< /Type /Page /MediaBox [0 0 1 1] /Resources << >> >>\nendobj\n`;
  }
  const from = file.length + written.length;
  const size = [...own.keys()].reduce((most, number) => Math.max(most, number), root[0]) + 1;
  written += `xref\n${table}trailer\n<< /Size ${size} /Root ${root.join(" ")} R ${before === undefined ? "" : `/Prev ${before}`} >>\nstartxref\n${from}\n%%EOF\n`;
  return {
    file: new Uint8Array(Buffer.concat([file, Buffer.from(written, "latin1")])),
    missing: new Set(own.keys()),
  };
}

/** How much of the content of a page is there: nothing of it, or only a part that can be read. */
export type Lack = "all" | "part";

/**
 * The ones among these pages, by their objects, whose content is not all there, or is damaged so that it ends too early, in the page itself or in a form it draws. A page
 * that is empty on purpose names a content that is there, or none at all. Nothing is said of a file that costs too much to look through.
 */
export function pagesLacking(data: Uint8Array, pages: Iterable<number>): Map<number, Lack> {
  const objects = new Objects(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  const lacking = new Map<number, Lack>();
  const forms = new Map<number, boolean>();
  /** Whether one of these contents draws a form that ends too early, or one that does so itself. Several pages may name the same forms, and only one draws them. */
  const drawsBroken = (contents: readonly number[], resources: string, depth: number): boolean => {
    const named =
      /\/XObject\s{0,99}(?:<<([^>]{0,100000})>>|(\d{1,9})\s{1,99}\d{1,5}\s{1,99}R\b)/.exec(
        resources,
      );
    if (named === null || depth > DEPTH_MAX) return false;
    const names = named[1] ?? objects.of(Number(named[2])) ?? "";
    const broken = new Set<string>();
    for (const [, name = "", reference] of names.matchAll(NAMED)) {
      const number = Number(reference);
      if (objects.isSpent) return false;
      if (!forms.has(number)) {
        // One that leads back to itself is asked once.
        forms.set(number, false);
        const entries = objects.entriesOf(number);
        if (entries !== undefined && /\/Subtype\s{0,99}\/Form\b/.test(entries))
          forms.set(
            number,
            !objects.isWhole(number) ||
              drawsBroken([number], resourcesOf(objects, entries), depth + 1),
          );
      }
      if (forms.get(number) === true) broken.add(name);
    }
    return (
      broken.size > 0 &&
      contents.some((one) => [...(objects.drawnIn(one) ?? [])].some((name) => broken.has(name)))
    );
  };
  for (const page of pages) {
    const text = objects.of(page);
    if (objects.isSpent) return new Map();
    if (text === undefined) continue;
    const parts = contentOf(objects, text);
    const there = parts.filter((part) => objects.isPlain(part));
    if (parts.length > 0 && there.length === 0) lacking.set(page, "all");
    else if (
      there.length < parts.length ||
      !there.every((part) => objects.isWhole(part)) ||
      drawsBroken(there, resourcesOf(objects, text), 0)
    )
      lacking.set(page, "part");
  }
  return objects.isSpent ? new Map() : lacking;
}

/** The objects a page names as its content. */
function contentOf(objects: Objects, page: string): number[] {
  const at = page.indexOf("/Contents");
  if (at === -1) return [];
  const inList = (list: string) =>
    [...list.matchAll(REFERENCES)].map(([, number]) => Number(number));
  const named = referenceIn(page, "/Contents")?.[0];
  if (named === undefined)
    return inList(/^\s*\[([^\]]{0,100000})\]/.exec(page.slice(at + 9, at + 100_100))?.[1] ?? "");
  // One reference leads to the content, or to the list of its parts.
  const found = objects.of(named);
  return found?.startsWith("[") === true ? inList(found.slice(0, 100_000)) : [named];
}

/** What a page or a form takes its pictures and forms from. A page may leave it to the list it stands in. */
function resourcesOf(objects: Objects, text: string): string {
  let one = text;
  for (let depth = 0; depth < 20; depth++) {
    const at = one.indexOf("/Resources");
    if (at !== -1) {
      const named = referenceIn(one, "/Resources");
      return named === undefined ? one.slice(at) : (objects.of(named[0]) ?? "");
    }
    const parent = referenceIn(one, "/Parent");
    const above = parent === undefined ? undefined : objects.of(parent[0]);
    if (above === undefined) return "";
    one = above;
  }
  return "";
}
