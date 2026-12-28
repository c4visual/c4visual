// Reads one PDF file with one reader and prints what came out as JSON. A process of its own per file.
// node read-pdf.mjs <unpdf|liteparse|liteparse-ocr> <file.pdf> [--quiet]   (in a folder with both readers)

import { readFileSync } from "node:fs";

const [, , reader, file, quiet] = process.argv;
const data = new Uint8Array(readFileSync(file));
const begin = performance.now();
const result = { reader, file: file.split(/[\\/]/).at(-1), pages: [], scanned: [], hidden: [] };

// A page is a scan when a picture covers most of it and hardly any text is left without the running
// header and footer; a scanner's own invisible text does not count.
const isScan = (coverage, visible) => coverage > 0.5 && visible < 20;

if (reader === "unpdf") {
  const { extractOutline, extractTextItems, getDocumentProxy, getResolvedPDFJS, inspectPages } =
    await import("unpdf");
  const { markdownOf } = await import("./layout.mjs");
  const { OPS } = await getResolvedPDFJS();
  const pdf = await getDocumentProxy(data, { maxImageSize: 16_777_216, useSystemFonts: false });
  const pages = [];
  const about = [];
  // One page after the other, so that no more than one is held with everything in it.
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number);
    const [, , width, height] = page.view;
    about.push((await inspectPages(pdf, { pages: [number] })).pages[0]);
    const { items } = await extractTextItems(pdf, { pages: [number] });
    // The names of the fonts (bold or not) and the invisible texts are known only after the page's drawing.
    const drawing = await page.getOperatorList();
    const hidden = new Set();
    let mode = 0;
    for (const [at, operation] of drawing.fnArray.entries()) {
      if (operation === OPS.setTextRenderingMode) mode = drawing.argsArray[at][0];
      else if (operation === OPS.save || operation === OPS.restore) mode = 0;
      else if (operation === OPS.showText && mode === 3)
        hidden.add(drawing.argsArray[at][0].map((glyph) => glyph?.unicode ?? "").join(""));
    }
    const { items: raw } = await page.getTextContent();
    const bold = raw.map(({ fontName }) => {
      const font = page.commonObjs.has(fontName) ? page.commonObjs.get(fontName) : undefined;
      return font?.bold === true || /bold|black|heavy/i.test(font?.name ?? "");
    });
    const scan = about.at(-1).imageCoverage > 0.5;
    pages.push({
      width,
      height,
      items: items[0]
        .map((item, index) => ({ ...item, bold: items[0].length === raw.length && bold[index] }))
        .filter((item) => scan || !hidden.has(item.str)),
    });
    page.cleanup();
  }
  result.pages = markdownOf(pages);
  for (const [index, { imageCoverage, invisibleTextLength }] of about.entries()) {
    const visible = invisibleTextLength > 0 && imageCoverage > 0.5 ? 0 : result.pages[index].length;
    if (isScan(imageCoverage, visible)) result.scanned.push(index + 1);
    else if (invisibleTextLength > 0) result.hidden.push(index + 1);
  }
  result.outline = (await extractOutline(pdf)).length;
} else {
  const { LiteParse } = await import("@llamaindex/liteparse");
  const options = { outputFormat: "markdown", imageMode: "off", quiet: true };
  const parser = new LiteParse({
    ...options,
    maxPages: 10_000,
    ocrEnabled: reader === "liteparse-ocr",
    ocrBackend: "tesseract",
    ocrLanguage: file.includes("-en") ? "eng" : "deu",
    tessdataPath: process.env.TESSDATA_PREFIX,
    numWorkers: 1,
  });
  const about = await parser.isComplex(data);
  const parsed = await parser.parse(data);
  result.pages = parsed.pages.map((page) => page.markdown ?? page.text ?? "");
  for (const [index, { imageCoverage, fullPageImage }] of about.entries())
    if (isScan(imageCoverage, fullPageImage ? 0 : result.pages[index].length))
      result.scanned.push(index + 1);
  result.whole = parsed.text;
  result.outline = parsed.outline?.length;
}
result.ms = Math.round(performance.now() - begin);
result.rssMb = Math.round(process.resourceUsage().maxRSS / 1024);
result.characters = result.pages.reduce((sum, page) => sum + page.length, 0);
if (quiet) {
  result.pages = result.pages.length;
  result.whole = undefined;
}
process.stdout.write(JSON.stringify(result));
