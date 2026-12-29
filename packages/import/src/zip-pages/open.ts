import { DocumentRefused } from "../document/refused";
import { inflateZipEntry, readZipDirectory, type ZipEntry, ZipFormatError } from "../zip";

// The files of a zip, by what its directory says of them: nothing is unpacked yet.

export function openZip(data: Uint8Array, maxFiles: number): ZipEntry[] {
  return asZip(() =>
    readZipDirectory(data, { maxFiles, tooMany: () => new DocumentRefused("too-many-files") }),
  );
}

/** Runs `read` and answers what the zip reader refuses as a refusal of the file. */
export function asZip<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof ZipFormatError)) throw error;
    throw new DocumentRefused("damaged", { cause: error });
  }
}

/** What macOS puts beside every file. */
const NOISE = /(?:^|\/)(?:__MACOSX\/|\.DS_Store$|Thumbs\.db$)/;

/**
 * The files by their place in the zip. Nothing in it is ever written to a disk, so a way out of its folder would lead nowhere; but whoever made it had
 * something else in mind than pages.
 */
export function filesOf(
  entries: readonly ZipEntry[],
  unpackedBytes: number,
): Map<string, ZipEntry> {
  if (entries.some(({ flags }) => (flags & 1) !== 0)) throw new DocumentRefused("encrypted");
  if (entries.reduce((sum, { size }) => sum + size, 0) > unpackedBytes)
    throw new DocumentRefused("unpacked-too-large");
  const files = new Map<string, ZipEntry>();
  for (const entry of entries) {
    const path = pathOf(entry);
    if (
      entry.isLink ||
      /^(?:\/|[a-z]:)|(?:^|\/)\.\.(?:\/|$)|\0/i.test(path) ||
      /\.zip$/i.test(path)
    )
      throw new DocumentRefused("unsafe-zip");
    if (path.endsWith("/") || NOISE.test(path)) continue;
    const plain = path
      .split("/")
      .filter((part) => part !== "" && part !== ".")
      .join("/");
    if (plain === "") continue;
    if (files.has(plain)) throw new DocumentRefused("damaged");
    files.set(plain, entry);
  }
  return files;
}

/** The upper half of the alphabet of old Windows and DOS programs (code page 850). */
const OLD =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0";
const utf8 = new TextDecoder("utf-8", { fatal: true });

function pathOf({ name, flags }: ZipEntry): string {
  let path = name;
  if ((flags & 0x0800) === 0) {
    try {
      // Many programs write UTF-8 and do not say so.
      path = utf8.decode(Buffer.from(name, "latin1"));
    } catch {
      path = name.replace(/[\x80-\xff]/g, (sign) => OLD[sign.charCodeAt(0) - 0x80] as string);
    }
  }
  return path.replaceAll("\\", "/").normalize("NFC");
}

export const unpack = (data: Uint8Array, entry: ZipEntry): Uint8Array =>
  asZip(() => inflateZipEntry(data, entry));
