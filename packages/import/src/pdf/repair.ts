import { inflateSync } from "node:zlib";

// A file whose list of pages names one that is not in it. pdf.js stops at the first of them and forgets all pages behind it without a word. So the missing ones are
// written behind the file as empty pages, as a program does that adds a change to a PDF file, and pdf.js finds all the others.

/** What is unpacked and looked at of one file, in bytes: the file is hostile, and each number of an object may be named again and again. */
const LOOKED_MAX = 100_000_000;
/** The text of one object that is looked at, and of the entries before a stream. */
const OBJECT_MAX = 4_000_000;
const ENTRIES_MAX = 10_000;
const OBJECTS_MAX = 5_000_000;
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

/** The objects of a file by their number. The last one with a number counts. */
class Objects {
  readonly #file: Buffer;
  readonly #places = new Map<number, number | string>();
  #left = LOOKED_MAX;

  constructor(file: Buffer) {
    this.#file = file;
    // Whether they stand for themselves or in a stream of several, in the order of the file. Each search goes on where the last one ended.
    let packed = file.indexOf("/ObjStm");
    let count = 0;
    for (let at = file.indexOf(" obj"); at !== -1 && count < OBJECTS_MAX; count++) {
      const next = file.indexOf(" obj", at + 4);
      const found = /(\d{1,9})\s\d{1,5}$/.exec(file.toString("latin1", Math.max(0, at - 20), at));
      if (found !== null) this.#places.set(Number(found[1]), at + 4);
      while (packed !== -1 && packed < at) packed = file.indexOf("/ObjStm", at);
      if (packed !== -1 && (next === -1 || packed < next)) this.#unpack(at + 4);
      at = next;
    }
  }

  /** `undefined`: it is not there. */
  of(number: number): string | undefined {
    const place = this.#places.get(number);
    if (typeof place !== "number") return place;
    const about = this.#file.subarray(place, place + OBJECT_MAX);
    const end = about.indexOf("endobj");
    this.#left -= end === -1 ? about.length : end;
    return about.toString("latin1", 0, end === -1 ? undefined : end).trim();
  }

  /** Whether so much was looked at that nothing more is said. */
  get isSpent(): boolean {
    return this.#left <= 0;
  }

  /** Takes the objects out of a stream. */
  #unpack(from: number): void {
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
    const head = (text.slice(0, first).match(/\d{1,9}/g) ?? []).map(Number).slice(0, 2 * count);
    for (let at = 0; at + 1 < head.length; at += 2) {
      const [number = 0, own = 0, , next] = head.slice(at, at + 4);
      const to = next === undefined ? undefined : first + next;
      this.#places.set(number, text.slice(first + own, to).trim());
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
    if (text === undefined || !text.startsWith("<<")) {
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
    return [...kids.slice(0, end).matchAll(/(\d{1,9})\s+(\d{1,5})\s+R\b/g)].every(
      ([, number, generation]) => walk([Number(number), Number(generation)], depth + 1),
    );
  };
  return walk(pages, 0) ? missing : undefined;
}

export interface Repaired {
  readonly file: Uint8Array;
  /** The numbers of the objects that stand for a missing page. */
  readonly missing: ReadonlySet<number>;
}

/** The file with an empty page for each one that is missing. `undefined`: none is, or nobody can say which. */
export function withMissingPages(data: Uint8Array): Repaired | undefined {
  const file = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const last = (key: string) => {
    const at = file.lastIndexOf(key);
    return at === -1 ? "" : file.toString("latin1", at, at + 400);
  };
  const root = referenceIn(last("/Root"), "/Root");
  // What is written behind an encrypted file would have to be encrypted, too.
  if (root === undefined || file.includes("/Encrypt")) return undefined;
  const missing = missingPages(new Objects(file), root);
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
