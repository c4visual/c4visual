// What the picture store keeps of a file (ADR-0049 §6): the drawing, never where it comes from.
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import { cleanPicture, InvalidPicture } from "../src/pictures/clean.ts";
import { neutralProfile } from "../src/pictures/colour-profile.ts";
import * as pictures from "./fixtures/pictures.ts";

const { gif, webpAnimated, ...drawn } = pictures;
const bytesOf = (base64: string) => Buffer.from(base64, "base64");
const PICTURES = Object.entries(drawn).map(([name, data]) => [name, bytesOf(data)] as const);

function reasonOf(input: Uint8Array): string {
  try {
    cleanPicture(input);
    return "accepted";
  } catch (error) {
    if (error instanceof InvalidPicture) return error.reason;
    throw error;
  }
}

/** The parts of a file, by name: PNG chunks, JPEG markers before the drawing, WebP chunks. */
function partsOf(file: Buffer): [string, Buffer][] {
  const parts: [string, Buffer][] = [];
  if (file[0] === 0x89) {
    for (let at = 8; at < file.length; ) {
      const length = file.readUInt32BE(at);
      parts.push([file.toString("latin1", at + 4, at + 8), file.subarray(at + 8, at + 8 + length)]);
      at += 12 + length;
    }
  } else if (file[0] === 0xff) {
    for (let at = 2; file[at + 1] !== 0xda; ) {
      const length = file.readUInt16BE(at + 2);
      parts.push([(file[at + 1] as number).toString(16), file.subarray(at + 4, at + 2 + length)]);
      at += 2 + length;
    }
  } else {
    for (let at = 12; at < file.length; ) {
      const length = file.readUInt32LE(at + 4);
      parts.push([file.toString("latin1", at, at + 4), file.subarray(at + 8, at + 8 + length)]);
      at += 8 + length + (length % 2);
    }
  }
  return parts;
}
const part = (file: Buffer, name: string) => partsOf(file).find(([key]) => key === name)?.[1];
const namesOf = (file: Buffer) => partsOf(file).map(([name]) => name);

describe("cleanPicture", () => {
  test.each(PICTURES)(
    "%s: nothing about its origin is left, twice cleaned is the same",
    (_, file) => {
      const clean = cleanPicture(file);
      const content = clean.bytes.toString("latin1");
      // Pillow writes a PNG's profile and nothing else compressed.
      const profile = clean.type === "image/png" ? part(clean.bytes, "iCCP") : undefined;
      const all = content + (profile ? inflateSync(profile.subarray(3)).toString("latin1") : "");
      for (const secret of ["Geheim", "Modell", "2026:12", "xmp", "lcms", "sRGB", "http"])
        expect(all, secret).not.toContain(secret);
      const again = cleanPicture(clean.bytes);
      expect(again).toEqual(clean);
      expect(clean.bytes.length).toBeLessThanOrEqual(file.length + 40);
    },
  );

  test("tells the type and the size it is shown with, whatever the file is called", () => {
    const seen = PICTURES.map(([name, file]) => {
      const { type, width, height } = cleanPicture(file);
      return [name, `${type.slice(6)} ${width}x${height}`];
    });
    expect(Object.fromEntries(seen)).toEqual({
      png: "png 24x16",
      pngRotated: "png 16x24",
      pngPalette: "png 24x16",
      jpeg: "jpeg 16x24",
      jpegProgressive: "jpeg 24x16",
      jpegGrey: "jpeg 24x16",
      jpegCmyk: "jpeg 24x16",
      webp: "webp 24x16",
      webpAlpha: "webp 24x16",
      webpLossless: "webp 24x16",
    });
  });

  test("keeps the rotation alone of an EXIF block, and nothing when there is none", () => {
    const jpeg = cleanPicture(bytesOf(drawn.jpeg)).bytes;
    expect(namesOf(jpeg).slice(0, 3)).toEqual(["e0", "e1", "e2"]);
    // "Exif\0\0", then a TIFF block with one entry: the rotation 6.
    expect(part(jpeg, "e1")).toHaveLength(32);
    expect(part(jpeg, "e1")?.readUInt16LE(6 + 18)).toBe(6);
    expect(part(cleanPicture(bytesOf(drawn.pngRotated)).bytes, "eXIf")?.readUInt16LE(18)).toBe(6);
    expect(namesOf(cleanPicture(bytesOf(drawn.png)).bytes)).toEqual([
      "IHDR",
      "iCCP",
      "IDAT",
      "IEND",
    ]);
  });

  test("keeps what the drawing needs", () => {
    const kept = (name: keyof typeof drawn) => namesOf(cleanPicture(bytesOf(drawn[name])).bytes);
    expect(kept("pngPalette")).toEqual(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);
    // An Adobe segment says how CMYK colours are read; a JFIF header beside it would confuse.
    expect(kept("jpegCmyk")[0]).toBe("ee");
    expect(kept("jpegCmyk")).not.toContain("e0");
    expect(kept("webpAlpha")).toEqual(["VP8X", "ALPH", "VP8 "]);
    expect(kept("webpLossless")).toEqual(["VP8L"]);
    // No browser turns a WebP by its EXIF block.
    expect(kept("webp")).toEqual(["VP8X", "ICCP", "VP8 "]);
  });

  test("drops whatever follows the end of the picture", () => {
    for (const [name, file] of PICTURES) {
      const longer = Buffer.concat([file, Buffer.from("PK\x03\x04<script>Geheimanhang</script>")]);
      expect(cleanPicture(longer).bytes.equals(cleanPicture(file).bytes), name).toBe(true);
    }
  });

  test("refuses what is none of the three types, by the content", () => {
    expect(reasonOf(bytesOf(gif))).toBe("type");
    expect(reasonOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe("type");
    expect(reasonOf(Buffer.from("<html></html>"))).toBe("type");
    expect(reasonOf(Buffer.alloc(0))).toBe("type");
    expect(reasonOf(bytesOf(webpAnimated))).toBe("animated");
  });

  test("a cut off or damaged file is refused or cleaned, never a crash or an endless loop", () => {
    for (const [name, file] of PICTURES) {
      for (let length = 0; length < file.length; length++) {
        const reason = reasonOf(file.subarray(0, length));
        // The last bytes of a WebP may be the filling of its last chunk.
        if (length < file.length - 1)
          expect(["type", "broken"], `${name} ${length}`).toContain(reason);
      }
      for (let at = 0; at < file.length; at++) {
        const damaged = Buffer.from(file);
        damaged[at] = (damaged[at] as number) ^ 0xff;
        reasonOf(damaged);
      }
    }
  });

  test("a picture no browser can draw is refused by its size", () => {
    const png = Buffer.from(cleanPicture(bytesOf(drawn.pngPalette)).bytes);
    const sized = (width: number, height: number) => {
      const jpeg = Buffer.from(bytesOf(drawn.jpegProgressive));
      const at = jpeg.indexOf(Buffer.from([0xff, 0xc2])) + 5;
      jpeg.writeUInt16BE(height, at);
      jpeg.writeUInt16BE(width, at + 2);
      return reasonOf(jpeg);
    };
    expect(sized(10_000, 10_000)).toBe("accepted");
    expect(sized(10_001, 10_000)).toBe("dimensions");
    expect(sized(16_385, 10)).toBe("dimensions");
    expect(sized(0, 10)).toBe("broken");
    png.writeUInt32BE(0x7fffffff, 16);
    // The checksum of the header no longer fits.
    expect(reasonOf(png)).toBe("broken");
  });

  test("a compressed profile that grows without end is left out", () => {
    const file = bytesOf(drawn.png);
    const at = file.indexOf("iCCP") - 4;
    const withProfile = (content: Buffer) => {
      const body = Buffer.concat([Buffer.from("iCCPc\0\0", "latin1"), deflateSync(content)]);
      const frame = Buffer.alloc(8);
      frame.writeUInt32BE(body.length - 4, 0);
      frame.writeUInt32BE(crc32(body), 4);
      const rest = file.subarray(at + 12 + file.readUInt32BE(at));
      return Buffer.concat([
        file.subarray(0, at),
        frame.subarray(0, 4),
        body,
        frame.subarray(4),
        rest,
      ]);
    };
    const profile = part(bytesOf(drawn.webp), "ICCP") as Buffer;
    expect(namesOf(cleanPicture(withProfile(profile)).bytes)).toContain("iCCP");
    const huge = Buffer.concat([profile, Buffer.alloc(20 * 1024 * 1024)]);
    expect(namesOf(cleanPicture(withProfile(huge)).bytes)).not.toContain("iCCP");
  });
});

describe("neutralProfile", () => {
  const profile = part(bytesOf(drawn.webp), "ICCP") as Buffer;

  test("keeps the colours to the last bit and says nothing else", () => {
    const neutral = neutralProfile(profile) as Buffer;
    expect(neutral.length).toBe(neutral.readUInt32BE(0));
    const tag = (file: Buffer, name: string) => {
      for (let entry = 0; entry < file.readUInt32BE(128); entry++) {
        const at = 132 + entry * 12;
        if (file.toString("latin1", at, at + 4) !== name) continue;
        const offset = file.readUInt32BE(at + 4);
        return file.subarray(offset, offset + file.readUInt32BE(at + 8)).toString("hex");
      }
      return undefined;
    };
    for (const name of ["rXYZ", "gXYZ", "bXYZ", "wtpt", "chad", "rTRC", "gTRC", "bTRC"]) {
      expect(tag(neutral, name), name).toBeDefined();
      expect(tag(neutral, name), name).toBe(tag(profile, name));
    }
    // Date, platform, maker, model and author of the header.
    expect(neutral.subarray(24, 36).equals(Buffer.alloc(12))).toBe(true);
    expect(neutral.subarray(40, 64).equals(Buffer.alloc(24))).toBe(true);
    expect(neutral.subarray(80, 128).equals(Buffer.alloc(48))).toBe(true);
    expect(neutralProfile(neutral)).toEqual(neutral);
  });

  test("a cut off profile, one without its colours and one of another colour space give none", () => {
    for (let length = 0; length < profile.length - 40; length += 7)
      expect(neutralProfile(profile.subarray(0, length))).toBeNull();
    const other = Buffer.from(profile);
    other.write("CMYK", 16, "latin1");
    expect(neutralProfile(other)).toBeNull();
    const without = Buffer.from(profile);
    without.write("xxxx", without.indexOf("rTRC"), "latin1");
    expect(neutralProfile(without)).toBeNull();
  });
});
