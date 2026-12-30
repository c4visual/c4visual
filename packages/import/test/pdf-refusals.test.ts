import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { expect, test } from "vitest";
import { openPdf } from "../src/pdf/open";
import { line, pdfFile, stream } from "./pdf-fixtures";
import { readAll } from "./pdf-reading";

const refusal = async (
  file: Uint8Array,
  { pages = 10, copyAllowed = false } = {},
): Promise<unknown> =>
  openPdf(file, { pages, copyAllowed }).then(
    (pdf) => pdf.loadingTask.destroy().then(() => "read"),
    (error: { readonly reason?: unknown }) => error.reason ?? error,
  );

const text = (value: string) => new Uint8Array(Buffer.from(value, "latin1"));
const page = { draw: line("Auftrag") };

test("a file is told by its content", async () => {
  expect(await refusal(pdfFile([page]))).toBe("read");
  expect(await refusal(text("PK\u0003\u0004 no document"))).toBe("type");
  expect(await refusal(new Uint8Array())).toBe("type");
  // A mark far inside another file makes no PDF file of it.
  expect(await refusal(text(`${"x".repeat(5000)}%PDF-1.7`))).toBe("type");
});

test("a file that has only its beginning is damaged", async () => {
  expect(await refusal(text("%PDF-1.7\nnothing more"))).toBe("damaged");
});

test("a file with a password is not read", async () => {
  const sample = new URL(
    "../../../examples/knowledge-material/pdf-samples/09-encrypted.pdf",
    import.meta.url,
  );
  const file = () => new Uint8Array(readFileSync(sample));
  expect(await refusal(file())).toBe("encrypted");
  expect(await refusal(file(), { copyAllowed: true })).toBe("encrypted");
});

test("the number of pages has a limit", async () => {
  expect(await refusal(pdfFile([page, page, page]), { pages: 3 })).toBe("read");
  expect(await refusal(pdfFile([page, page, page]), { pages: 2 })).toBe("too-many-pages");
});

/** The cipher of the oldest encrypted PDF files, which Node does not offer any more. */
function rc4(key: Uint8Array, data: Uint8Array): Buffer {
  const box = Uint8Array.from({ length: 256 }, (_, index) => index);
  const swap = (a: number, b: number) => {
    [box[a], box[b]] = [box[b] as number, box[a] as number];
  };
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + (box[i] as number) + (key[i % key.length] as number)) & 255;
    swap(i, j);
  }
  let [i, j] = [0, 0];
  return Buffer.from(
    data.map((byte) => {
      i = (i + 1) & 255;
      j = (j + (box[i] as number)) & 255;
      swap(i, j);
      return byte ^ (box[((box[i] as number) + (box[j] as number)) & 255] as number);
    }),
  );
}

/** A file that opens without a password and says what a reader may do with it. */
function withPermissions(allowed: number): Uint8Array {
  const padding = Buffer.from(
    "28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a",
    "hex",
  );
  const [owner, id] = [Buffer.alloc(32, 7), Buffer.alloc(16, 1)];
  const flags = Buffer.alloc(4);
  flags.writeInt32LE(allowed);
  const digest = createHash("md5")
    .update(Buffer.concat([padding, owner, flags, id]))
    .digest();
  const key = digest.subarray(0, 5);
  const user = rc4(key, padding);
  const hex = (bytes: Buffer) => `<${bytes.toString("hex")}>`;
  // Its content is encrypted with a key of its own: 5 is the number of the object.
  const own = createHash("md5")
    .update(Buffer.concat([key, Buffer.from([5, 0, 0, 0, 0])]))
    .digest();
  const content = stream(
    "/Filter /FlateDecode",
    rc4(own.subarray(0, 10), deflateSync(line("Auftrag"))),
  );
  const packed = Buffer.from(
    pdfFile([{ draw: "" }], {
      objects: [content],
      trailer: `/ID [${hex(id)} ${hex(id)}] /Encrypt << /Filter /Standard /V 1 /R 2 /O ${hex(owner)} /U ${hex(user)} /P ${allowed} >>`,
    }),
  ).toString("latin1");
  return new Uint8Array(
    Buffer.from(packed.replace("/Contents 7 0 R", "/Contents 5 0 R"), "latin1"),
  );
}

test("a file that forbids copying its text is read only when a person has confirmed the right to do so", async () => {
  // Bit 5 allows copying; all others stay allowed.
  expect(await refusal(withPermissions(-4))).toBe("read");
  expect(await refusal(withPermissions(-4 & ~16))).toBe("restricted");
  expect(await refusal(withPermissions(-4 & ~16), { copyAllowed: true })).toBe("read");
  // Encrypted data do not look like packed ones, and nothing is missing from them.
  const { pages } = await readAll(withPermissions(-4));
  expect(pages.map(({ text, lost }) => [text, lost])).toEqual([["Auftrag", {}]]);
});
