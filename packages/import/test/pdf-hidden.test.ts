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
  // It goes from a dark photo onto white paper: another word would be left of it.
  const half = "q 52 0 0 60 0 80 cm /Im Do Q";
  expect(await over((x, y) => grey(60 * noise(x, y)), WHITE, half)).toEqual([
    "Geheimer",
    { "unseen-text": 1, "doubtful-text": 1 },
  ]);
  // One letter that can be seen does not vouch for the others.
  expect(await over((x) => grey(x < 0.09 ? 40 : 255), WHITE)).toEqual([
    "Geheimer",
    { "unseen-text": 1, "doubtful-text": 1 },
  ]);
  // Its shadow makes a white heading visible.
  const shadow = `0 0 0 rg ${line("Geheimer Satz", 21.5, 98.5)}`;
  expect((await over(() => grey(255), WHITE, `${DRAW} ${shadow}`))[0]).toBe("Geheimer Satz");
  // On a thick line, or a block of thin ones, nobody can say it.
  const hatch = Array.from({ length: 160 }, (_, at) => `${15 + at} 95 m ${15 + at} 115 l S`);
  for (const lines of ["20 w 15 104 m 180 104 l S", `1.2 w ${hatch.join(" ")}`])
    expect(await over(() => grey(255), WHITE, `${DRAW} 0 0 0.5 RG ${lines}`)).toEqual([
      "Geheimer Satz",
      { "doubtful-text": 1 },
    ]);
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
  const tiles = stream(
    "/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 9 9] /XStep 9 /YStep 9 /Resources << >>",
    "1 g 0 0 9 9 re f",
  );
  const masked = async (draw: string, kind = "Luminosity", box = "/BBox [0 0 200 200]") => {
    const form = stream(
      `/Type /XObject /Subtype /Form ${box} /Group << /S /Transparency /CS /DeviceGray >> /Resources << /Pattern << /P 6 0 R >> >>`,
      draw,
    );
    return on("/M gs", BLACK, {
      objects: [form, tiles],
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
  // Half of it is left, and that can be read.
  expect(await masked("0.5 g 0 0 200 200 re f")).toEqual(SEEN);
  // Closed again, open in two halves, with a thick line, by a layer below.
  expect(await masked("1 g 0 0 200 200 re f 0 g 0 90 200 30 re f")).toEqual(HIDDEN);
  expect(await masked("1 g 0 0 60 200 re f 60 0 140 200 re f")).toEqual(SEEN);
  // Smaller than the text, and upside down: what is light there closes.
  expect(await masked("1 g 0 0 200 200 re f", "Luminosity", "/BBox [0 0 9 9]")).toEqual(HIDDEN);
  const inverse = "/TR << /FunctionType 2 /Domain [0 1] /C0 [1] /C1 [0] /N 1 >>";
  expect(await masked("1 g 0 0 200 200 re f", `Luminosity ${inverse}`)).toEqual(HIDDEN);
  expect(await masked("", `Luminosity ${inverse}`)).toEqual(SEEN);
  // Tiles nobody has looked at, and a line whose ends nobody has worked out.
  for (const draw of ["/Pattern cs /P scn 0 0 200 200 re f", "1 G 60 w 0 100 m 200 100 l S"])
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
  expect(await only(`${name} 1 Tr 13 w ${line("..........", 20, 100, 30)}`)).toMatchObject({
    text: "",
  });
  expect((await only(`${name} ${line("############", 20, 100)}`)).text).not.toContain("Muster");
  expect(await only(`1 1 1 rg 0 0 0 RG 0.5 w 2 Tr ${name}`)).toMatchObject({
    text: "Mustermann",
    lost: {},
  });
  const strong = { resources: "/ExtGState << /None << /CA 0 >> >>" };
  for (const draw of ["1 1 1 RG", "0 0 0 RG /None gs"])
    expect(await only(`1 1 1 rg ${draw} 0.5 w 2 Tr ${name}`, strong)).toMatchObject({
      text: "",
      lost: { "unseen-text": 1 },
    });
  // A thick heading is still read, and so are letters that are drawn onto their own halo one by one.
  expect((await only(`1 Tr 10 w ${line("Halle", 20, 100, 36)}`)).text).toContain("Halle");
  const halo = [..."Hagen"].map((letter, at) => {
    const [x, size] = [20 + 14 * at, 20];
    return `1 Tr 1 1 1 RG 6 w ${line(letter, x, 100, size)} 0 Tr 0 0 0 rg ${line(letter, x, 100, size)}`;
  });
  expect((await only(halo.join(" "))).text.replaceAll(" ", "")).toBe("Hagen");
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
  // Yellow and dark blue, as JPEG leaves them: equally bright, and in blocks not of one colour.
  const blurry = (x: number, y: number) => 50 * noise(Math.floor(x * 40), Math.floor(y * 40));
  expect(await scan((x, y) => [230, 200, blurry(x, y)])).toBe(false);
  expect(await scan((x, y) => [20, 30, 90 + blurry(x, y)])).toBe(false);
});

test("print as bright as its paper stays among more of it, with the mark; among black print, or as a bar, it is a name somebody has hidden", async () => {
  const [ink, paper] = [
    [184, 128, 72],
    [143, 143, 143],
  ] as const;
  const scan = async (kind: "print" | "name" | "bar") => {
    const dot = (x: number, y: number): Dot => {
      const [left, up] = [x * 200, 200 - y * 200];
      const isLetter = up > 40 && up < 46 && left > 20 && left < 140 && left % 3 < 1;
      if (isLetter) return kind === "print" ? ink : [20, 20, 20];
      if (kind === "bar" && !(left > 60 && left < 122 && up > 126 && up < 140))
        return [240, 240, 240];
      // Letters whose strokes a coarse scan or somebody has blurred into each other, or places where JPEG has mixed the colours of a bar.
      const isInk = left > 62 && left < 118 && up > 130 && up < 137 && left % 10 < 4;
      return isInk ? ink : paper;
    };
    const { text, lost } = await only(
      `q 200 0 0 200 0 0 cm /Im Do Q 3 Tr ${line("Mustermann", 62, 130, 10)}${line("Eine zweite Zeile mit Text", 20, 40, 8)}`,
      { objects: [picture(400, dot)], resources: "/XObject << /Im 5 0 R >>" },
    );
    return [text.includes("Mustermann"), lost];
  };
  expect(await scan("print")).toMatchObject([true, { "doubtful-text": 2 }]);
  expect(await scan("name")).toMatchObject([false, { "unseen-text": 1 }]);
  expect(await scan("bar")).toMatchObject([false, { "unseen-text": 1 }]);
});

test("a pixelated name of two letters stays, with the mark", async () => {
  const scan = async (isPixelated: boolean) => {
    const dot = (x: number, y: number): Dot => {
      const [left, up] = [x * 200, 200 - y * 200];
      if (isPixelated && left > 60 && left < 78 && up > 126 && up < 140)
        return grey(80 + 120 * noise(Math.floor(left / 5), Math.floor(up / 5)));
      const isLetter = left % 3 < 1 && left > 20 && left < 170;
      return grey(isLetter && ((up > 130 && up < 137) || (up > 100 && up < 106)) ? 30 : 240);
    };
    const { text, lost } = await only(
      `q 200 0 0 200 0 0 cm /Im Do Q 3 Tr ${line("Wu", 62, 130, 10)}${line("Protokoll der Sitzung vom Montag", 20, 100, 8)}`,
      { objects: [picture(400, dot)], resources: "/XObject << /Im 5 0 R >>" },
    );
    expect(text).toContain("Wu");
    return lost["doubtful-text"];
  };
  expect(await scan(false)).toBeUndefined();
  expect(await scan(true)).toBe(1);
});

test("a dark page with a faint sheen drawn through a mask keeps its white text", async () => {
  const form = stream(
    "/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Group << /S /Transparency /CS /DeviceGray >>",
    "0.1 g 0 0 200 200 re f",
  );
  const sheen = "0 0 0.3 rg 0 0 200 200 re f q /M gs 1 1 1 rg 0 0 200 200 re f Q";
  const parts = {
    objects: [form],
    resources: "/ExtGState << /M << /SMask << /Type /Mask /S /Luminosity /G 5 0 R >> >> >>",
  };
  expect(await on(sheen, WHITE, parts)).toEqual(SEEN);
  expect(await on(sheen, "0.05 0.05 0.35", parts)).toEqual(HIDDEN);
});

test("short codes and red print on green are read in a clear scan", async () => {
  // Strokes a point wide, few of them and far apart, as in "L-1".
  const scan = async (ink: Dot, paper: Dot) => {
    const dot = (x: number, y: number): Dot => {
      const [left, up] = [x * 200, 200 - y * 200];
      const isStroke = [23.5, 30].some((at) => left > at && left < at + 1);
      // The line above, so that there is something to read.
      const isLine = up > 168 && up < 178 && left > 18 && left < 110 && left % 2.5 < 1;
      return isLine || (isStroke && up > 100 && up < 107) ? ink : paper;
    };
    const draw = `q 200 0 0 200 0 0 cm /Im Do Q 3 Tr ${line("Protokoll der Sitzung", 20, 170, 8)}${line("L-1", 20, 100, 10)}`;
    const { text } = await only(draw, {
      objects: [picture(400, dot)],
      resources: "/XObject << /Im 5 0 R >>",
    });
    return text;
  };
  expect(await scan(grey(30), grey(240))).toContain("L-1");
  expect(await scan([200, 60, 60], [60, 130, 60])).toContain("L-1");
});

test("a page made to cost time and memory costs little of both", async () => {
  // Strips that part the page into a quarter of a million places, and see-through pictures over them.
  const strips = Array.from(
    { length: 200 },
    (_, at) => `0 ${at} 200 0.5 re f ${at} 0 0.5 200 re f`,
  );
  const draw = `/H gs ${"q 180 0 0 180 10 10 cm /Im Do Q ".repeat(12)}${strips.join(" ")}${"/S sh ".repeat(300)}`;
  const start = performance.now();
  const { lost } = await only(`${draw} 1 1 1 rg ${line("Geheimer Satz")}`, {
    objects: [picture(20, (x, y) => grey(255 * noise(x, y)))],
    resources:
      "/XObject << /Im 5 0 R >> /ExtGState << /H << /ca 0.3 >> >> /Shading << /S << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 200 0] /Extend [true true] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 1 1] /C1 [0 0 0.4] /N 1 >> >> >>",
  });
  // It may be hidden or not: nobody can say, and that is what the page says.
  expect(lost["doubtful-text"]).toBe(1);
  // Measuring the coverage slows the reader down several times over, so the time counts only without it.
  if (process.env.C4V_MEASURE_COVERAGE !== "1") {
    expect(performance.now() - start).toBeLessThan(4000);
  }
});

test("white letters that are multiplied onto a dark ground are not there, black ones on paper are", async () => {
  const parts = { resources: "/ExtGState << /M << /BM /Multiply >> >>" };
  expect(await on("0 0 0.4 rg 0 60 200 80 re f /M gs", WHITE, parts)).toEqual(HIDDEN);
  expect(await on("/M gs", BLACK, parts)).toEqual(SEEN);
  // A card that is multiplied onto the page as a whole keeps the white text on it.
  const card = stream(
    "/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Group << /S /Transparency /I true >> /Resources << /Font << /F1 3 0 R >> >>",
    `0 0 0.4 rg 0 60 200 80 re f 1 1 1 rg ${line("Geheimer Satz")}`,
  );
  const page = await only("/M gs /F Do", {
    objects: [card],
    resources: "/XObject << /F 5 0 R >> /ExtGState << /M << /BM /Multiply >> >>",
  });
  expect([page.text, page.lost]).toEqual(SEEN);
});

test("white text in a group that is multiplied onto a dark page is marked, on a bright one and on a card of its own it is not", async () => {
  const group = async (below: string, inside: string, how = "Multiply") => {
    const form = stream(
      "/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Group << /S /Transparency >> /Resources << /Font << /F1 3 0 R >> >>",
      `${inside} ${line("Geheimer Satz")}`,
    );
    const { text, lost } = await only(`${below} /M gs /F Do`, {
      objects: [form],
      resources: `/XObject << /F 5 0 R >> /ExtGState << /M << /BM /${how} >> >>`,
    });
    return [text, lost];
  };
  const MARKED = ["Geheimer Satz", { "doubtful-text": 1 }];
  const dark = "0.1 0.1 0.2 rg 0 0 200 200 re f";
  expect(await group(dark, "1 1 1 rg")).toEqual(MARKED);
  expect(await group(dark, "1 1 1 rg", "Darken")).toEqual(MARKED);
  // Drawn as usual, a caption on a dark page.
  expect(await group(dark, "1 1 1 rg", "Normal")).toEqual(SEEN);
  // Bright text on a dark card of the group, on paper and on a grey page.
  const card = "0 0 0.4 rg 0 60 200 80 re f 1 1 1 rg";
  expect(await group("", card)).toEqual(SEEN);
  expect(await group("0.7 0.7 0.7 rg 0 0 200 200 re f", card)).toEqual(SEEN);
  expect(await group("0.9 0.9 0.6 rg 0 0 200 200 re f", "0 0 0 rg")).toEqual(SEEN);
  // Colours in the middle that are far from what lies below them.
  expect(await group("1 0.85 0.4 rg 0 0 200 200 re f", "0.27 0.27 0.27 rg")).toEqual(SEEN);
  expect(await group("0.63 0.82 1 rg 0 0 200 200 re f", "0.75 0 0 rg")).toEqual(SEEN);
});

test("a value beside the end of a thick line in its colour keeps every digit", async () => {
  // A bar of a chart, and dashes with a word between them.
  const bar = `0 0 0.4 RG 0 0 0.4 rg 20 w 20 104 m 100 104 l S ${line("4711", 102, 100)}`;
  expect(await only(bar)).toMatchObject({ text: "4711", lost: {} });
  const dashes = `[20 40] 0 d 14 w 20 104 m 190 104 l S [] 0 d ${line("eins", 45, 100, 10)}`;
  expect((await only(dashes)).text).toBe("eins");
});

test("white on a white card stays hidden when both are drawn through a weak mask", async () => {
  const group = (space: string) =>
    `/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Group << /S /Transparency /CS /${space} >>`;
  const parts = {
    objects: [
      stream(group("DeviceGray"), "0.5 g 0 0 200 200 re f"),
      stream(
        `${group("DeviceRGB")} /Resources << /Font << /F1 3 0 R >> >>`,
        `1 1 1 rg 0 60 200 80 re f ${line("Geheimer Satz")}`,
      ),
    ],
    resources:
      "/XObject << /F 6 0 R >> /ExtGState << /M << /SMask << /Type /Mask /S /Luminosity /G 5 0 R >> >> >>",
  };
  const { text, lost } = await only("0 0 0.3 rg 0 0 200 200 re f /M gs /F Do", parts);
  expect([text, lost]).toEqual(HIDDEN);
});
