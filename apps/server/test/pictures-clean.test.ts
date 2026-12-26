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

  /** The parts of a PNG or JPEG as whole pieces, so a test can put others between them. */
  const pngChunk = (type: string, content: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), content]);
    const frame = Buffer.alloc(8);
    frame.writeUInt32BE(content.length, 0);
    frame.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)]);
  };
  const pngOf = (parts: readonly (readonly [string, Buffer])[]) =>
    Buffer.concat([
      bytesOf(drawn.png).subarray(0, 8),
      ...parts.map(([type, content]) => pngChunk(type, content)),
    ]);
  const segment = (marker: number, content: Buffer | string) => {
    const bytes = Buffer.from(content as string, "latin1");
    return Buffer.concat([Buffer.from([0xff, marker, 0, bytes.length + 2]), bytes]);
  };
  /** A JPEG with `segments` first and without its own headers and details. */
  const jpegOf = (name: "jpeg" | "jpegProgressive", ...segments: Buffer[]) => {
    const file = bytesOf(drawn[name]);
    let at = 2;
    while ((file[at + 1] as number) >= 0xe0) at += 2 + file.readUInt16BE(at + 2);
    return Buffer.concat([file.subarray(0, 2), ...segments, file.subarray(at)]);
  };
  const JFIF = segment(0xe0, "JFIF\0\x01\x01\0\0\x01\0\x01\0\0");
  const adobe = (transform: number) =>
    segment(0xee, `Adobe\0d\0\0\0\0${String.fromCharCode(transform)}`);
  const exif = (orientation: number) =>
    segment(
      0xe1,
      `Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0${String.fromCharCode(orientation)}\0\0\0\0\0\0\0`,
    );

  test("a file made of very many parts is refused, a large one in small pieces is not", () => {
    const parts = partsOf(cleanPicture(bytesOf(drawn.pngPalette)).bytes);
    const empty = (count: number) =>
      pngOf([
        ...parts.slice(0, -2),
        ...Array.from({ length: count }, () => ["IDAT", Buffer.alloc(0)] as const),
        ...parts.slice(-2),
      ]);
    expect(reasonOf(empty(30_000))).toBe("accepted");
    expect(reasonOf(empty(200_000))).toBe("broken");
    const scans = Buffer.alloc(4 * 200_000);
    for (let at = 0; at < scans.length; at += 4) scans.writeUInt32BE(0xffdd0002, at);
    expect(reasonOf(jpegOf("jpeg", scans))).toBe("broken");
    scans.fill(Buffer.from([0xff, 0xfe, 0, 2]));
    expect(reasonOf(jpegOf("jpeg", scans))).toBe("broken");
  });

  test("a JPEG keeps the header its colours are read by, and gets none it did not have", () => {
    const first = (file: Buffer) => namesOf(cleanPicture(file).bytes)[0];
    expect(first(jpegOf("jpeg", JFIF, adobe(0)))).toBe("e0");
    expect(first(jpegOf("jpeg", adobe(0)))).toBe("ee");
    expect(first(jpegOf("jpeg"))).toBe("db");
  });

  test("the first EXIF block counts, and one behind a PNG's drawing does not", () => {
    const size = (file: Buffer) => {
      const { width, height } = cleanPicture(file);
      return `${width}x${height}`;
    };
    expect(size(jpegOf("jpeg", exif(6)))).toBe("16x24");
    expect(size(jpegOf("jpeg", exif(1), exif(6)))).toBe("24x16");
    const parts = partsOf(cleanPicture(bytesOf(drawn.pngRotated)).bytes);
    const turned = parts.find(([type]) => type === "eXIf") as [string, Buffer];
    const others = parts.filter(([type]) => type !== "eXIf");
    expect(size(pngOf(parts))).toBe("16x24");
    expect(size(pngOf([...others.slice(0, -1), turned, ...others.slice(-1)]))).toBe("24x16");
  });

  test("a part that should hold a few numbers carries no text along", () => {
    const parts = partsOf(cleanPicture(bytesOf(drawn.pngPalette)).bytes);
    const secret = Buffer.from("....GPS 48.137 Geheim");
    for (const type of ["gAMA", "cHRM", "sRGB", "cICP", "sBIT"]) {
      const clean = cleanPicture(pngOf([...parts.slice(0, 1), [type, secret], ...parts.slice(1)]));
      expect(clean.bytes.toString("latin1"), type).not.toContain("Geheim");
    }
    const gamma = Buffer.from([0, 0, 0xb1, 0x8f]);
    const kept = cleanPicture(pngOf([...parts.slice(0, 1), ["gAMA", gamma], ...parts.slice(1)]));
    expect(namesOf(kept.bytes)).toContain("gAMA");
    expect(reasonOf(jpegOf("jpeg", segment(0xdd, "\0\x08Geheim")))).toBe("broken");
  });

  test("a WebP whose header says nothing of transparency stays opaque", () => {
    const file = Buffer.from(bytesOf(drawn.webpAlpha));
    expect(namesOf(cleanPicture(file).bytes)).toContain("ALPH");
    const flags = file.indexOf("VP8X") + 8;
    file[flags] = (file[flags] as number) & ~0x10;
    expect(namesOf(cleanPicture(file).bytes)).toEqual(["VP8 "]);
    // A lossless drawing names its transparency too: then the header stays and denies it.
    const lossless = bytesOf(drawn.webpLossless);
    const frame = lossless.subarray(12);
    const header = Buffer.alloc(18);
    header.write("VP8X", 0, "latin1");
    header.writeUInt32LE(10, 4);
    header.writeUIntLE(23, 12, 3);
    header.writeUIntLE(15, 15, 3);
    const head = Buffer.from(lossless.subarray(0, 12));
    head.writeUInt32LE(4 + header.length + frame.length, 4);
    const denied = cleanPicture(Buffer.concat([head, header, frame])).bytes;
    expect(namesOf(denied)).toEqual(["VP8X", "VP8L"]);
    expect(part(denied, "VP8X")?.[0]).toBe(0);
    expect(cleanPicture(denied).bytes.equals(denied)).toBe(true);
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

  test("keeps a greyscale profile and a finely sampled curve", () => {
    const tagged = (space: string, tags: readonly (readonly [string, Buffer])[]) => {
      const header = Buffer.from(profile.subarray(0, 128));
      header.write(space, 16, "latin1");
      const table = Buffer.alloc(4 + 12 * tags.length);
      table.writeUInt32BE(tags.length, 0);
      let offset = 128 + table.length;
      for (const [index, [name, content]] of tags.entries()) {
        table.write(name, 4 + index * 12, "latin1");
        table.writeUInt32BE(offset, 8 + index * 12);
        table.writeUInt32BE(content.length, 12 + index * 12);
        offset += content.length;
      }
      return Buffer.concat([header, table, ...tags.map(([, content]) => content)]);
    };
    const point = Buffer.concat([Buffer.from("XYZ \0\0\0\0", "latin1"), Buffer.alloc(12, 1)]);
    const curve = (points: number) => {
      const content = Buffer.alloc(12 + 2 * points, 7);
      content.write("curv", 0, "latin1");
      content.writeUInt32BE(points, 8);
      return content;
    };
    const grey = neutralProfile(
      tagged("GRAY", [
        ["desc", Buffer.from("desc\0\0\0\0Dot Gain Geheim", "latin1")],
        ["wtpt", point],
        ["kTRC", curve(256)],
      ]),
    ) as Buffer;
    expect(grey.toString("latin1", 16, 24)).toBe("GRAYXYZ ");
    expect(grey.toString("latin1")).not.toContain("Geheim");
    const rgb = (points: number) =>
      tagged("RGB ", [
        ...["rXYZ", "gXYZ", "bXYZ", "wtpt"].map((name) => [name, point] as const),
        ...["rTRC", "gTRC", "bTRC"].map((name) => [name, curve(points)] as const),
      ]);
    // Three of the longest still fit into one JPEG segment.
    expect(neutralProfile(rgb(4096))?.length).toBeLessThan(65_000);
    expect(neutralProfile(rgb(4096))).not.toBeNull();
    expect(neutralProfile(rgb(4097))).toBeNull();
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
