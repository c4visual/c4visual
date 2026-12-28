// Prints 02-chromium.pdf, a list over three landscape pages with a header row on each, and draws the
// sheet that becomes the scanned page of 08-scan-with-text-layer.pdf (archive.html, slightly turned and grey).
// Run: node examples/knowledge-material/make/pdf-samples/chromium.mjs <folder for sheet.jpg>

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const HERE = fileURLToPath(new URL("./", import.meta.url));
const OUT = fileURLToPath(new URL("../../pdf-samples/", import.meta.url));
const scan = path.resolve(process.argv[2]);
const read = (name) => readFileSync(path.join(HERE, name), "utf8");
const fonts = createRequire(path.join(ROOT, "packages/diagram-ui/package.json"));
const face = (file, weight) =>
  `@font-face { font-family: "IBM Plex Sans"; font-weight: ${weight}; src: url("${pathToFileURL(fonts.resolve(`@ibm/plex-sans/fonts/complete/woff2/${file}.woff2`)).href}"); }`;
const faces = `${face("IBMPlexSans-Regular", 400)} ${face("IBMPlexSans-Bold", 700)}`;

const [head, ...rows] = read("interfaces.csv")
  .trim()
  .split("\n")
  .map((line) => line.split(";"));
const cells = (row, tag) => `<tr>${row.map((cell) => `<${tag}>${cell}</${tag}>`).join("")}</tr>`;
const list = `<!doctype html><html lang="de"><meta charset="utf-8"><title>Schnittstellen des ERP</title><style>${faces}
  @page { size: A4 landscape; margin: 18mm; @bottom-center { content: "Seite " counter(page) " von " counter(pages); font: 7pt "IBM Plex Sans"; } }
  body { font: 9pt "IBM Plex Sans"; margin: 0; } table { border-collapse: collapse; width: 100%; }
  td, th { border: 0.4pt solid #666; padding: 1.6mm 2mm; text-align: left; } </style>
  <h1>Schnittstellen des ERP</h1><table><thead>${cells(head, "th")}</thead><tbody>${rows.map((row) => cells(row, "td")).join("")}</tbody></table></html>`;

mkdirSync(OUT, { recursive: true });
mkdirSync(scan, { recursive: true });
const { chromium } = createRequire(path.join(ROOT, "apps/web/package.json"))("@playwright/test");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 794, height: 1123 },
    deviceScaleFactor: 1.56,
  });
  const open = async (html) => {
    const file = path.join(scan, "page.html");
    writeFileSync(file, html);
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(() => document.fonts.ready);
  };
  await open(list);
  writeFileSync(
    path.join(OUT, "02-chromium.pdf"),
    await page.pdf({ preferCSSPageSize: true, outline: false, tagged: false }),
  );
  const sheet = read("archive.html").replace(
    "</head>",
    `<style>${faces} body { font-family: "IBM Plex Sans", sans-serif; margin: 0; padding: 70px; width: 654px;
      background: #f4f4f0; transform: rotate(-0.5deg); filter: grayscale(1) blur(0.3px); } html { background: #ddd; }</style></head>`,
  );
  await open(sheet);
  writeFileSync(path.join(scan, "sheet.jpg"), await page.screenshot({ type: "jpeg", quality: 50 }));
} finally {
  await browser.close();
}
