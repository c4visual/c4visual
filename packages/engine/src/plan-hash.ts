import {
  compareStrings,
  contentIdOf,
  type DocumentList,
  type FileChangeSet,
  type FileSet,
  isDocumentPath,
} from "@c4visual/model";

// The `planHash` of `applyOperations` (ADR-0022): a stable hash of the resulting `FileChanges`.
// `commitEdits` commits only if the re-plan on the head has the previewed hash, so two plans with
// the same hash write the same files. SHA-256 written out here: Web Crypto's `crypto.subtle` is
// async and missing outside secure contexts (an intranet install over plain HTTP), and the engine
// imports no Node built-ins.

/**
 * The SHA-256 (lowercase hex) of the change set's canonical JSON:
 * `{"upsert":[[path, content], …],"delete":[path, …]}`, both sorted by path (UTF-16 code units),
 * encoded as UTF-8. Independent of the order of the entries. When `base` holds the deleted files and the texts of
 * documents that are replaced, their content ids join as `"was":[[path, id], …]`: a file that changed since the preview
 * is not deleted, and a text not overwritten, without asking again. Every other change set hashes as before.
 */
export function planHashOf(
  changes: FileChangeSet,
  base?: { readonly files: FileSet; readonly documents: DocumentList | undefined },
): string {
  const upsert = changes.upsert
    .map(({ path, content }) => [path, content] as const)
    .sort(([a], [b]) => compareStrings(a, b));
  const deleted = [...changes.delete].sort(compareStrings);
  const documents = new Map((base?.documents ?? []).map(({ path, id }) => [path, id]));
  // Only a text comes as a whole from the client (`extraChanges`); a planner's edit of a file holds what else is in it.
  const replaced = upsert.flatMap(([path]) => (isDocumentPath(path) ? [path] : []));
  const was = [...deleted, ...replaced].flatMap((path) => {
    const text = base?.files.get(path);
    const id = text === undefined ? documents.get(path) : contentIdOf(text);
    return id == null ? [] : [[path, id] as const];
  });
  return sha256Hex(JSON.stringify({ upsert, delete: deleted, ...(was.length > 0 ? { was } : {}) }));
}

/** SHA-256 (FIPS 180-4) of the UTF-8 encoding of `text`, as 64 lowercase hex digits. */
export function sha256Hex(text: string): string {
  const bytes = utf8(text);
  // Padding: 0x80, zeros, then the bit length as a 64-bit big-endian number.
  const length = bytes.length;
  const blocks = Math.ceil((length + 9) / 64);
  const padded = new Uint8Array(blocks * 64);
  padded.set(bytes);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(length / 0x20000000));
  view.setUint32(padded.length - 4, (length * 8) >>> 0);

  const hash = Uint32Array.from(INITIAL);
  const w = new Uint32Array(64);
  for (let block = 0; block < blocks; block++) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(block * 64 + i * 4);
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15] as number;
      const w2 = w[i - 2] as number;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = ((w[i - 16] as number) + s0 + (w[i - 7] as number) + s1) >>> 0;
    }
    const word = (i: number): number => hash[i] ?? 0;
    let a = word(0);
    let b = word(1);
    let c = word(2);
    let d = word(3);
    let e = word(4);
    let f = word(5);
    let g = word(6);
    let h = word(7);
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + s1 + ch + (ROUND[i] as number) + (w[i] as number)) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, h].forEach((value, i) => {
      hash[i] = (word(i) + value) >>> 0;
    });
  }
  return [...hash].map((word) => word.toString(16).padStart(8, "0")).join("");
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/** UTF-8 bytes of a string; a lone surrogate becomes U+FFFD (as `TextEncoder` does). */
function utf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdfff) {
      const next = text.charCodeAt(i + 1);
      if (code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      } else {
        code = 0xfffd;
      }
    }
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
}

const INITIAL = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

const ROUND = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
