import { crc32, deflateRawSync } from "node:zlib";
import { strToU8, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import {
  DEFAULT_IMPORT_READ_LIMITS,
  ImportError,
  inflateZipEntry,
  readImportFile,
  readZipDirectory,
  ZipFormatError,
  ZipPackage,
} from "../src/index";

// The zip reader of workbook packages and uploads: the central directory's records may not share
// or overlap their data, and each entry is inflated no further than the size it declares, so the
// work of reading a zip is bounded by its bytes and the declared sizes a caller counts.

/** One entry's data as stored in the archive. */
interface Local {
  readonly name: string;
  readonly method: number;
  readonly data: Uint8Array;
  readonly size: number;
  readonly crc: number;
  readonly flags?: number;
}

/** A central directory record: its name, the local entry it points at, its declared size. */
interface Central {
  readonly name: string;
  readonly local: number;
  readonly size?: number;
  readonly compressedSize?: number;
}

function u16(value: number): number[] {
  return [value & 0xff, (value >> 8) & 0xff];
}

function u32(value: number): number[] {
  return [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >>> 24) & 0xff];
}

function u64(value: number): number[] {
  return [...u32(value % 2 ** 32), ...u32(Math.floor(value / 2 ** 32))];
}

function concat(parts: ReadonlyArray<Uint8Array | readonly number[]>): Uint8Array {
  const arrays = parts.map((part) => (part instanceof Uint8Array ? part : Uint8Array.from(part)));
  const out = new Uint8Array(arrays.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of arrays) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * A zip written by hand: the local entries in order, then a central directory whose records may
 * point at any local entry and declare any size (zip64 sizes and offsets with `zip64`).
 */
function handZip(
  locals: readonly Local[],
  central: readonly Central[] = locals.map((local, index) => ({ name: local.name, local: index })),
  options: { readonly zip64?: boolean } = {},
): Uint8Array {
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let at = 0;
  for (const local of locals) {
    const name = strToU8(local.name);
    const header = concat([
      u32(0x04034b50),
      u16(20),
      u16(local.flags ?? 0),
      u16(local.method),
      u32(0),
      u32(0),
      u32(local.data.length),
      u32(local.size),
      u16(name.length),
      u16(0),
      name,
    ]);
    offsets.push(at);
    parts.push(header, local.data);
    at += header.length + local.data.length;
  }
  const directoryStart = at;
  for (const record of central) {
    const local = locals[record.local];
    if (local === undefined) throw new Error("No such local entry");
    const name = strToU8(record.name);
    const size = record.size ?? local.size;
    const compressed = record.compressedSize ?? local.data.length;
    const offset = offsets[record.local] ?? 0;
    const zip64 = options.zip64 === true;
    const extra = zip64 ? concat([u16(1), u16(24), u64(size), u64(compressed), u64(offset)]) : [];
    const bytes = concat([
      u32(0x02014b50),
      u16(45),
      u16(45),
      u16(local.flags ?? 0),
      u16(local.method),
      u32(0),
      u32(local.crc),
      u32(zip64 ? 0xffffffff : compressed),
      u32(zip64 ? 0xffffffff : size),
      u16(name.length),
      u16(extra.length),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(zip64 ? 0xffffffff : offset),
      name,
      extra,
    ]);
    parts.push(bytes);
    at += bytes.length;
  }
  const directorySize = at - directoryStart;
  if (options.zip64 === true) {
    const end64 = at;
    parts.push(
      concat([
        u32(0x06064b50),
        u64(44),
        u16(45),
        u16(45),
        u32(0),
        u32(0),
        u64(central.length),
        u64(central.length),
        u64(directorySize),
        u64(directoryStart),
      ]),
      concat([u32(0x07064b50), u32(0), u64(end64), u32(1)]),
    );
  }
  parts.push(
    concat([
      u32(0x06054b50),
      u16(0),
      u16(0),
      u16(options.zip64 === true ? 0xffff : central.length),
      u16(options.zip64 === true ? 0xffff : central.length),
      u32(directorySize),
      u32(options.zip64 === true ? 0xffffffff : directoryStart),
      u16(0),
    ]),
  );
  return concat(parts);
}

function stored(name: string, text: string): Local {
  const data = strToU8(text);
  return { name, method: 0, data, size: data.length, crc: crc32(data) };
}

function deflated(name: string, content: Uint8Array, size = content.length): Local {
  return { name, method: 8, data: deflateRawSync(content), size, crc: crc32(content) };
}

function texts(data: Uint8Array): Record<string, string> {
  return Object.fromEntries(
    readZipDirectory(data).map((entry) => [
      entry.name,
      new TextDecoder().decode(inflateZipEntry(data, entry)),
    ]),
  );
}

describe("readZipDirectory and inflateZipEntry", () => {
  test("read what fflate writes, stored and deflated, names in UTF-8 included", () => {
    const zip = zipSync({
      "a.txt": [strToU8("stored"), { level: 0 }],
      "folder/": new Uint8Array(0),
      "folder/Größe.xml": strToU8("<x>".repeat(1000)),
      "empty.txt": new Uint8Array(0),
    });
    expect(texts(zip)).toEqual({
      "a.txt": "stored",
      "folder/": "",
      "folder/Größe.xml": "<x>".repeat(1000),
      "empty.txt": "",
    });
  });

  test("read a zip64 directory", () => {
    const zip = handZip([stored("a.txt", "one"), deflated("b.txt", strToU8("two"))], undefined, {
      zip64: true,
    });
    expect(texts(zip)).toEqual({ "a.txt": "one", "b.txt": "two" });
  });

  test("refuse records that share or overlap their data", () => {
    const local = deflated("a.xml", new Uint8Array(1024));
    const shared = handZip(
      [local],
      [
        { name: "a.xml", local: 0 },
        { name: "b.xml", local: 0 },
      ],
    );
    expect(() => readZipDirectory(shared)).toThrow(ZipFormatError);
    expect(() => readZipDirectory(shared)).toThrow("share or overlap");
  });

  test("refuse a deflated entry larger than it declares, without decoding it to its end", () => {
    // 64 MiB of zeros in about 64 KB: the old reader decoded all of it into a 1-byte buffer.
    const zip = handZip([deflated("a.xml", new Uint8Array(64 * 1024 * 1024), 1)]);
    const [entry] = readZipDirectory(zip);
    if (entry === undefined) throw new Error("No entry");
    let thrown: unknown;
    try {
      inflateZipEntry(zip, entry);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ZipFormatError);
    expect(thrown).toMatchObject({ message: expect.stringContaining("larger than declared") });
    // zlib stopped at its output limit (maxOutputLength), not at the stream's end.
    expect((thrown as Error).cause).toMatchObject({ code: "ERR_BUFFER_TOO_LARGE" });
  });

  test("refuse an entry smaller than it declares, and a stored one whose sizes differ", () => {
    const short = handZip([deflated("a.xml", strToU8("abc"), 10)]);
    expect(() => texts(short)).toThrow("does not have its declared size");
    const local = stored("a.xml", "abcdef");
    const lying = handZip([local], [{ name: "a.xml", local: 0, size: 1 }]);
    expect(() => texts(lying)).toThrow("does not have its declared size");
  });

  test("refuse an entry whose bytes changed: stored, deflated and beside a data descriptor", () => {
    const text = "Schnittstellen;Größe;".repeat(20);
    for (const entry of [stored("a.csv", text), deflated("a.csv", strToU8(text))]) {
      const zip = handZip([entry]);
      expect(texts(zip)).toEqual({ "a.csv": text });
      const [read] = readZipDirectory(zip);
      if (read === undefined) throw new Error("No entry");
      let refused = 0;
      for (let at = read.dataStart; at < read.dataStart + read.compressedSize; at++) {
        const changed = zip.slice();
        changed[at] = (changed[at] ?? 0) ^ 1;
        // Refused, or a deflate stream that says the same in other words: never another text.
        try {
          expect(texts(changed)).toEqual({ "a.csv": text });
        } catch (error) {
          expect(error).toBeInstanceOf(ZipFormatError);
          refused++;
        }
      }
      expect(refused).toBeGreaterThan(0);
    }
    // The central directory holds the checksum also when the local header leaves it to a data
    // descriptor (flag bit 3), as `handZip` writes 0 there.
    const streamed = { ...stored("a.csv", text), flags: 8 };
    expect(texts(handZip([streamed]))).toEqual({ "a.csv": text });
    expect(() => texts(handZip([{ ...streamed, crc: 0 }]))).toThrow(
      "does not have its declared checksum",
    );
  });

  test("list an entry of another method or an encrypted one, but never inflate it", () => {
    const zip = handZip([
      { ...stored("a.bin", "x"), method: 12 },
      { ...stored("b.bin", "y"), flags: 1 },
    ]);
    const [other, encrypted] = readZipDirectory(zip);
    if (other === undefined || encrypted === undefined) throw new Error("No entries");
    expect(() => inflateZipEntry(zip, other)).toThrow("compression method 12");
    expect(() => inflateZipEntry(zip, encrypted)).toThrow("encrypted");
  });

  test("stop at the first file past a limit, folders not counted", () => {
    const tooMany = () => new Error("too many");
    const folders = handZip([stored("a/", ""), stored("b/", ""), stored("a/x.txt", "x")]);
    expect(readZipDirectory(folders, { maxFiles: 1, tooMany })).toHaveLength(3);
    // The second record shares the first one's data: read to its end, the directory is refused
    // as damaged; with a limit of one file, reading stops before that.
    const shared = handZip(
      [stored("a.txt", "x")],
      [
        { name: "a.txt", local: 0 },
        { name: "b.txt", local: 0 },
      ],
    );
    expect(() => readZipDirectory(shared)).toThrow(ZipFormatError);
    expect(() => readZipDirectory(shared, { maxFiles: 1, tooMany })).toThrow("too many");
  });

  test("refuse what is no zip, and a zip cut off", () => {
    expect(() => readZipDirectory(strToU8("no zip at all, just text"))).toThrow(ZipFormatError);
    const zip = handZip([stored("a.txt", "one")]);
    expect(() => readZipDirectory(zip.subarray(5))).toThrow(ZipFormatError);
  });
});

/** What a refused read threw. */
function refusal(name: string, data: Uint8Array): ImportError {
  try {
    readImportFile({ name, data }, DEFAULT_IMPORT_READ_LIMITS);
  } catch (error) {
    if (error instanceof ImportError) return error;
    throw error;
  }
  throw new Error("The file was read");
}

const unsupported = expect.objectContaining({
  code: "invalid_import",
  details: { reason: "unsupported_format" },
});

describe("ZipPackage", () => {
  test("refuses an entry name listed twice", () => {
    const zip = handZip([stored("mimetype", "x"), stored("mimetype", "y")]);
    expect(refusal("twice.ods", zip)).toEqual(unsupported);
    expect(() => new ZipPackage(zip, DEFAULT_IMPORT_READ_LIMITS)).toThrow(
      "Duplicate zip entry: mimetype",
    );
  });

  test("refuses parts that share one entry's data", () => {
    const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    const relationships = "http://schemas.openxmlformats.org/package/2006/relationships";
    const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const locals = [
      stored(
        "_rels/.rels",
        `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
      stored(
        "xl/workbook.xml",
        `<workbook xmlns="${main}" xmlns:r="${office}"><sheets><sheet name="a" sheetId="1" r:id="rId1"/><sheet name="b" sheetId="2" r:id="rId2"/></sheets></workbook>`,
      ),
      stored(
        "xl/_rels/workbook.xml.rels",
        `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/a.xml"/><Relationship Id="rId2" Type="${office}/worksheet" Target="worksheets/b.xml"/></Relationships>`,
      ),
      stored(
        "xl/worksheets/a.xml",
        `<worksheet xmlns="${main}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c></row></sheetData></worksheet>`,
      ),
    ];
    const honest = handZip(locals);
    expect(() =>
      readImportFile({ name: "a.xlsx", data: honest }, DEFAULT_IMPORT_READ_LIMITS),
    ).toThrow("The worksheet part xl/worksheets/b.xml is missing");
    // Both sheets' parts are one stored entry, each declaring 0 bytes: nothing would be counted.
    const shared = handZip(locals, [
      ...locals.map((local, index) => ({ name: local.name, local: index })),
      { name: "xl/worksheets/b.xml", local: 3, size: 0 },
    ]);
    expect(refusal("shared.xlsx", shared)).toEqual(unsupported);
    expect(refusal("shared.xlsx", shared).message).toBe("The zip archive is unreadable");
  });

  test("refuses a part larger than it declares", () => {
    const zip = handZip([
      deflated("mimetype", strToU8("application/vnd.oasis.opendocument.spreadsheet")),
      deflated("content.xml", new Uint8Array(1024 * 1024), 0),
    ]);
    expect(refusal("bomb.ods", zip)).toEqual(unsupported);
  });
});
