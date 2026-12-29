// Text nobody sees although nothing lies over it (#752): in the colour of a picture or a gradient, drawn through a mask, blurred in a scan, below a blot.
import { expect, test } from "vitest";
import { line, type PdfParts, stream } from "./pdf-fixtures";
import { only } from "./pdf-reading";

type Dot = readonly [number, number, number];

/** A picture whose dots `dot` tells, by their place from the left and from the top, 0 to 1. */
const picture = (size: number, dot: (x: number, y: number) => Dot, more = ""): Buffer => {
  const bytes = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) bytes.set(dot(x / size, y / size), (y * size + x) * 3);
  return stream(
    `/Type /XObject /Subtype /Image /Width ${size} /Height ${size} /ColorSpace /DeviceRGB /BitsPerComponent 8 ${more}`,
    bytes,
  );
};
const grey = (value: number): Dot => [value, value, value];
/** Different everywhere, and the same in each run. */
const noise = (x: number, y: number) => Math.abs(Math.sin(x * 7919 + y * 104_729) * 43_758) % 1;

/** `below` on the page, and on it the letters in a colour, 0 to 1 for each part. */
const on = async (below: string, colour: string, parts: PdfParts, text = "Geheimer Satz") => {
  const { text: found, lost } = await only(`${below} ${colour} rg ${line(text)}`, parts);
  return [found.replace(/!\[\]\(picture:P\d\)\s*/, ""), lost];
};
const WHITE = "1 1 1";
const BLACK = "0 0 0";
const HIDDEN = ["", { "unseen-text": 1 }];
const SEEN = ["Geheimer Satz", {}];

test("text in the colour of the picture below it is left out, a caption on a photo stays", async () => {
  // Half of the page, so that it is no scan.
  const DRAW = "q 180 0 0 60 10 80 cm /Im Do Q";
  const over = (dot: (x: number, y: number) => Dot, colour: string, below = DRAW) =>
    on(below, colour, { objects: [picture(60, dot)], resources: "/XObject << /Im 5 0 R >>" });
  expect(await over(() => grey(255), WHITE)).toEqual(HIDDEN);
  expect(await over((x, y) => grey(240 + 15 * noise(x, y)), WHITE)).toEqual(HIDDEN);
  expect(await over((x, y) => grey(60 * noise(x, y)), WHITE)).toEqual(SEEN);
  expect(await over((x, y) => grey(170 + 80 * noise(x, y)), BLACK)).toEqual(SEEN);
  const many = (x: number, y: number): Dot => [255 * noise(x, y), 255 * noise(y, x), 128];
  expect(await over(many, WHITE)).toEqual(SEEN);
  // It goes over a bright cloud: a word that stands out anywhere stays as a whole.
  expect(await over((x) => grey(x > 0.12 && x < 0.2 ? 255 : 40), WHITE)).toEqual(SEEN);
  // A veil over a white picture: white on nearly white, and on dark.
  const veil = (colour: string) => `${DRAW} /Half gs ${colour} rg 10 80 180 60 re f /Full gs`;
  const states = {
    objects: [picture(60, () => grey(255))],
    resources: "/XObject << /Im 5 0 R >> /ExtGState << /Half << /ca 0.6 >> /Full << /ca 1 >> >>",
  };
  expect(await on(veil(WHITE), WHITE, states)).toEqual(HIDDEN);
  expect(await on(veil(BLACK), WHITE, states)).toEqual(SEEN);
});

test("text in the colour of a gradient at its place is left out, and one on a ground nobody can work out is marked", async () => {
  const ramp = "/Function << /FunctionType 2 /Domain [0 1] /C0 [1 1 1] /C1 [0 0 0.4] /N 1 >>";
  const straight = (from: number, to: number) =>
    `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [${from} 0 ${to} 0] /Extend [true true] ${ramp} >>`;
  const round = `<< /ShadingType 3 /ColorSpace /DeviceRGB /Coords [60 100 70 60 100 90] /Extend [true true] ${ramp} >>`;
  const filled = (shading: string, colour: string) =>
    on("/Pattern cs /P scn 0 60 200 80 re f", colour, {
      resources: `/Pattern << /P << /PatternType 2 /Shading ${shading} >> >>`,
    });
  const painted = (shading: string, colour: string) =>
    on("q 0 60 200 80 re W n /S sh Q", colour, { resources: `/Shading << /S ${shading} >>` });
  for (const draw of [filled, painted]) {
    // White until 120, where the text ends before.
    expect(await draw(straight(120, 200), WHITE)).toEqual(HIDDEN);
    expect(await draw(straight(120, 200), BLACK)).toEqual(SEEN);
    expect(await draw(straight(-80, 0), WHITE)).toEqual(SEEN);
    expect(await draw(round, WHITE)).toEqual(HIDDEN);
    expect(await draw(round, BLACK)).toEqual(SEEN);
  }
  // Letters filled with the gradient they stand on.
  const both = {
    resources: `/Pattern << /P << /PatternType 2 /Shading ${straight(0, 200)} >> >>`,
  };
  const same = await only(`/Pattern cs /P scn 0 60 200 80 re f ${line("Geheimer Satz")}`, both);
  expect([same.text, same.lost]).toEqual(HIDDEN);
  // Tiles: their colours lie where nobody has looked.
  const tiles = stream(
    "/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 9 9] /XStep 9 /YStep 9 /Resources << >>",
    "1 1 1 rg 0 0 9 9 re f",
  );
  expect(
    await on("/Pattern cs /P scn 0 60 200 80 re f", WHITE, {
      objects: [tiles],
      resources: "/Pattern << /P 5 0 R >>",
    }),
  ).toEqual(["Geheimer Satz", { "doubtful-text": 1 }]);
});

test("a mask that lets nothing through hides the text, one that is open there does not, any other one gets a mark", async () => {
  const masked = async (draw: string, kind = "Luminosity") => {
    const form = stream(
      "/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Group << /S /Transparency /CS /DeviceGray >>",
      draw,
    );
    return on("/M gs", BLACK, {
      objects: [form],
      resources: `/ExtGState << /M << /SMask << /Type /Mask /S /${kind} /G 5 0 R >> >> >>`,
    });
  };
  expect(await masked("")).toEqual(HIDDEN);
  expect(await masked("0 g 0 0 200 200 re f")).toEqual(HIDDEN);
  // Open somewhere else.
  expect(await masked("1 g 0 0 200 50 re f")).toEqual(HIDDEN);
  expect(await masked("1 g 0 0 200 200 re f")).toEqual(SEEN);
  // Only how strong it is counts there, and black is as strong as white.
  expect(await masked("0 g 0 0 200 200 re f", "Alpha")).toEqual(SEEN);
  expect(await masked("", "Alpha")).toEqual(HIDDEN);
  for (const draw of ["0.5 g 0 0 200 200 re f", "1 g 0 0 200 200 re f 0 g 0 90 200 30 re f"])
    expect(await masked(draw)).toEqual(["Geheimer Satz", { "doubtful-text": 1 }]);
});

test("what comes after a mask is not drawn through it", async () => {
  const group = "/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Group << /S /Transparency >>";
  const { text, lost } = await only(`q /M gs /F Do Q /Off gs ${line("Danach", 20, 40)}`, {
    objects: [stream(group, ""), stream(group, "0 0 10 10 re f")],
    resources:
      "/XObject << /F 6 0 R >> /ExtGState << /M << /SMask << /Type /Mask /S /Luminosity /G 5 0 R >> >> /Off << /SMask /None >> >>",
  });
  expect([text, lost]).toEqual(["Danach", {}]);
});

test("a blot of a thick pen and signs like # hide what lies below them, an outline makes a letter visible", async () => {
  const name = line("Mustermann", 20, 100);
  expect(await only(`${name} 1 Tr 9 w ${line("..........", 20, 100, 30)}`)).toMatchObject({
    text: "",
  });
  expect((await only(`${name} ${line("############", 20, 100)}`)).text).not.toContain("Muster");
  expect(await only(`1 1 1 rg 0 0 0 RG 0.5 w 2 Tr ${name}`)).toMatchObject({
    text: "Mustermann",
    lost: {},
  });
  expect(await only(`1 1 1 rg 1 1 1 RG 0.5 w 2 Tr ${name}`)).toMatchObject({
    text: "",
    lost: { "unseen-text": 1 },
  });
});

test("a name that somebody has blurred, pixelated or painted over in colour does not come out of the old text of a scan", async () => {
  const [left, right] = [60 / 200, 122 / 200];
  // Strokes as those of letters, a point wide and two and a half apart, at the height of the lines.
  const strokes = (x: number) => (x * 200) % 2.5 < 1;
  const isLine = (y: number) => (y > 0.1 && y < 0.15) || (y > 0.3 && y < 0.35);
  const scan = async (name: (x: number, y: number) => Dot | undefined) => {
    const dot = (x: number, y: number): Dot => {
      const own = x > left && x < right && y > 0.28 && y < 0.37 ? name(x, y) : undefined;
      return own ?? grey(isLine(y) && x > 0.05 && x < 0.9 && strokes(x) ? 40 : 235);
    };
    const draw = `q 200 0 0 200 0 0 cm /Im Do Q 3 Tr ${line("Protokoll der Sitzung vom Montag", 12, 170, 8)}${line("Zeuge", 30, 130, 10)}${line("Mustermann", 62, 130, 10)}`;
    const { text } = await only(draw, {
      objects: [picture(400, dot)],
      resources: "/XObject << /Im 5 0 R >>",
    });
    expect(text).toContain("Protokoll der Sitzung vom Montag");
    expect(text).toContain("Zeuge");
    return text.includes("Mustermann");
  };
  expect(await scan(() => undefined)).toBe(true);
  // Blurred: from dark to bright and back within one and a half letters.
  expect(await scan((x) => grey(140 + 60 * Math.sin(x * 200)))).toBe(false);
  // Pixelated: squares of four points.
  const square = (x: number, y: number) => noise(Math.floor(x * 50), Math.floor(y * 50));
  expect(await scan((x, y) => grey(80 + 120 * square(x, y)))).toBe(false);
  // Yellow and dark blue, as JPEG leaves them: equally bright, and not of one colour.
  const blurry = (x: number, y: number) => 50 * noise(x, y);
  expect(await scan((x, y) => [230, 200, blurry(x, y)])).toBe(false);
  expect(await scan((x, y) => [20, 30, 90 + blurry(x, y)])).toBe(false);
});
