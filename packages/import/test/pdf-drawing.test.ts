import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { type PageDrawing, readDrawing } from "../src/pdf/drawing";
import { openPdf } from "../src/pdf/open";
import { line, type PageContent, type PdfParts, pdfFile, stream } from "./pdf-fixtures";

async function drawings(file: Uint8Array): Promise<PageDrawing[]> {
  const pdf = await openPdf(file, { pages: 100, copyAllowed: false });
  const layers = await pdf.getOptionalContentConfig();
  const pages: PageDrawing[] = [];
  for (let number = 1; number <= pdf.numPages; number++)
    pages.push(await readDrawing((await pdf.getPage(number)) as never, layers));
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
const unseen = (page: PageDrawing) => page.unseen.map(({ text }) => text).join("|");

/** A picture of 2 by 2 pixels, three bytes each. */
const picture = stream(
  "/Type /XObject /Subtype /Image /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB",
  Buffer.alloc(12, 90),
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
])("text %s is not among what people see", async (_, draw) => {
  const page = await drawing(`q ${draw} Q ${line("sichtbar", 20, 20)}`, {
    objects: [picture, "<< /Type /OCG /Name (Aus) >>"],
    resources:
      "/XObject << /Im 5 0 R >> /ExtGState << /None << /ca 0 >> >> /Properties << /Off 6 0 R >>",
    catalog: "/OCProperties << /OCGs [6 0 R] /D << /OFF [6 0 R] >> >>",
  });
  expect(unseen(page)).toBe("geheim");
  expect(seen(page)).toBe("sichtbar");
});

test.each([
  ["white on a dark box", `0 0 0.5 rg 10 90 150 30 re f 1 1 1 rg ${line("Kopfzeile")}`],
  ["white on a picture", `q 150 0 0 40 10 90 cm /Im Do Q 1 1 1 rg ${line("Kopfzeile")}`],
  ["light grey", `0.8 0.8 0.8 rg ${line("Kopfzeile")}`],
  ["below a marker that lets it through", `${line("Kopfzeile")} /Mark gs 10 90 150 30 re f`],
  ["below a frame", `${line("Kopfzeile")} 10 90 150 30 re S`],
  ["below a round shape", `${line("Kopfzeile")} 10 90 m 200 90 200 120 10 120 c f`],
  ["above a thin line", `10 99 150 0.5 re f ${line("Kopfzeile")}`],
])("text %s is seen", async (_, draw) => {
  const page = await drawing(draw, {
    objects: [picture],
    resources: "/XObject << /Im 5 0 R >> /ExtGState << /Mark << /BM /Multiply >> >>",
  });
  expect(seen(page)).toBe("Kopfzeile");
  expect(page.unseen).toEqual([]);
});

test("of a name below a bar only the letters below it are gone", async () => {
  // "Name: " in Helvetica 12 is about 37 points wide.
  const page = await drawing(`${line("Name: Muster")} 57 95 60 15 re f`);
  expect(seen(page).trim()).toBe("Name:");
  expect(unseen(page)).toBe("Muster");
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
  const page = await drawing(`${boxes}0 0 0 rg\n${line("Teil", 20, 100, 2).repeat(2500)}`);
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
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const { texts, unseen: hidden } = await readDrawing(page as never, layers);
      const all = [...texts, ...hidden];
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
