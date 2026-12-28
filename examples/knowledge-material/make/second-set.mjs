// The second set for the PDF readers: twelve pages of the wiki that hold a table, printed in styles the
// layout layer was not built on. Not committed: it is made on demand, with what should come out of each
// file beside it (expected.json).
//   plain   Chromium, serif, table without lines, headings hardly larger than the text
//   narrow  Chromium, small type, two narrow columns, grey table head, page numbers and a running title
//   writer  the same pages for LibreOffice, as <name>-writer.html; the image of pdf-samples/Dockerfile makes the PDF files:
//           docker run --rm --network none --tmpfs /tmp:exec,mode=1777 -e HOME=/tmp -v <folder>:/files c4v-658-tools sh -c
//             'cd /tmp && cp /files/*-writer.html . && soffice --headless --infilter="HTML (StarWriter)" --convert-to
//             pdf:writer_web_pdf_Export *-writer.html && cp *-writer.pdf /files/'
// Run: node examples/knowledge-material/make/second-set.mjs <folder>

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const WIKI = fileURLToPath(new URL("../erp-wiki/", import.meta.url));
const out = path.resolve(process.argv[2]);
mkdirSync(out, { recursive: true });

const inline = (text) =>
  text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\*([^*]+)\*/g, "<i>$1</i>");
const plain = (text) =>
  text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, "")
    .trim();

/** The few forms the wiki's pages use, as HTML, and what a reader should find. */
function convert(markdown) {
  const expected = { headings: [], rows: [], codes: [], order: [] };
  const html = markdown
    .trim()
    .split(/\n{2,}|\n(?=#)|(?<=^#.*)\n/m)
    .map((block) => {
      const heading = /^(#+) (.*)$/.exec(block);
      if (heading) {
        expected.headings.push(plain(heading[2]));
        expected.order.push(plain(heading[2]));
        return `<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`;
      }
      const lines = block.split("\n");
      if (block.startsWith("|")) {
        const rows = lines
          .filter((line) => !/^[|\s-]+$/.test(line))
          .map((line) => line.slice(1, -1).split("|"));
        expected.rows.push(...rows.map((row) => row.map(plain)));
        return `<table>${rows.map((row, at) => `<tr>${row.map((cell) => (at === 0 ? `<th>${inline(cell.trim())}</th>` : `<td>${inline(cell.trim())}</td>`)).join("")}</tr>`).join("")}</table>`;
      }
      const item = /^(?:- |\d+\. )/;
      if (item.test(block)) {
        const tag = block.startsWith("-") ? "ul" : "ol";
        return `<${tag}>${lines.map((line) => `<li>${inline(line.replace(item, ""))}</li>`).join("")}</${tag}>`;
      }
      const text = block.replace(/^> /gm, "").replaceAll("\n", " ");
      expected.order.push(plain(text).split(" ").slice(0, 4).join(" "));
      return `<p>${inline(text)}</p>`;
    })
    .join("\n");
  expected.codes = [
    ...new Set(markdown.match(/\b[A-Z]{2}-\d{4}\b|(?<=`)[A-Z_]+\d{2}(?=`)/g) ?? []),
  ];
  return { html, expected };
}

const fonts = createRequire(path.join(ROOT, "packages/diagram-ui/package.json"));
const face = (family, file, weight) =>
  `@font-face { font-family: "${family}"; font-weight: ${weight}; src: url("${pathToFileURL(fonts.resolve(file)).href}"); }`;
const FACES = [
  face("Sans", "@ibm/plex-sans/fonts/complete/woff2/IBMPlexSans-Regular.woff2", 400),
  face("Sans", "@ibm/plex-sans/fonts/complete/woff2/IBMPlexSans-SemiBold.woff2", 700),
  face("Mono", "@ibm/plex-mono/fonts/complete/woff2/IBMPlexMono-Regular.woff2", 400),
].join("\n");
const STYLES = {
  plain: `@page { size: A4; margin: 25mm; } body { font: 11pt/1.5 Sans; } h1 { font-size: 13.5pt; } h2 { font-size: 11pt; }
    code { font: 11pt Sans; } table { border-spacing: 0; } td, th { padding: 1pt 14pt 1pt 0; text-align: left; vertical-align: top; }`,
  narrow: `@page { size: Letter; margin: 16mm; @top-center { content: "ERP Handbook 12.4"; font: 7pt Sans; } @bottom-right { content: counter(page); font: 7pt Sans; } }
    body { font: 8.5pt/1.35 Sans; columns: 2; column-gap: 8mm; text-align: justify; hyphens: auto; } h1 { font-size: 15pt; column-span: all; } h2 { font-size: 10pt; margin: 3mm 0 1mm; }
    code { font: 8pt Mono; } table { border-collapse: collapse; width: 100%; } td, th { border-bottom: 0.3pt solid #999; padding: 1.5pt 3pt; text-align: left; vertical-align: top; } th { background: #ddd; }`,
};

const pages = readdirSync(WIKI, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".md"))
  .sort()
  .filter((name) => readFileSync(path.join(WIKI, name), "utf8").includes("\n|"))
  .slice(0, 12);
const { chromium } = createRequire(path.join(ROOT, "apps/web/package.json"))("@playwright/test");
const browser = await chromium.launch();
const all = {};
try {
  const page = await browser.newPage();
  for (const name of pages) {
    const { html, expected } = convert(readFileSync(path.join(WIKI, name), "utf8"));
    const short = path.basename(name, ".md");
    const language = name.startsWith("de") ? "de" : "en";
    const document = (style) =>
      `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><title>${short}</title><style>${style}</style></head><body>${html}</body></html>`;
    for (const [style, css] of Object.entries(STYLES)) {
      const file = path.join(out, `${short}-${style}.html`);
      writeFileSync(file, document(`${FACES}\n${css}`));
      await page.goto(pathToFileURL(file).href);
      await page.evaluate(() => document.fonts.ready);
      writeFileSync(
        path.join(out, `${short}-${style}.pdf`),
        await page.pdf({ preferCSSPageSize: true, tagged: false }),
      );
      all[`${short}-${style}.pdf`] = expected;
    }
    writeFileSync(
      path.join(out, `${short}-writer.html`),
      document(
        'body { font-family: "Liberation Sans"; font-size: 10pt; } td, th { border: 1px solid #555; padding: 3px; text-align: left; }',
      ),
    );
    all[`${short}-writer.pdf`] = expected;
  }
} finally {
  await browser.close();
}
writeFileSync(path.join(out, "expected.json"), JSON.stringify(all, null, 1));
console.log(`${pages.length} pages, ${Object.keys(all).length} files`);
