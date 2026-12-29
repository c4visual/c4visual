// Prints the MES manuals of mes-manual/ from make/mes-manual/: headings that become the outline,
// a running header and footer, tables with merged cells, a table over two pages, a page in two
// columns, and page 9 (chapter 7) as a picture like a photocopy on a scanner, without any text behind it. Then the next
// edition of the German one, 7.3, for mes-manual-7.3/: a page changed, one gone and one new.
// Run: node examples/knowledge-material/make/mes-manual.mjs [--browser <path of a Chromium>]

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SOURCE = fileURLToPath(new URL("./mes-manual/", import.meta.url));
const OUT = fileURLToPath(new URL("../mes-manual/", import.meta.url));
const NEXT = fileURLToPath(new URL("../mes-manual-7.3/", import.meta.url));
const read = (name) => readFileSync(path.join(SOURCE, name), "utf8");

const fonts = createRequire(path.join(ROOT, "packages/diagram-ui/package.json"));
const face = (family, file, weight) =>
  `@font-face { font-family: "${family}"; font-weight: ${weight}; src: url("${pathToFileURL(fonts.resolve(file)).href}"); }`;
const FACES = [
  face("IBM Plex Sans", "@ibm/plex-sans/fonts/complete/woff2/IBMPlexSans-Regular.woff2", 400),
  face("IBM Plex Sans", "@ibm/plex-sans/fonts/complete/woff2/IBMPlexSans-Bold.woff2", 700),
  face("IBM Plex Mono", "@ibm/plex-mono/fonts/complete/woff2/IBMPlexMono-Regular.woff2", 400),
].join("\n");

const messages = read("messages.txt")
  .trim()
  .split("\n")
  .map((line) => line.split("|"));
const rows = (locale) =>
  messages
    .map(([number, ...texts]) => {
      const cells = locale === "de" ? texts.slice(0, 3) : texts.slice(3);
      return `<tr><td><code>${number}</code></td>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`;
    })
    .join("\n");

// The running header and footer, drawn by the page itself: Chromium's own header template cannot load a
// font and would take one of the system's.
const running = (title, edition, page) => `@page {
  @top-left { content: "${title}"; font: 7pt "IBM Plex Sans"; }
  @top-right { content: "Beispiel Leittechnik GmbH"; font: 7pt "IBM Plex Sans"; }
  @bottom-left { content: "${edition}"; font: 7pt "IBM Plex Sans"; }
  @bottom-right { content: "${page} " counter(page) " / " counter(pages); font: 7pt "IBM Plex Sans"; }
}`;
const RUNNING = {
  de: running("MES Bedienhandbuch 7.2", "Ausgabe März 2026", "Seite"),
  en: running("MES User Manual 7.2", "Edition March 2026", "Page"),
};

/** What the edition 7.3 says instead. The scan is gone, and the last chapter is new. */
const CHANGES = [
  ["Version 7.2 · Ausgabe März 2026", "Version 7.3 · Ausgabe September 2026"],
  [
    '<td rowspan="4">Organisation</td><td><code>S20</code></td>',
    '<td rowspan="5">Organisation</td><td><code>S20</code></td>',
  ],
  [
    "<td>Warten auf Freigabe des Erstteils</td><td>Qualität</td></tr>",
    "<td>Warten auf Freigabe des Erstteils</td><td>Qualität</td></tr>\n<tr><td><code>S24</code></td><td>Warten auf den Kran</td><td>Verfügbarkeit</td></tr>",
  ],
  ['<section class="scan"></section>\n', ""],
  ["</body>", `<h1>9 Mobile Geräte</h1>\n${read("mobile-de.html")}</body>`],
];
const nextEdition = (html) =>
  CHANGES.reduce((text, [from, to]) => {
    if (text.split(from).length !== 2) throw new Error(`Not there once: ${from}`);
    return text.replace(from, to);
  }, html);

const { values } = parseArgs({ options: { browser: { type: "string" } } });
const { chromium } = createRequire(path.join(ROOT, "apps/web/package.json"))("@playwright/test");
const browser = await chromium.launch({ executablePath: values.browser });
const work = mkdtempSync(path.join(tmpdir(), "mes-manual-"));
mkdirSync(OUT, { recursive: true });
mkdirSync(NEXT, { recursive: true });
try {
  for (const locale of ["de", "en"]) {
    const style = `<style>${FACES}\n${read("manual.css")}</style>`;
    const file = path.join(work, `${locale}.html`);
    const page = await browser.newPage({
      viewport: { width: 794, height: 1100 },
      deviceScaleFactor: 1.6,
    });
    const open = async (html) => {
      writeFileSync(file, html);
      await page.goto(pathToFileURL(file).href);
      await page.evaluate(() => document.fonts.ready);
    };

    // The scan: slightly turned, grey, grainy, unevenly lit.
    await open(`<!doctype html><meta charset="utf-8">${style}<style>
      body { background: #d9d9d4; } #sheet { transform: rotate(0.6deg); }
      #grain { position: fixed; inset: 0; mix-blend-mode: multiply; }
      html { filter: grayscale(1) contrast(1.15); }</style>
      <div id="sheet">${read(`sheet-${locale}.html`)}</div>
      <svg id="grain" width="794" height="1100"><defs><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="7"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0 1"/></filter>
      <filter id="g"><feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="7"/><feColorMatrix type="saturate" values="0"/></filter>
      <linearGradient id="l"><stop offset="0" stop-color="#b9b9b4"/><stop offset="0.12" stop-color="#fff"/></linearGradient></defs>
      <rect width="794" height="1100" fill="url(#l)"/><rect width="794" height="1100" filter="url(#g)" opacity="0.28"/></svg>`);
    const scan = await page.screenshot({ type: "jpeg", quality: 45 });

    await open(
      read(`manual-${locale}.html`)
        .replace("</head>", `${style}<style>${RUNNING[locale]}</style></head>`)
        .replace("<!--ERRORS-->", rows(locale))
        .replace(
          '<section class="scan"></section>',
          `<section class="scan"><img src="data:image/jpeg;base64,${scan.toString("base64")}"></section>`,
        ),
    );
    const print = async (folder, day) => {
      const pdf = await page.pdf({ preferCSSPageSize: true, outline: true, tagged: true });
      // The time of printing is the one thing that would change the file with every run.
      const fixed = Buffer.from(
        pdf.toString("latin1").replace(/D:\d{14}/g, `D:${day}080000`),
        "latin1",
      );
      writeFileSync(path.join(folder, `mes-manual-${locale}.pdf`), fixed);
      console.log(`${path.basename(folder)}/mes-manual-${locale}.pdf  ${fixed.length} bytes`);
    };
    await print(OUT, "20260301");
    if (locale === "de") {
      const footer = running("MES Bedienhandbuch 7.3", "Ausgabe September 2026", "Seite");
      await open(
        nextEdition(read("manual-de.html"))
          .replace("</head>", `${style}<style>${footer}</style></head>`)
          .replace("<!--ERRORS-->", rows("de")),
      );
      await print(NEXT, "20260901");
    }
    await page.close();
  }
} finally {
  await browser.close();
  rmSync(work, { recursive: true, force: true });
}
