import { crc32, deflateRawSync } from "node:zlib";

// Writes a zip file entry by entry, so an archive with many pictures needs the memory of one. Every
// entry's size and checksum are known before it is written, so any reader can unpack the file as a stream.

export interface ZipFile {
  /** A path relative to the archive, with `/`. */
  readonly path: string;
  readonly content: Uint8Array;
  /** `false` for content that is compressed already, such as a picture. */
  readonly compress: boolean;
}

/** What a zip without the zip64 extension can hold: 4 GB and 65535 files. */
export const ZIP_MAX_BYTES = 0xffffffff;
export const ZIP_MAX_FILES = 0xffff;

/** Bit 11: the names are UTF-8. */
const UTF8_NAMES = 0x0800;
const VERSION = 20;

/** MS-DOS date and time of `at` in UTC, which starts in 1980. */
function dosTime(at: Date): number {
  const date =
    (Math.max(0, at.getUTCFullYear() - 1980) << 9) |
    ((at.getUTCMonth() + 1) << 5) |
    at.getUTCDate();
  const time =
    (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | Math.floor(at.getUTCSeconds() / 2);
  return ((date << 16) | time) >>> 0;
}

/** @throws RangeError when the archive grows over {@link ZIP_MAX_BYTES} or {@link ZIP_MAX_FILES} */
export async function* zip(
  files: AsyncIterable<ZipFile>,
  modified: Date,
): AsyncGenerator<Buffer, void> {
  const directory: Buffer[] = [];
  const time = dosTime(modified);
  let offset = 0;
  for await (const file of files) {
    const name = Buffer.from(file.path, "utf8");
    const content = file.compress ? deflateRawSync(file.content) : Buffer.from(file.content);
    // The part a local header and its directory entry share, from the version on.
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(VERSION, 0);
    shared.writeUInt16LE(UTF8_NAMES, 2);
    shared.writeUInt16LE(file.compress ? 8 : 0, 4);
    shared.writeUInt32LE(time, 6);
    shared.writeUInt32LE(crc32(file.content), 10);
    shared.writeUInt32LE(content.length, 14);
    shared.writeUInt32LE(file.content.length, 18);
    shared.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), shared, name]);
    const entry = Buffer.alloc(46);
    entry.write("PK\x01\x02", 0, "latin1");
    entry.writeUInt16LE(VERSION, 4);
    shared.copy(entry, 6);
    entry.writeUInt32LE(offset, 42);
    directory.push(Buffer.concat([entry, name]));
    offset += local.length + content.length;
    if (directory.length > ZIP_MAX_FILES || offset > ZIP_MAX_BYTES)
      throw new RangeError("The archive is too large for a zip file");
    yield local;
    yield content;
  }
  const entries = Buffer.concat(directory);
  if (offset + entries.length > ZIP_MAX_BYTES)
    throw new RangeError("The archive is too large for a zip file");
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(directory.length, 8);
  end.writeUInt16LE(directory.length, 10);
  end.writeUInt32LE(entries.length, 12);
  end.writeUInt32LE(offset, 16);
  yield entries;
  yield end;
}
