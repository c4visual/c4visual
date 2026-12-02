import { afterEach, expect, test, vi } from "vitest";
import {
  MAX_RASTER_PIXELS,
  MAX_RASTER_SIDE,
  printPageSize,
  rasterizeSvg,
} from "../src/features/export/browser-export";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.querySelectorAll("style[data-export-test]").forEach((node) => {
    node.remove();
  });
});
const source = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"/>',
  width: 100,
  height: 50,
};
test("2x raster limits reject before reading fonts or allocating a canvas", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await expect(rasterizeSvg({ ...source, width: MAX_RASTER_SIDE })).rejects.toThrow("raster limit");
  await expect(
    rasterizeSvg({ ...source, width: 5000, height: MAX_RASTER_PIXELS / 10000 + 1 }),
  ).rejects.toThrow("raster limit");
  await expect(rasterizeSvg({ ...source, width: Number.NaN })).rejects.toThrow("raster limit");
  expect(fetch).not.toHaveBeenCalled();
});

test("active or external SVG markup is refused rather than inserted into a print document", async () => {
  const style = document.createElement("style");
  style.dataset.exportTest = "true";
  style.textContent =
    '@font-face {font-family:"IBM Plex Sans";src:url("/assets/owned-font.woff2")}';
  document.head.append(style);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))),
  );
  const allocateImage = vi.fn(function imageAllocationProbe() {
    throw new Error("Image allocation reached before refusal");
  });
  vi.stubGlobal("Image", allocateImage);
  for (const content of [
    "<script>alert(1)</script>",
    '<image href="https://example.invalid/private"/>',
    '<g onload="alert(1)"/>',
    '<style>@import "https://example.invalid/x.css";</style>',
    '<g style="fill:url(https://example.invalid/x.svg)"/>',
    '<rect fill="url(https://example.invalid/x.svg#paint)"/>',
    '<rect fill="URL(https://example.invalid/x.svg#paint)"/>',
    '<g filter="url(https://example.invalid/x.svg#filter)"/>',
  ]) {
    await expect(
      rasterizeSvg({ ...source, svg: `<svg xmlns="http://www.w3.org/2000/svg">${content}</svg>` }),
    ).rejects.toThrow(/active|external|event/iu);
  }
  expect(allocateImage).not.toHaveBeenCalled();
});

test("physical print paper rounds up fractional CSS viewports without clipping and with under 2pt guard", () => {
  const paper = printPageSize({ ...source, width: 1358, height: 536.5 });
  expect(paper).toEqual({ width: 1020, height: 404 });
  for (const [dimension, pixels] of [
    [paper.width, 1358],
    [paper.height, 536.5],
  ] as const) {
    expect(dimension).toBeGreaterThanOrEqual(pixels * 0.75);
    expect(dimension - pixels * 0.75).toBeLessThan(2);
  }
  for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
    expect(() => printPageSize({ ...source, width: value })).toThrow("invalid");
});

test("raster output covers the integer canvas with the validated frame colour before SVG compositing", async () => {
  const style = document.createElement("style");
  style.dataset.exportTest = "true";
  style.textContent = '@font-face{font-family:"IBM Plex Sans";src:url("/assets/owned-font.woff2")}';
  document.head.append(style);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))),
  );
  vi.stubGlobal(
    "Image",
    class {
      onload?: () => void;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  const trace: string[] = [];
  const context = {
    fillStyle: "",
    fillRect: vi.fn((x: number, y: number, width: number, height: number) => {
      trace.push("background");
      expect([x, y, width, height]).toEqual([0, 0, 201, 101]);
      expect(context.fillStyle).toBe("#ffffff");
    }),
    drawImage: vi.fn(() => trace.push("svg")),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) =>
    done(new Blob(["png"], { type: "image/png" })),
  );
  await rasterizeSvg({
    width: 100.5,
    height: 50.5,
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="100.5" height="50.5"><rect width="100%" height="100%" fill="#ffffff"/></svg>',
  });
  expect(trace).toEqual(["background", "svg"]);
  expect(context.drawImage).toHaveBeenCalledOnce();
});

test("exports inline no editor-only Plex Mono face (SemiBold, italic)", async () => {
  vi.resetModules();
  const { exportFontCss } = await import("../src/features/export/browser-export");
  const style = document.createElement("style");
  style.dataset.exportTest = "true";
  style.textContent = [
    '@font-face{font-family:"IBM Plex Sans";font-weight:400;src:url("/assets/sans.woff2")}',
    '@font-face{font-family:"IBM Plex Mono";font-weight:600;src:url("/assets/mono-semibold.woff2")}',
    '@font-face{font-family:"IBM Plex Mono";font-style:italic;src:url("/assets/mono-italic.woff2")}',
  ].join("\n");
  document.head.append(style);
  const fetch = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
  vi.stubGlobal("fetch", fetch);
  const css = await exportFontCss();
  expect(css).toContain("IBM Plex Sans");
  expect(css).not.toContain("IBM Plex Mono");
  expect(fetch).toHaveBeenCalledTimes(1);
});
