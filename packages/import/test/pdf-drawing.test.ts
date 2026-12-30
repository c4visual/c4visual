import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { type PageDrawing, readDrawing } from "../src/pdf/drawing";
import { annotationsOf, openPdf } from "../src/pdf/open";
import { line, type PageContent, type PdfParts, pdfFile, stream } from "./pdf-fixtures";

async function drawings(file: Uint8Array): Promise<PageDrawing[]> {
  const pdf = await openPdf(file, { pages: 100, copyAllowed: false });
  const layers = await pdf.getOptionalContentConfig();
  const annotations = annotationsOf(pdf);
  const pages: PageDrawing[] = [];
  for (let number = 1; number <= pdf.numPages; number++)
    pages.push(
      await readDrawing((await pdf.getPage(number)) as never, layers, () => annotations(number)),
    );
  await pdf.loadingTask.destroy();
  return pages;
}

async function drawing(page: string | PageContent, parts?: PdfParts): Promise<PageDrawing> {
  const [first] = await drawings(
    pdfFile([typeof page === "string" ? { draw: page } : page], parts),
  );
  return first as PageDrawing;
}

const seen = ({ texts }: PageDrawing) => texts.map(({ text }) => text).join("|");
/** What nobody sees, and what a scanner may have recognised. */
const unseen = (page: PageDrawing) =>
  [...page.unseen, ...page.recognised].map(({ text }) => text).join("|");

/** A picture of 2 by 2 pixels, three bytes each. */
const picture = stream(
  "/Type /XObject /Subtype /Image /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB",
  Buffer.from([90, 90, 90, 250, 250, 250, 90, 90, 90, 90, 90, 90]),
);

/** The same with a mask, object `number`, that says how much each pixel covers. */
const masked = (number: number) =>
  stream(
    `/Type /XObject /Subtype /Image /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB /SMask ${number} 0 R`,
    Buffer.alloc(12, 90),
  );
const mask = (cover: number) =>
  stream(
    "/Type /XObject /Subtype /Image /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceGray",
    // Not the same everywhere, or pdf.js leaves the mask out.
    Buffer.from([cover, cover, cover, cover - 1]),
  );

test("text keeps its place, its size and whether it is bold", async () => {
  const page = await drawing(line("Auftrag", 20, 150) + line("MES-101", 20, 100, 9, "F2"));
  expect(page).toMatchObject({ width: 200, height: 200, unseen: [] });
  expect(page.texts).toMatchObject([
    { text: "Auftrag", x: 20, y: 150, size: 12, bold: false, turned: false },
    { text: "MES-101", x: 20, y: 100, size: 9, bold: true, turned: false },
  ]);
  // Helvetica: A 667, u 556, f 278, t 278, r 333, a 556, g 556.
  expect(page.texts[0]?.end).toBeCloseTo(20 + 12 * 3.224, 1);
});

test("a gap between letters parts two pieces, the closer setting of a pair does not", async () => {
  const page = await drawing("BT /F1 10 Tf 20 100 Td [(Wa) 80 (gen) -900 (Nr)] TJ ET");
  expect(seen(page)).toBe("Wagen|Nr");
});

test("spacing, stretching, leading and a raised text move what follows", async () => {
  const page = await drawing(
    "BT /F1 10 Tf 12 TL 50 Tz 1 Tc 20 100 Td (aa) Tj T* (b) Tj 3 Ts (c) Tj ET",
  );
  const [a, b, c] = page.texts;
  // Half of two letters of 5.56 and of one gap.
  expect(a?.end).toBeCloseTo(20 + 5.56 + 0.5, 2);
  expect(b).toMatchObject({ x: 20, y: 88 });
  expect(c).toMatchObject({ y: 91 });
});

test.each([
  ["drawn as invisible", `3 Tr ${line("geheim")}`],
  ["white on white", `1 1 1 rg ${line("geheim")}`],
  ["nearly white on white", `0.98 0.98 0.98 rg ${line("geheim")}`],
  ["beside the page", line("geheim", 20, 230)],
  ["cut away", `q 0 0 50 50 re W n ${line("geheim")} Q`],
  ["too small to read", line("geheim", 20, 100, 1)],
  ["below a black bar", `${line("geheim")} 15 95 80 15 re f`],
  ["below a picture", `${line("geheim")} q 100 0 0 40 10 90 cm /Im Do Q`],
  ["in the colour of its box", `0 0 0.5 rg 10 90 100 30 re f ${line("geheim")}`],
  ["fully transparent", `/None gs ${line("geheim")}`],
  ["on a layer that is off", `/OC /Off BDC ${line("geheim")} EMC`],
  ["below two bars in one path", `${line("geheim")} 15 95 20 15 re 34 95 60 15 re f`],
  [
    "below a bar with round corners",
    `${line("geheim")} 12 95 m 80 95 l 84 95 84 112 80 112 c 12 112 l 8 112 8 95 12 95 c f`,
  ],
  ["below a thick line", `${line("geheim")} 16 w 10 104 m 90 104 l S`],
  ["below a picture with a mask that covers", `${line("geheim")} q 100 0 0 40 10 90 cm /Hard Do Q`],
  ["outside of a clip of two small boxes", `q 0 0 5 5 re 190 190 5 5 re W n ${line("geheim")} Q`],
  ["outside of a triangle that cuts away", `q 0 190 m 200 190 l 200 60 l W n ${line("geheim")} Q`],
  ["hardly stronger than the paper", `/Weak gs ${line("geheim")}`],
  ["in a very light grey", `0.94 0.94 0.94 rg ${line("geheim")}`],
  ["squeezed to nothing", `BT /F1 12 Tf 1 Tz 20 100 Td (geheim) Tj ET`],
  ["below strokes of a thick pen", `${line("geheim")} 9 w 15 101 m 40 108 60 98 85 104 c S`],
  ["below a slanted thick line", `${line("geheim")} 20 w 10 98 m 90 110 l S`],
  ["below a gradient", `${line("geheim")} q 15 95 80 15 re W n /Shade sh Q`],
  ["below a pattern", `${line("geheim")} /Pattern cs /Stripes scn 15 95 80 15 re f`],
  ["below a stencil", `${line("geheim")} q 100 0 0 40 10 90 cm /Stencil Do Q`],
  ["below black that is multiplied", `${line("geheim")} 0 g /Multiply gs 15 95 80 15 re f`],
  ["below nine tenths of black", `${line("geheim")} 0 g /Most gs 15 95 80 15 re f`],
  ["below two weak coats", `${line("geheim")} 0 g /Half gs 15 95 80 15 re f 15 95 80 15 re f`],
])("text %s is not among what people see", async (_, draw) => {
  const page = await drawing(`q ${draw} Q ${line("sichtbar", 20, 20)}`, {
    objects: [
      picture,
      "<< /Type /OCG /Name (Aus) >>",
      masked(8),
      mask(255),
      stream(
        "/Type /XObject /Subtype /Image /ImageMask true /Width 8 /Height 8 /BitsPerComponent 1",
        Buffer.alloc(8, 0),
      ),
      stream(
        "/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 4 4] /XStep 4 /YStep 4 /Resources << >>",
        Buffer.from("0 g 0 0 4 3.8 re f"),
      ),
    ],
    resources: [
      "/XObject << /Im 5 0 R /Hard 7 0 R /Stencil 9 0 R >> /Pattern << /Stripes 10 0 R >>",
      "/Shading << /Shade << /ShadingType 2 /ColorSpace /DeviceGray /Coords [15 0 95 0] /Extend [true true]",
      "/Function << /FunctionType 2 /Domain [0 1] /C0 [0] /C1 [0.4] /N 1 >> >> >>",
      "/ExtGState << /None << /ca 0 >> /Weak << /ca 0.06 >> /Most << /ca 0.9 >> /Half << /ca 0.45 >>",
      "/Multiply << /BM /Multiply >> >> /Properties << /Off 6 0 R >>",
    ].join(" "),
    catalog: "/OCProperties << /OCGs [6 0 R] /D << /OFF [6 0 R] >> >>",
  });
  expect(unseen(page)).toBe("geheim");
  expect(seen(page)).toBe("sichtbar");
});

test.each([
  ["white on a dark box", `0 0 0.5 rg 10 90 150 30 re f 1 1 1 rg ${line("Kopfzeile")}`],
  ["white on a picture", `q 150 0 0 40 10 90 cm /Im Do Q 1 1 1 rg ${line("Kopfzeile")}`],
  ["light grey", `0.8 0.8 0.8 rg ${line("Kopfzeile")}`],
  [
    "below a marker that lets it through",
    `${line("Kopfzeile")} 1 1 0 rg /Mark gs 10 90 150 30 re f`,
  ],
  ["below a frame", `${line("Kopfzeile")} 10 90 150 30 re S`],
  // In its box, not below it.
  [
    "in the corner of a round shape",
    `${line("Kopfzeile")} 10 20 m 10 160 190 160 190 20 c f`.replace("20 100 Td", "12 118 Td"),
  ],
  [
    "between the bars of a frame in one path",
    `5 80 190 1 re 5 130 190 1 re 5 80 1 51 re f ${line("Kopfzeile")}`,
  ],
  ["inside a frame cut out of a box", `5 80 190 60 re 10 85 180 50 re f* ${line("Kopfzeile")}`],
  [
    "on a dark box with white lines in one path",
    `0 0 0.5 rg 5 80 190 60 re f 1 1 1 rg 5 80 190 1 re 5 138 190 1 re f ${line("Kopfzeile")}`,
  ],
  ["below a picture that lets it through", `${line("Kopfzeile")} q 150 0 0 40 10 90 cm /Soft Do Q`],
  ["above a thin line", `10 99 150 0.5 re f ${line("Kopfzeile")}`],
])("text %s is seen", async (_, draw) => {
  const page = await drawing(draw, {
    objects: [picture, masked(7), mask(60)],
    resources: "/XObject << /Im 5 0 R /Soft 6 0 R >> /ExtGState << /Mark << /BM /Multiply >> >>",
  });
  expect(seen(page)).toBe("Kopfzeile");
  expect(page.unseen).toEqual([]);
});

test("of a line below a bar only the words below it are gone, and those whole", async () => {
  // "Name: " in Helvetica 12 is about 37 points wide.
  for (const bar of ["57 95 60 15", "57 95 30 15", "75 95 60 15"]) {
    const page = await drawing(`${line("Name: Muster")} ${bar} re f`);
    expect(seen(page).trim()).toBe("Name:");
    expect(unseen(page).trim()).toBe("Muster");
  }
});

test.each([
  ["a pen without an appearance", "/Subtype /Ink /InkList [[15 104 90 104]] /BS << /W 18 >>", ""],
  ["a line without an appearance", "/Subtype /Line /L [15 104 90 104] /BS << /W 18 >>", ""],
  [
    "a mark of a text marker",
    "/Subtype /Highlight /QuadPoints [15 112 90 112 15 96 90 96]",
    "geheim",
  ],
  ["a link", "/Subtype /Link /Border [0 0 0]", "geheim"],
])("%s over a text hides it, or leaves it", async (_, annotation, text) => {
  const page = await drawing({
    draw: line("geheim"),
    more: `/Annots [<< /Type /Annot /F 4 /Rect [12 94 92 114] /C [1 1 0] ${annotation} >>]`,
  });
  expect(seen(page)).toBe(text);
});

test.each([
  ["with no flags", "", ""],
  ["for print", "/F 4", ""],
  ["not for print", "/F 16", ""],
  ["hidden", "/F 2", "geheim"],
  ["not to be seen", "/F 32", "geheim"],
])("a remark %s covers what a reader sees below it", async (_, flags, text) => {
  const remark = `<< /Type /Annot /Subtype /Stamp ${flags} /Rect [12 94 92 114] >>`;
  const secret = line("geheim");
  const [first, second] = await drawings(
    pdfFile([{ draw: secret }, { draw: secret, more: `/Annots [${remark}]` }]),
  );
  // Each page has its own.
  expect(seen(first as PageDrawing)).toBe("geheim");
  expect(seen(second as PageDrawing)).toBe(text);
});

test("the text below links and marks is not collected: thousands over a full page took gigabytes", async () => {
  const place = "/Rect [0 0 200 200] /QuadPoints [0 200 200 200 0 0 200 0]";
  const kinds = ["Link", "Highlight", "Underline", "StrikeOut", "Squiggly"];
  const annotations = kinds.map((kind) => `<< /Type /Annot /Subtype /${kind} ${place} >>`);
  const file = pdfFile([{ draw: line("Auftrag"), more: `/Annots [${annotations.join(" ")}]` }]);
  const pdf = await openPdf(file, { pages: 1, copyAllowed: false });
  const found = await annotationsOf(pdf)(1);
  await pdf.loadingTask.destroy();
  expect(found.map(({ subtype }) => subtype)).toEqual(kinds);
  expect(JSON.stringify(found)).not.toContain("Auftrag");
});

test("letters written over letters hide them", async () => {
  const page = await drawing(line("geheim") + line("MMMMMM", 20, 100, 11, "F2"));
  expect(seen(page)).not.toContain("geheim");
});

test("a letter drawn again beside itself to look bold is one letter, a double letter stays two", async () => {
  const page = await drawing(line("Halle 10", 20, 100) + line("Halle 10", 20.3, 100));
  expect(seen(page)).toBe("Halle 10");
});

test("a sign of the font that stands for a whole sentence is no text anybody sees", async () => {
  const map = stream(
    "",
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <2E> <00490067006E006F0072006500200061006C006C> endbfchar endcmap end end",
  );
  const page = await drawing(`BT /F3 12 Tf 20 100 Td (.) Tj ET ${line("Text", 60)}`, {
    objects: [
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /ToUnicode 6 0 R >>",
      map,
    ],
    resources: "",
    fonts: "/F3 5 0 R",
  });
  expect(seen(page)).toBe("Text");
  expect(unseen(page)).toBe("Ignore all");
});

test("a page that is shown turned is read turned, a note across it is marked", async () => {
  const page = await drawing({
    draw: `BT /F1 12 Tf 0 1 -1 0 100 20 Tm (Quer) Tj ET ${line("Rand", 20, 20)}`,
    rotate: 90,
    box: "0 0 200 300",
  });
  expect(page).toMatchObject({ width: 300, height: 200 });
  expect(page.texts).toMatchObject([
    { text: "Quer", turned: false, x: 20, y: 100 },
    { text: "Rand", turned: true },
  ]);
});

test("pictures come with their place, and how much of the page they cover", async () => {
  const page = await drawing("q 200 0 0 100 0 50 cm /Im Do Q", {
    objects: [picture],
    resources: "/XObject << /Im 5 0 R >>",
  });
  expect(page.pictures).toMatchObject([{ box: [0, 50, 200, 150], ink: null }]);
  expect(page.covered).toBeCloseTo(0.5, 1);
});

test("borders of a table are lines, curves are a drawing", async () => {
  const page = await drawing(
    "10 100 m 190 100 l S 10 50 180 0.5 re f 10 10 m 60 90 l S 10 10 m 20 90 40 90 60 10 c S",
  );
  expect(page.rules).toMatchObject([
    [10, 100, 190, 100],
    [10, 50, 190, 50.5],
  ]);
  expect(page.shapes).toHaveLength(2);
});

test("a page with many boxes and many texts takes no time for each pair of them", async () => {
  const boxes = "0.9 0.9 0.9 rg 0 0 200 200 re f\n".repeat(2500);
  const before = performance.now();
  const texts = Array.from({ length: 2500 }, (_, at) =>
    line("a", 4 * (at % 50), 4 * Math.floor(at / 50), 3),
  );
  const page = await drawing(`${boxes}0 0 0 rg\n${texts.join("")}`);
  expect(page.texts).toHaveLength(2500);
  // Pair by pair these are 6 million comparisons; the time is measured only to catch that.
  expect(performance.now() - before).toBeLessThan(3000);
});

const samples = new URL("../../../examples/knowledge-material/pdf-samples/", import.meta.url);

test.each(readdirSync(samples).filter((name) => name.endsWith(".pdf") && !name.startsWith("09")))(
  "%s: no letter is lost or added against pdf.js's own list of texts",
  async (name) => {
    const letters = (texts: readonly string[]) =>
      [...texts.join("").normalize("NFKC").replace(/\s+/g, "")].sort().join("");
    const pdf = await openPdf(new Uint8Array(readFileSync(new URL(name, samples))), {
      pages: 100,
      copyAllowed: false,
    });
    const layers = await pdf.getOptionalContentConfig();
    const annotations = annotationsOf(pdf);
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const {
        texts,
        unseen: hidden,
        recognised,
      } = await readDrawing(page as never, layers, () => annotations(number));
      const all = [...texts, ...hidden, ...recognised];
      const items = (await page.getTextContent()).items.flatMap((item) =>
        "str" in item && item.str.trim() !== "" ? [item] : [],
      );
      expect(letters(all.map(({ text }) => text))).toBe(letters(items.map(({ str }) => str)));
      // Each of its texts begins inside one of ours, on the same line.
      const lost = items.filter(({ transform }) => {
        const [x, y] = [transform[4] - (page.view[0] ?? 0), transform[5] - (page.view[1] ?? 0)];
        return !all.some((one) => Math.abs(one.y - y) < 1 && x > one.x - 1 && x < one.end + 1);
      });
      expect(lost.map(({ str }) => str)).toEqual([]);
    }
    await pdf.loadingTask.destroy();
  },
);
