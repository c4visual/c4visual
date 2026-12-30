import { isDictionary, Objects } from "./objects";

// A file whose list of pages names one that is not in it. pdf.js stops at the first of them and forgets all pages behind it without a word. So the missing ones are
// written behind the file as empty pages, as a program does that adds a change to a PDF file, and pdf.js finds all the others.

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

const REFERENCES = /(\d{1,9})\s{1,99}(\d{1,5})\s{1,99}R\b/g;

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
