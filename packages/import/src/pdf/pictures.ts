import { crc32, deflateSync } from "node:zlib";
import { getResolvedPDFJS } from "unpdf";
import type { Bar } from "./covers";
import type { Box, DrawnPicture, Matrix, Pixels } from "./drawing";
import { common, type Shape, stretches } from "./shape";

// Pictures of a page as PNG. What a page shows as one picture is often several in the file: a scanner cuts a page into strips, or
// lays the letters as a mask over a rough background. So a part of the page is put together from everything drawn there.

/** The size of a part of the page in points of a picture; their red, green and blue stand beside it. */
interface Canvas {
  readonly width: number;
  readonly height: number;
}

/** What a picture's own pixels are asked: a colour, and how much of it covers what lies below, 0 to 255. */
type Look = (x: number, y: number, into: Uint8Array) => void;

/** Dots per inch are 72 for one per point. */
const POINTS_PER_INCH = 72;

/**
 * The part `box` of a page as PNG, from the pictures drawn there in their order and what covers them. `dpi`: its most dots per inch; it never gets more pixels than
 * the pictures have, nor more than `most` along its longer side, and it is made smaller until it has no more than `bytes`. `reduced`: it has
 * clearly fewer than the original.
 */
export async function pictureOf(
  pictures: readonly DrawnPicture[],
  /** Drawn over them: whoever covers a part of a picture does not want it to be seen. */
  bars: readonly Bar[],
  box: Box,
  load: (id: string) => Promise<Pixels | undefined>,
  limits: { readonly dpi: number; readonly most: number; readonly bytes: number },
): Promise<{ readonly png: Uint8Array; readonly reduced: boolean } | undefined> {
  const [width, height] = [box[2] - box[0], box[3] - box[1]];
  if (!(width > 0 && height > 0)) return undefined;
  const parts: { readonly picture: DrawnPicture; readonly pixels: Pixels; readonly look: Look }[] =
    [];
  let finest = 0;
  for (const picture of pictures) {
    const pixels = typeof picture.source === "string" ? await load(picture.source) : picture.source;
    const look = pixels === undefined ? undefined : await lookOf(pixels, picture.ink);
    if (pixels === undefined || look === undefined) continue;
    parts.push({ picture, pixels, look });
    const [a, b, c, d] = picture.matrix;
    finest = Math.max(
      finest,
      pixels.width / Math.max(Math.hypot(a, b), 0.01),
      pixels.height / Math.max(Math.hypot(c, d), 0.01),
    );
  }
  if (parts.length === 0) return undefined;
  let scale = Math.min(finest, limits.dpi / POINTS_PER_INCH, limits.most / Math.max(width, height));
  for (;;) {
    const canvas: Canvas = {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    };
    // From the last one down: what lies below something that covers is never looked at.
    const sheet = new Sheet(canvas);
    let next = bars.length - 1;
    for (const { picture, pixels, look } of [...parts].reverse()) {
      for (; (bars[next]?.at ?? -1) > picture.at; next--)
        cover(canvas, sheet, box, scale, bars[next] as Bar);
      draw(canvas, sheet, box, scale, picture, pixels, look);
    }
    for (; next >= 0; next--) cover(canvas, sheet, box, scale, bars[next] as Bar);
    const data = sheet.onWhite();
    const file = png(canvas, data);
    if (file.length <= limits.bytes) return { png: file, reduced: scale < 0.9 * finest };
    // The size grows with the square of the scale; a little less, so that the next one fits.
    scale *= Math.min(0.9, 0.95 * Math.sqrt(limits.bytes / file.length));
  }
}

/** Points that are laid on from the top down, each with what is above it. */
class Sheet {
  readonly #canvas: Canvas;
  /** Red, green and blue of what is there, each as strong as it covers. */
  readonly #data: Uint8Array;
  /** How much of the red, green and blue below still comes through, 0 to 255. */
  readonly #through: Uint8Array;
  /** The points of each line that still let something through. */
  readonly #left: Uint32Array;

  constructor(canvas: Canvas) {
    this.#canvas = canvas;
    this.#data = new Uint8Array(canvas.width * canvas.height * 3);
    this.#through = new Uint8Array(canvas.width * canvas.height * 3).fill(255);
    this.#left = new Uint32Array(canvas.height).fill(canvas.width);
  }

  isFull(row: number): boolean {
    return this.#left[row] === 0;
  }

  isCovered(row: number, column: number): boolean {
    const at = 3 * (row * this.#canvas.width + column);
    return this.#through[at] === 0 && this.#through[at + 1] === 0 && this.#through[at + 2] === 0;
  }

  /** `share`: how much of what lies below it hides, 0 to 1. `isMarker`: it darkens that instead of lying over it. */
  lay(
    row: number,
    column: number,
    colour: readonly [number, number, number],
    share: number,
    isMarker = false,
  ): void {
    if (this.isCovered(row, column)) return;
    const at = 3 * (row * this.#canvas.width + column);
    for (let one = 0; one < 3; one++) {
      const part = colour[one] as number;
      const through = this.#through[at + one] as number;
      const left = isMarker ? 1 - share * (1 - part / 255) : 1 - share;
      if (!isMarker)
        this.#data[at + one] = (this.#data[at + one] as number) + (part * share * through) / 255;
      // Each one takes something, however weak: many of them hide.
      this.#through[at + one] =
        left >= 1 ? through : Math.max(0, Math.min(through - 1, Math.round(through * left)));
    }
    if (this.isCovered(row, column)) this.#left[row] = (this.#left[row] as number) - 1;
  }

  /** The points with the paper below them. */
  onWhite(): Uint8Array {
    for (const [at, through] of this.#through.entries())
      if (through > 0) this.#data[at] = Math.min(255, (this.#data[at] as number) + through);
    return this.#data;
  }
}

/** Where a point of the page lies in the square a picture fills. */
function inverse([a, b, c, d, e, f]: Matrix): Matrix | undefined {
  const by = a * d - b * c;
  if (Math.abs(by) < 1e-9) return undefined;
  return [d / by, -b / by, -c / by, a / by, (c * f - d * e) / by, (b * e - a * f) / by];
}

/** The stretches of a level line that are left of a box by what cuts it; `undefined`: nothing does. */
function insideOf(
  clips: readonly (Shape | undefined)[],
  [x0, , x1]: Box,
  y: number,
): readonly number[] | undefined {
  let inside: readonly number[] | undefined;
  for (const clip of clips)
    if (clip !== undefined) inside = common(inside ?? [x0, x1], stretches(clip, y));
  return inside;
}

function isWithin(stretches: readonly number[], x: number): boolean {
  for (let at = 0; at + 1 < stretches.length; at += 2)
    if (x >= (stretches[at] as number) && x <= (stretches[at + 1] as number)) return true;
  return false;
}

/** Lays something over the canvas. A point it covers in part is covered. */
function cover({ width, height }: Canvas, sheet: Sheet, box: Box, scale: number, bar: Bar) {
  const { box: own, shape, clips, colour, alpha, isMarker } = bar;
  const top = Math.max(0, Math.floor((box[3] - own[3]) * scale));
  const bottom = Math.min(height, Math.ceil((box[3] - own[1]) * scale));
  const parts = [colour >> 16, (colour >> 8) & 255, colour & 255] as const;
  for (let row = top; row < bottom; row++) {
    if (sheet.isFull(row)) continue;
    // Its first and last line may lie beside the middle of a row.
    const y = Math.min(own[3] - 1e-3, Math.max(own[1] + 1e-3, box[3] - (row + 0.5) / scale));
    const inside = insideOf([shape?.isBox ? undefined : shape, ...clips], own, y) ?? [
      own[0],
      own[2],
    ];
    for (let at = 0; at + 1 < inside.length; at += 2) {
      const first = Math.max(0, Math.floor(((inside[at] as number) - box[0]) * scale));
      const last = Math.min(width, Math.ceil(((inside[at + 1] as number) - box[0]) * scale));
      for (let column = first; column < last; column++)
        if (!sheet.isCovered(row, column)) sheet.lay(row, column, parts, alpha, isMarker);
    }
  }
}

/** Draws one picture: each point of the canvas is the mean of the pixels that fall into it. */
function draw(
  { width, height }: Canvas,
  sheet: Sheet,
  box: Box,
  scale: number,
  picture: DrawnPicture,
  pixels: Pixels,
  look: Look,
): void {
  const back = inverse(picture.matrix);
  if (back === undefined) return;
  const [a, b, c, d, e, f] = back;
  // How many pixels of the picture lie in one point of the canvas, along its two sides.
  const samples = Math.min(
    8,
    Math.max(
      1,
      Math.round(
        Math.max(
          Math.hypot(a * pixels.width, b * pixels.height),
          Math.hypot(c * pixels.width, d * pixels.height),
        ) / scale,
      ),
    ),
  );
  const first = Math.max(0, Math.floor((picture.box[0] - box[0]) * scale));
  const last = Math.min(width, Math.ceil((picture.box[2] - box[0]) * scale));
  const top = Math.max(0, Math.floor((box[3] - picture.box[3]) * scale));
  const bottom = Math.min(height, Math.ceil((box[3] - picture.box[1]) * scale));
  const one = new Uint8Array(4);
  for (let row = top; row < bottom; row++) {
    if (sheet.isFull(row)) continue;
    const inside = insideOf(picture.clips, picture.box, box[3] - (row + 0.5) / scale);
    for (let column = first; column < last; column++) {
      if (sheet.isCovered(row, column)) continue;
      if (inside !== undefined && !isWithin(inside, box[0] + (column + 0.5) / scale)) continue;
      let [red, green, blue, covers] = [0, 0, 0, 0];
      for (let i = 0; i < samples; i++) {
        const y = box[3] - (row + (i + 0.5) / samples) / scale;
        for (let j = 0; j < samples; j++) {
          const x = box[0] + (column + (j + 0.5) / samples) / scale;
          const across = Math.floor((a * x + c * y + e) * pixels.width);
          const down = Math.floor((1 - (b * x + d * y + f)) * pixels.height);
          if (across < 0 || down < 0 || across >= pixels.width || down >= pixels.height) continue;
          look(across, down, one);
          const [r = 0, g = 0, bl = 0, alpha = 0] = one;
          red += r * alpha;
          green += g * alpha;
          blue += bl * alpha;
          covers += alpha;
        }
      }
      if (covers === 0) continue;
      sheet.lay(
        ...([row, column, [red / covers, green / covers, blue / covers]] as const),
        covers / (samples * samples * 255),
      );
    }
  }
}

/** How to look at a picture's pixels; `undefined` when there are fewer than it says, or of a kind nobody knows. */
async function lookOf(
  { data, width, height, kind }: Pixels,
  ink: number | null,
): Promise<Look | undefined> {
  if (!data || typeof data === "string") return undefined;
  const { ImageKind } = await getResolvedPDFJS();
  const line = Math.ceil(width / 8);
  const bit = (x: number, y: number) =>
    ((data[y * line + (x >> 3)] as number) >> (7 - (x & 7))) & 1;
  if (ink !== null) {
    if (data.length < line * height) return undefined;
    // A mask paints where its bit is 0.
    return (x, y, into) => {
      into[0] = ink >> 16;
      into[1] = (ink >> 8) & 255;
      into[2] = ink & 255;
      into[3] = bit(x, y) === 0 ? 255 : 0;
    };
  }
  if (kind === ImageKind.GRAYSCALE_1BPP && data.length >= line * height)
    return (x, y, into) => {
      into.fill(bit(x, y) === 0 ? 0 : 255, 0, 3);
      into[3] = 255;
    };
  const bytes = kind === ImageKind.RGB_24BPP ? 3 : kind === ImageKind.RGBA_32BPP ? 4 : 0;
  if (bytes === 0 || data.length < width * height * bytes) return undefined;
  return (x, y, into) => {
    const at = (y * width + x) * bytes;
    into[0] = data[at] as number;
    into[1] = data[at + 1] as number;
    into[2] = data[at + 2] as number;
    into[3] = bytes === 4 ? (data[at + 3] as number) : 255;
  };
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length, 0);
  bytes.write(type, 4, "latin1");
  bytes.set(data, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, 8 + data.length)), 8 + data.length);
  return bytes;
}

/** A PNG in grey when nothing in it has a colour, with each line as the difference to the one above: about half as large. */
function png({ width, height }: Canvas, data: Uint8Array): Uint8Array {
  let isGrey = true;
  for (let at = 0; at < data.length && isGrey; at += 3)
    isGrey =
      Math.abs((data[at] as number) - (data[at + 1] as number)) < 3 &&
      Math.abs((data[at] as number) - (data[at + 2] as number)) < 3;
  const bytes = isGrey ? 1 : 3;
  const line = width * bytes;
  const lines = Buffer.alloc((line + 1) * height);
  for (let row = 0; row < height; row++) {
    const start = row * (line + 1);
    lines[start] = 2;
    for (let at = 0; at < line; at++) {
      const from = isGrey ? (row * width + at) * 3 : row * line + at;
      const above = row === 0 ? 0 : (data[from - width * 3] as number);
      lines[start + 1 + at] = (data[from] as number) - above;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, isGrey ? 0 : 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(lines, { level: 7 })),
    chunk("IEND", new Uint8Array()),
  ]);
}
