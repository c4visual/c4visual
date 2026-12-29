import { crc32, inflateRawSync } from "node:zlib";

// A zip archive read by its central directory, each entry inflated no further than the size it
// declares. Shared by the import's workbook packages (zip-xml.ts) and the server's uploads
// (apps/server/src/upload/extract.ts), so both bound the same way what a zip costs to read: the
// directory's records must not share or overlap their data, and an entry's output stops at its
// declared size, so the work is the archive's bytes plus the declared sizes a caller counts.

/** One file or folder of a zip archive, as its central directory describes it. */
export interface ZipEntry {
  /** The name as stored: UTF-8 with the language encoding flag, else one character per byte. */
  readonly name: string;
  /** The compression method: 0 stored, 8 deflate; `inflateZipEntry` reads no other. */
  readonly method: number;
  /** The general purpose flags (bit 0: encrypted). */
  readonly flags: number;
  /** The bytes of the entry's data in the archive. */
  readonly compressedSize: number;
  /** The uncompressed size the central directory declares. */
  readonly size: number;
  /** The CRC-32 of the uncompressed bytes the central directory declares. */
  readonly crc: number;
  /** Whether it is a symbolic link, as Unix writes one. */
  readonly isLink: boolean;
  /** Where the entry's data starts in the archive (after its local header). */
  readonly dataStart: number;
}

/** An archive or entry that cannot be read: no zip, damaged, or records that share data. */
export class ZipFormatError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ZipFormatError";
  }
}

const END_OF_DIRECTORY = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_END_OF_DIRECTORY = 0x06064b50;
const DIRECTORY_RECORD = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const ZIP64_EXTRA = 0x0001;
const UNSET32 = 0xffffffff;
const UNSET16 = 0xffff;
/** The end record's 22 bytes and the longest comment it may carry. */
const END_SEARCH = 22 + 0xffff;

const utf8 = new TextDecoder("utf-8", { fatal: true });

class Bytes {
  readonly data: Uint8Array;
  private readonly view: DataView;

  constructor(data: Uint8Array) {
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  private need(offset: number, length: number): void {
    if (offset < 0 || offset + length > this.data.byteLength) {
      throw new ZipFormatError("The zip archive is cut off");
    }
  }

  u16(offset: number): number {
    this.need(offset, 2);
    return this.view.getUint16(offset, true);
  }

  u32(offset: number): number {
    this.need(offset, 4);
    return this.view.getUint32(offset, true);
  }

  u64(offset: number): number {
    this.need(offset, 8);
    const value =
      this.view.getUint32(offset, true) + this.view.getUint32(offset + 4, true) * 2 ** 32;
    if (!Number.isSafeInteger(value)) throw new ZipFormatError("A zip64 size is out of range");
    return value;
  }

  slice(offset: number, length: number): Uint8Array {
    this.need(offset, length);
    return this.data.subarray(offset, offset + length);
  }
}

/** The end of central directory record's offset; the last one, as zip readers take it. */
function endOfDirectory(bytes: Bytes): number {
  const { data } = bytes;
  const last = data.byteLength - 22;
  for (let at = last; at >= 0 && last - at <= END_SEARCH - 22; at--) {
    if (bytes.u32(at) === END_OF_DIRECTORY) return at;
  }
  throw new ZipFormatError("The file is no zip archive");
}

function entryName(raw: Uint8Array, flags: number): string {
  if ((flags & 0x0800) === 0) {
    let name = "";
    for (const byte of raw) name += String.fromCharCode(byte);
    return name;
  }
  try {
    return utf8.decode(raw);
  } catch {
    throw new ZipFormatError("A zip entry name is not UTF-8");
  }
}

/** A cap on the files (entries not ending in `/`) `readZipDirectory` lists. */
export interface ZipFileLimit {
  readonly maxFiles: number;
  /** The error to throw as soon as the directory lists more than `maxFiles` files. */
  readonly tooMany: () => Error;
}

/**
 * The entries of a zip archive by its central directory (zip64 included), in directory order.
 * Each entry's local header and data must lie inside the archive, and no two entries may share
 * or overlap them: a reader that inflates each entry once then reads every byte of the archive at
 * most once. Nothing is inflated. With `limit`, reading stops at the first file past
 * `limit.maxFiles` (folders not counted) and throws `limit.tooMany()`.
 *
 * @throws ZipFormatError, or `limit.tooMany()`
 */
export function readZipDirectory(data: Uint8Array, limit?: ZipFileLimit): ZipEntry[] {
  const bytes = new Bytes(data);
  const end = endOfDirectory(bytes);
  let count = bytes.u16(end + 10);
  let offset = bytes.u32(end + 16);
  if (end >= 20 && bytes.u32(end - 20) === ZIP64_LOCATOR) {
    const zip64 = bytes.u64(end - 12);
    if (bytes.u32(zip64) !== ZIP64_END_OF_DIRECTORY) {
      throw new ZipFormatError("The zip64 end of central directory is missing");
    }
    count = bytes.u64(zip64 + 32);
    offset = bytes.u64(zip64 + 48);
  } else if (count === UNSET16 && offset === UNSET32) {
    throw new ZipFormatError("The zip64 end of central directory is missing");
  }

  const entries: ZipEntry[] = [];
  let files = 0;
  /** Each entry's local header and data, `[start, end)`. */
  const ranges: Array<readonly [number, number]> = [];
  for (let i = 0; i < count; i++) {
    if (bytes.u32(offset) !== DIRECTORY_RECORD) {
      throw new ZipFormatError("A central directory record is damaged");
    }
    const flags = bytes.u16(offset + 8);
    const method = bytes.u16(offset + 10);
    const crc = bytes.u32(offset + 16);
    let compressedSize = bytes.u32(offset + 20);
    let size = bytes.u32(offset + 24);
    const nameLength = bytes.u16(offset + 28);
    const extraLength = bytes.u16(offset + 30);
    const commentLength = bytes.u16(offset + 32);
    const isLink = ((bytes.u32(offset + 38) >>> 16) & 0xf000) === 0xa000;
    let header = bytes.u32(offset + 42);
    const name = entryName(bytes.slice(offset + 46, nameLength), flags);
    if (limit !== undefined && !name.endsWith("/") && ++files > limit.maxFiles) {
      throw limit.tooMany();
    }
    const extra = offset + 46 + nameLength;
    if (size === UNSET32 || compressedSize === UNSET32 || header === UNSET32) {
      // The zip64 extended information: the 8-byte values of the fields set to 0xFFFFFFFF, in
      // the order size, compressed size, local header offset.
      for (let at = extra; at + 4 <= extra + extraLength; at += 4 + bytes.u16(at + 2)) {
        if (bytes.u16(at) !== ZIP64_EXTRA) continue;
        let field = at + 4;
        if (size === UNSET32) {
          size = bytes.u64(field);
          field += 8;
        }
        if (compressedSize === UNSET32) {
          compressedSize = bytes.u64(field);
          field += 8;
        }
        if (header === UNSET32) header = bytes.u64(field);
        break;
      }
    }
    if (bytes.u32(header) !== LOCAL_HEADER) {
      throw new ZipFormatError(`The local header of zip entry ${name} is missing`);
    }
    const dataStart = header + 30 + bytes.u16(header + 26) + bytes.u16(header + 28);
    bytes.slice(dataStart, compressedSize);
    entries.push({ name, method, flags, compressedSize, size, crc, isLink, dataStart });
    ranges.push([header, dataStart + compressedSize]);
    offset = extra + extraLength + commentLength;
  }

  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++) {
    if ((ranges[i]?.[0] ?? 0) < (ranges[i - 1]?.[1] ?? 0)) {
      throw new ZipFormatError("Zip entries share or overlap their data");
    }
  }
  return entries;
}

/**
 * The uncompressed bytes of a stored or deflated entry, exactly its declared `size` and with its
 * declared CRC-32: a deflate stream is decoded no further than that size, and one that ends before
 * or runs past it is refused, as are bytes with another checksum, an encrypted entry, another
 * compression method and a stored entry whose sizes differ. A stored entry's bytes are a view into `data`, not a copy.
 *
 * @throws ZipFormatError
 */
export function inflateZipEntry(data: Uint8Array, entry: ZipEntry): Uint8Array {
  const { name } = entry;
  if ((entry.flags & 0x0001) !== 0) throw new ZipFormatError(`Zip entry ${name} is encrypted`);
  const compressed = new Bytes(data).slice(entry.dataStart, entry.compressedSize);
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.size) {
      throw new ZipFormatError(`Zip entry ${name} does not have its declared size`);
    }
    return checked(compressed, entry);
  }
  if (entry.method !== 8) {
    throw new ZipFormatError(`Zip entry ${name} uses compression method ${entry.method}`);
  }
  let inflated: Uint8Array;
  try {
    // Node stops decoding as soon as the output passes maxOutputLength (at least 1).
    inflated = inflateRawSync(compressed, { maxOutputLength: Math.max(1, entry.size) });
  } catch (error) {
    throw new ZipFormatError(`Zip entry ${name} is damaged or larger than declared`, {
      cause: error,
    });
  }
  if (inflated.byteLength !== entry.size) {
    throw new ZipFormatError(`Zip entry ${name} does not have its declared size`);
  }
  return checked(inflated, entry);
}

/** `content` when it has the checksum the entry declares: a changed byte is damage. */
function checked(content: Uint8Array, entry: ZipEntry): Uint8Array {
  if (crc32(content) !== entry.crc) {
    throw new ZipFormatError(`Zip entry ${entry.name} does not have its declared checksum`);
  }
  return content;
}
