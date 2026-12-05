// Safari's Favourites, Start Page and Home Screen tiles ignore the SVG favicon and show a letter
// unless the page names a PNG touch icon (notes/design-tokens.md, "Touch icon"). iOS fills
// transparent pixels with black and rounds the corners itself, so the file is an opaque 180 × 180
// square: 8-bit RGB without an alpha channel.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import indexHtml from "../index.html?raw";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** PNG colour type 2: truecolour, no alpha. */
const RGB = 2;

describe("the touch icon (public/apple-touch-icon.png)", () => {
  const png = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../public/apple-touch-icon.png"),
  );

  test("is a 180 × 180 PNG in 8-bit RGB without alpha", () => {
    expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
    expect(png.toString("ascii", 12, 16)).toBe("IHDR");
    expect({
      width: png.readUInt32BE(16),
      height: png.readUInt32BE(20),
      bitDepth: png[24],
      colourType: png[25],
    }).toEqual({ width: 180, height: 180, bitDepth: 8, colourType: RGB });
  });

  test("has no transparency chunk", () => {
    expect(png.includes("tRNS", 0, "ascii")).toBe(false);
  });

  test("is linked from the app shell beside the SVG favicon", () => {
    const shell = new DOMParser().parseFromString(indexHtml, "text/html");
    const links = [...shell.querySelectorAll('link[rel="apple-touch-icon"]')];
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/apple-touch-icon.png"]);
    expect(shell.querySelector('link[rel="icon"]')?.getAttribute("href")).toBe("/favicon.svg");
  });
});
