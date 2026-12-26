import { crc32, inflateSync } from "node:zlib";
import {
  type INVALID_PICTURE_REASONS,
  PICTURE_MAX_PIXELS,
  PICTURE_MAX_SIDE,
  type PictureType,
} from "@c4visual/api-contract";
import { neutralProfile } from "./colour-profile.ts";

// A picture file is taken apart and put together again from the parts a browser draws, without
// decoding the drawing itself (ADR-0049 §6): so a photo keeps its quality and loses its place,
// device, time, author, thumbnail and whatever follows its end. Two things survive in a neutral
// form, because the picture would look wrong without them: the rotation and the colour space.

/** Why a file is no picture the store takes: `details.reason` of `invalid_picture`. */
export type InvalidPictureReason = (typeof INVALID_PICTURE_REASONS)[number];

export class InvalidPicture extends Error {
  readonly reason: InvalidPictureReason;
  constructor(reason: InvalidPictureReason, message: string) {
    super(message);
    this.name = "InvalidPicture";
    this.reason = reason;
  }
}

/** A picture as it is stored. `width` and `height` are those it is shown with. */
export interface CleanPicture {
  readonly type: PictureType;
  readonly width: number;
  readonly height: number;
  readonly bytes: Buffer;
}

const broken = (what: string) => new InvalidPicture("broken", `Unreadable picture: ${what}`);

/**
 * The parts a file may have. Real ones have a few thousand at most (a large PNG in pieces of 2 KB has
 * 25,000); a file made of millions of empty ones would cost a hundred times its size in memory.
 */
const MAX_PARTS = 50_000;

/** Counts the parts of one file. */
function partCounter(): () => void {
  let parts = 0;
  return () => {
    if (++parts > MAX_PARTS) throw broken("it has too many parts");
  };
}

/**
 * The picture in `input`, by its content: the same picture always gives the same bytes, and a
 * cleaned one stays as it is.
 *
 * @throws InvalidPicture for anything that is no complete PNG, JPEG or still WebP
 */
export function cleanPicture(input: Uint8Array): CleanPicture {
  const file = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (file.subarray(0, 8).equals(PNG_SIGNATURE)) return cleanPng(file);
  if (file[0] === 0xff && file[1] === SOI) return cleanJpeg(file);
  if (file.toString("latin1", 0, 4) === "RIFF" && file.toString("latin1", 8, 12) === "WEBP")
    return cleanWebp(file);
  throw new InvalidPicture("type", "Neither a PNG, a JPEG nor a WebP by its content");
}

function requireDimensions(width: number, height: number): void {
  if (width < 1 || height < 1) throw broken("no size");
  if (width > PICTURE_MAX_SIDE || height > PICTURE_MAX_SIDE || width * height > PICTURE_MAX_PIXELS)
    throw new InvalidPicture("dimensions", `${width} × ${height} pixels are too many`);
}

function result(
  type: PictureType,
  size: { readonly width: number; readonly height: number },
  orientation: number,
  bytes: Buffer,
): CleanPicture {
  const { width, height } = size;
  // The orientations 5 to 8 turn the picture by a quarter.
  return orientation >= 5
    ? { type, width: height, height: width, bytes }
    : { type, width, height, bytes };
}

// ------------------------------------------------------------------------------------- rotation

/** EXIF tag of the rotation, a short. */
const ORIENTATION_TAG = 0x0112;

/** The rotation (2 to 8) an EXIF block (TIFF structure) names, or 1. Nothing else is read. */
function orientationOf(tiff: Buffer): number {
  const order = tiff.toString("latin1", 0, 4);
  const little = order === "II*\0";
  if (!little && order !== "MM\0*") return 1;
  const short = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  if (tiff.length < 14) return 1;
  const directory = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (directory + 2 > tiff.length) return 1;
  const count = short(directory);
  for (let entry = 0; entry < count; entry++) {
    const at = directory + 2 + entry * 12;
    if (at + 12 > tiff.length) return 1;
    if (short(at) !== ORIENTATION_TAG) continue;
    const value = short(at + 8);
    return short(at + 2) === 3 && value >= 2 && value <= 8 ? value : 1;
  }
  return 1;
}

/** An EXIF block that holds the rotation alone. */
function orientationBlock(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write("II*\0", 0, "latin1");
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(ORIENTATION_TAG, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientation, 18);
  return tiff;
}

// ------------------------------------------------------------------------------------------ PNG

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Whether an ancillary chunk changes how the picture looks and holds exactly the numbers it should; every
 * other one is dropped, so none carries a text along.
 */
function isLook(type: string, length: number, colourType: number): boolean {
  switch (type) {
    case "gAMA":
    case "cICP":
      return length === 4;
    case "cHRM":
      return length === 32;
    case "sRGB":
      return length === 1;
    case "sBIT":
      return length === { 0: 1, 2: 3, 3: 3, 4: 2, 6: 4 }[colourType];
    case "tRNS":
      return colourType === 3 ? length <= 256 : length === { 0: 2, 2: 6 }[colourType];
    default:
      return false;
  }
}

/** Colour types and the bit depths each allows. */
const PNG_DEPTHS: Readonly<Record<number, readonly number[]>> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

/** The largest colour profile that is unpacked from a PNG. */
const MAX_PROFILE_BYTES = 4 * 1024 * 1024;

function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}

function cleanPng(file: Buffer): CleanPicture {
  let size: { width: number; height: number } | undefined;
  let colourType = 0;
  let orientation = 1;
  let profile: Buffer | null = null;
  let palette = false;
  let data: "before" | "in" | "after" = "before";
  const seen = new Set<string>();
  const count = partCounter();
  // The look comes before the palette or the drawing, as the format asks.
  const look: Buffer[] = [];
  const drawing: Buffer[] = [];
  let at = PNG_SIGNATURE.length;
  for (;;) {
    count();
    if (at + 12 > file.length) throw broken("the PNG ends too early");
    const length = file.readUInt32BE(at);
    if (at + 12 + length > file.length) throw broken("a PNG chunk is cut off");
    const type = file.toString("latin1", at + 4, at + 8);
    const chunk = file.subarray(at, at + 12 + length);
    const content = file.subarray(at + 8, at + 8 + length);
    if (crc32(file.subarray(at + 4, at + 8 + length)) !== file.readUInt32BE(at + 8 + length))
      throw broken(`the checksum of a PNG chunk is wrong`);
    at += 12 + length;
    if (size === undefined) {
      if (type !== "IHDR" || length !== 13) throw broken("the PNG has no header");
      size = { width: content.readUInt32BE(0), height: content.readUInt32BE(4) };
      requireDimensions(size.width, size.height);
      colourType = content[9] as number;
      if (
        PNG_DEPTHS[colourType]?.includes(content[8] as number) !== true ||
        content[10] !== 0 ||
        content[11] !== 0 ||
        (content[12] as number) > 1
      )
        throw broken("the PNG header is unknown");
      continue;
    }
    if (type === "IDAT") {
      if (data === "after") throw broken("the PNG's drawing is interrupted");
      data = "in";
      drawing.push(chunk);
      continue;
    }
    if (data === "in") data = "after";
    if (type === "IEND") break;
    if (type === "PLTE") {
      if (palette || data !== "before" || length === 0 || length % 3 !== 0 || length > 768)
        throw broken("the PNG's palette is wrong");
      palette = true;
      // In other colour types it is a mere suggestion.
      if (colourType === 3) look.push(chunk);
    } else if (type === "eXIf" && data === "before") {
      // Behind the drawing browsers disagree about it; Chromium ignores it there.
      orientation = orientationOf(content);
    } else if (type === "iCCP" && data === "before") {
      profile = pngProfile(content);
    } else if (isLook(type, length, colourType)) {
      if (data === "before" && !seen.has(type)) look.push(chunk);
      seen.add(type);
    } else if (/^[A-Z]/.test(type) || !/^[A-Za-z]{4}$/.test(type)) {
      throw broken("the PNG has an unknown part");
    }
  }
  if (size === undefined || drawing.length === 0) throw broken("the PNG has no drawing");
  if (colourType === 3 && !palette) throw broken("the PNG has no palette");
  const header = file.subarray(PNG_SIGNATURE.length, PNG_SIGNATURE.length + 25);
  const parts = [PNG_SIGNATURE, header];
  if (profile !== null)
    // Name "c", compression method 0; stored without compression, so the bytes never depend on zlib.
    parts.push(
      pngChunk("iCCP", Buffer.concat([Buffer.from("c\0\0", "latin1"), storedZlib(profile)])),
    );
  parts.push(...look);
  if (orientation !== 1) parts.push(pngChunk("eXIf", orientationBlock(orientation)));
  const end = pngChunk("IEND", Buffer.alloc(0));
  return result("image/png", size, orientation, Buffer.concat([...parts, ...drawing, end]));
}

function pngProfile(content: Buffer): Buffer | null {
  const name = content.indexOf(0);
  if (name === -1 || content[name + 1] !== 0) return null;
  try {
    return neutralProfile(
      inflateSync(content.subarray(name + 2), { maxOutputLength: MAX_PROFILE_BYTES }),
    );
  } catch {
    return null;
  }
}

/** A zlib stream of stored blocks. */
function storedZlib(data: Buffer): Buffer {
  const parts: Buffer[] = [Buffer.from([0x78, 0x01])];
  for (let at = 0; at < data.length; at += 0xffff) {
    const block = data.subarray(at, at + 0xffff);
    const head = Buffer.alloc(5);
    head[0] = at + block.length >= data.length ? 1 : 0;
    head.writeUInt16LE(block.length, 1);
    head.writeUInt16LE(~block.length & 0xffff, 3);
    parts.push(head, block);
  }
  let a = 1;
  let b = 0;
  for (const byte of data) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(((b << 16) | a) >>> 0);
  return Buffer.concat([...parts, checksum]);
}

// ----------------------------------------------------------------------------------------- JPEG

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const EXIF = Buffer.from("Exif\0\0", "latin1");
const ICC = Buffer.from("ICC_PROFILE\0", "latin1");

function jpegSegment(marker: number, ...content: Buffer[]): Buffer {
  const length = content.reduce((sum, part) => sum + part.length, 2);
  const head = Buffer.from([0xff, marker, length >> 8, length & 0xff]);
  return Buffer.concat([head, ...content]);
}

/** Where the drawing's data that starts at `from` ends: at the next marker that is no restart. */
function endOfScan(file: Buffer, from: number): number {
  let at = from;
  for (;;) {
    at = file.indexOf(0xff, at);
    if (at === -1 || at + 1 >= file.length) throw broken("the JPEG ends too early");
    const next = file[at + 1] as number;
    if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) at += 2;
    else if (next === 0xff) at += 1;
    else return at;
  }
}

function cleanJpeg(file: Buffer): CleanPicture {
  let size: { width: number; height: number } | undefined;
  /** Of the first EXIF segment, as browsers read it, also when it says that nothing is to turn. */
  let turned: number | undefined;
  let components = 0;
  let jfif = false;
  let adobe: Buffer | undefined;
  let scans = 0;
  const count = partCounter();
  const profile = new Map<number, Buffer>();
  let profileParts = 0;
  const drawing: Buffer[] = [];
  let at = 2;
  for (;;) {
    count();
    if (file[at] !== 0xff) throw broken("a JPEG marker is missing");
    while (file[at] === 0xff) at++;
    const marker = file[at++];
    if (marker === undefined) throw broken("the JPEG ends too early");
    if (marker === EOI) break;
    // TEM and restart markers have no content and mean nothing here.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker < 0xc0 || marker === SOI) throw broken("the JPEG has an unknown marker");
    if (at + 2 > file.length) throw broken("the JPEG ends too early");
    const length = file.readUInt16BE(at);
    if (length < 2 || at + length > file.length) throw broken("a JPEG segment is cut off");
    const content = file.subarray(at + 2, at + length);
    at += length;
    if (marker === SOS) {
      if (size === undefined) throw broken("the JPEG has no header");
      const end = endOfScan(file, at);
      drawing.push(jpegSegment(marker, content), file.subarray(at, end));
      scans++;
      at = end;
    } else if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (size !== undefined || content.length < 6) throw broken("the JPEG header is wrong");
      components = content[5] as number;
      if (content[0] !== 8 || ![1, 3, 4].includes(components))
        throw broken("the JPEG header is unknown");
      size = { width: content.readUInt16BE(3), height: content.readUInt16BE(1) };
      requireDimensions(size.width, size.height);
      drawing.push(jpegSegment(marker, content));
    } else if (marker === 0xc4 || marker === 0xdb) {
      drawing.push(jpegSegment(marker, content));
    } else if (marker === 0xdd) {
      if (content.length !== 2) throw broken("the JPEG's restart interval is wrong");
      drawing.push(jpegSegment(marker, content));
    } else if (marker === 0xe0) {
      jfif ||= content.length >= 14 && content.toString("latin1", 0, 5) === "JFIF\0";
    } else if (marker === 0xe1 && content.subarray(0, EXIF.length).equals(EXIF)) {
      turned ??= orientationOf(content.subarray(EXIF.length));
    } else if (marker === 0xe2 && content.subarray(0, ICC.length).equals(ICC)) {
      profile.set(content[ICC.length] ?? 0, content.subarray(ICC.length + 2));
      profileParts = content[ICC.length + 1] ?? 0;
    } else if (
      marker === 0xee &&
      content.length >= 12 &&
      content.toString("latin1", 0, 5) === "Adobe"
    ) {
      // How the colours are to be read; twelve bytes, all of them numbers.
      adobe = content.subarray(0, 12);
    } else if (marker < 0xe0 && marker !== 0xdc) {
      // Arithmetic coding, lossless and hierarchical files: no browser draws them.
      throw broken("the JPEG has a coding no browser draws");
    }
    // Everything else (APPn, comments) is dropped.
  }
  if (size === undefined || scans === 0) throw broken("the JPEG has no drawing");
  const orientation = turned ?? 1;
  const parts: Buffer[] = [Buffer.from([0xff, SOI])];
  // The header that says how the colours are to be read, as every decoder derived from libjpeg decides: with
  // both, JFIF counts for three components and Adobe for four (CMYK); with neither, the file gets
  // none, since then the names of its components say it.
  if (adobe !== undefined && (components === 4 || !jfif)) parts.push(jpegSegment(0xee, adobe));
  else if (jfif)
    parts.push(jpegSegment(0xe0, Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0", "latin1")));
  if (orientation !== 1) parts.push(jpegSegment(0xe1, EXIF, orientationBlock(orientation)));
  const colours = jpegProfile(profile, profileParts);
  // The neutral profile always fits into one segment.
  if (colours !== null) parts.push(jpegSegment(0xe2, ICC, Buffer.from([1, 1]), colours));
  const all = [...parts, ...drawing, Buffer.from([0xff, EOI])];
  return result("image/jpeg", size, orientation, Buffer.concat(all));
}

function jpegProfile(parts: ReadonlyMap<number, Buffer>, count: number): Buffer | null {
  if (parts.size === 0 || parts.size !== count) return null;
  const ordered: Buffer[] = [];
  for (let part = 1; part <= count; part++) {
    const content = parts.get(part);
    if (content === undefined) return null;
    ordered.push(content);
  }
  return neutralProfile(Buffer.concat(ordered));
}

// ----------------------------------------------------------------------------------------- WebP

const WEBP_ALPHA = 0x10;
const WEBP_ICC = 0x20;
const WEBP_ANIMATION = 0x02;

function webpChunk(type: string, content: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, "latin1");
  head.writeUInt32LE(content.length, 4);
  return Buffer.concat([head, content, Buffer.alloc(content.length % 2)]);
}

/** The size a lossy (`VP8 `) or lossless (`VP8L`) frame names, and whether it has transparency. */
function webpFrame(type: string, content: Buffer) {
  if (type === "VP8L") {
    if (content.length < 5 || content[0] !== 0x2f) throw broken("the WebP's drawing is wrong");
    const bits = content.readUInt32LE(1);
    if (bits >>> 29 !== 0) throw broken("the WebP's drawing is unknown");
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
      alpha: ((bits >>> 28) & 1) === 1,
    };
  }
  if (
    content.length < 10 ||
    ((content[0] as number) & 1) !== 0 ||
    content[3] !== 0x9d ||
    content[4] !== 0x01 ||
    content[5] !== 0x2a
  )
    throw broken("the WebP's drawing is wrong");
  return {
    width: content.readUInt16LE(6) & 0x3fff,
    height: content.readUInt16LE(8) & 0x3fff,
    alpha: false,
  };
}

function cleanWebp(file: Buffer): CleanPicture {
  const end = 8 + file.readUInt32LE(4);
  if (end > file.length || end < 20) throw broken("the WebP ends too early");
  let canvas: { width: number; height: number; alpha: boolean } | undefined;
  const count = partCounter();
  let frame: { type: string; content: Buffer } | undefined;
  let alpha: Buffer | undefined;
  let profile: Buffer | null = null;
  for (let at = 12; at < end; ) {
    count();
    if (at + 8 > end) throw broken("a WebP chunk is cut off");
    const type = file.toString("latin1", at, at + 4);
    const length = file.readUInt32LE(at + 4);
    if (at + 8 + length > end) throw broken("a WebP chunk is cut off");
    const content = file.subarray(at + 8, at + 8 + length);
    if (type === "VP8X") {
      if (at !== 12 || length < 10) throw broken("the WebP header is wrong");
      if (((content[0] as number) & WEBP_ANIMATION) !== 0) throw animated();
      canvas = {
        width: content.readUIntLE(4, 3) + 1,
        height: content.readUIntLE(7, 3) + 1,
        // Without the flag browsers draw the picture opaque, whatever the file holds.
        alpha: ((content[0] as number) & WEBP_ALPHA) !== 0,
      };
    } else if (type === "ANIM" || type === "ANMF") {
      throw animated();
    } else if (type === "VP8 " || type === "VP8L") {
      if (frame !== undefined) throw broken("the WebP has two drawings");
      frame = { type, content };
    } else if (type === "ALPH" && frame === undefined) {
      alpha = content;
    } else if (type === "ICCP") {
      profile = neutralProfile(content);
    }
    at += 8 + length + (length % 2);
  }
  if (frame === undefined) throw broken("the WebP has no drawing");
  const drawn = webpFrame(frame.type, frame.content);
  requireDimensions(drawn.width, drawn.height);
  if (canvas !== undefined && (canvas.width !== drawn.width || canvas.height !== drawn.height))
    throw broken("the WebP's sizes differ");
  if (frame.type === "VP8L" || canvas?.alpha !== true) alpha = undefined;
  // A lossless drawing says itself whether it is transparent; a header that denies it wins.
  const denied = drawn.alpha && canvas?.alpha === false;
  const transparent = (drawn.alpha && !denied) || alpha !== undefined;
  const chunks: Buffer[] = [];
  if (alpha !== undefined || profile !== null || denied) {
    const header = Buffer.alloc(10);
    header[0] = (transparent ? WEBP_ALPHA : 0) | (profile !== null ? WEBP_ICC : 0);
    header.writeUIntLE(drawn.width - 1, 4, 3);
    header.writeUIntLE(drawn.height - 1, 7, 3);
    chunks.push(webpChunk("VP8X", header));
  }
  if (profile !== null) chunks.push(webpChunk("ICCP", profile));
  if (alpha !== undefined) chunks.push(webpChunk("ALPH", alpha));
  chunks.push(webpChunk(frame.type, frame.content));
  const body = Buffer.concat([Buffer.from("WEBP", "latin1"), ...chunks]);
  const head = Buffer.alloc(8);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  // Browsers do not turn a WebP by its EXIF block, so that goes as a whole.
  return result("image/webp", drawn, 1, Buffer.concat([head, body]));
}

function animated(): InvalidPicture {
  return new InvalidPicture("animated", "An animated WebP");
}
