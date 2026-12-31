// Draws the pictures of the demo company's documents again: each `<figure id>` of
// `examples/demo-company-layer/pictures/pictures.html` as `<id>.png` beside it. A picture's address is
// the hash of its content (ADR-0049 §6), so the texts of the demo company that name the old picture
// get the new address. Run by hand after a change of that page: node scripts/demo-pictures.mjs
// [--language en] [--browser <path of a Chromium>]. `apps/server/test/demo-pictures.test.ts` checks what is committed.
//
// `--language en` does the same for the English pictures and documents below `translations/en` (#1027). A new English document names a picture by its id (`picture:<id>`) until this has run. The German
// ones are then not touched: drawn on another machine they would get another address, and every public demo would have to start over.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** A PNG with the parts the picture store keeps, so the file's hash is the picture's address. */
function plainPng(file) {
  const parts = [file.subarray(0, 8)];
  for (let at = 8; at < file.length; ) {
    const end = at + 12 + file.readUInt32BE(at);
    if (["IHDR", "PLTE", "tRNS", "IDAT", "IEND"].includes(file.toString("latin1", at + 4, at + 8)))
      parts.push(file.subarray(at, end));
    at = end;
  }
  return Buffer.concat(parts);
}

const address = (content) => `picture:${createHash("sha256").update(content).digest("hex")}`;

const { values } = parseArgs({
  options: { browser: { type: "string" }, language: { type: "string", default: "de" } },
});
const LAYER = path.join(ROOT, "examples/demo-company-layer");
const other = path.join(LAYER, "translations", values.language);
const FOLDER = path.join(values.language === "de" ? LAYER : other, "pictures");
const COMPANY =
  values.language === "de"
    ? path.join(ROOT, "examples/demo-company")
    : path.join(other, "documents");
const { chromium } = createRequire(path.join(ROOT, "apps/web/package.json"))("@playwright/test");
const browser = await chromium.launch({ executablePath: values.browser });
const renamed = new Map();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1.5 });
  await page.goto(pathToFileURL(path.join(FOLDER, "pictures.html")).href);
  for (const figure of await page.locator("figure").all()) {
    const id = await figure.getAttribute("id");
    const file = path.join(FOLDER, `${id}.png`);
    const drawn = plainPng(await figure.screenshot());
    if (existsSync(file)) renamed.set(address(readFileSync(file)), address(drawn));
    renamed.set(`picture:${id}`, address(drawn));
    writeFileSync(file, drawn);
    console.log(`${id}.png  ${drawn.length} bytes  ${address(drawn)}`);
  }
} finally {
  await browser.close();
}
for (const name of readdirSync(COMPANY, { recursive: true, encoding: "utf8" })) {
  if (!name.endsWith(".md")) continue;
  const file = path.join(COMPANY, name);
  const text = readFileSync(file, "utf8");
  const next = text.replace(/picture:[\w-]+/g, (old) => renamed.get(old) ?? old);
  if (next !== text) writeFileSync(file, next);
}
