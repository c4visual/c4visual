// The demo company in another language (#1027): the German one is the source, and the lists in `examples/demo-company-layer/translations/<language>` hold the other texts.
//
//   node scripts/demo-texts.mjs                          what has no English text, and what is not used any more; exit 1 when there is something
//   node scripts/demo-texts.mjs --list catalog           the German texts of a piece that have none, as JSON to fill in
//   node scripts/demo-texts.mjs --seen <path of a .md>   a translated document is up to date with its German one again
//   node scripts/demo-texts.mjs --out <folder>           writes the demo company in English, `main` as it is loaded, for an editor or the CLI
//
// `--language` names another one than `en`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const LAYER = fileURLToPath(new URL("../examples/demo-company-layer/", import.meta.url));

/** The layer in both languages: the lists, the German steps and what became of them. */
export async function translatedDemo(language = "en") {
  // The server's code is TypeScript.
  await import("../apps/server/src/resolve-hooks.ts");
  const { readDemoTranslation } = await import("../apps/server/src/demo/demo-texts.ts");
  const { translateDemo, hashOf } = await import("../apps/server/src/demo/demo-exchange.ts");
  const { readDemoLayer } = await import("../apps/server/src/demo/demo-layer.ts");
  const translation = await readDemoTranslation(LAYER, language);
  if (translation === null) throw new Error(`There is no folder translations/${language}`);
  const german = await readDemoLayer(LAYER);
  return { translation, german, hashOf, ...(await translateDemo(german, translation)) };
}

/** `read`: the layer in both languages; the test brings a small one. */
export async function run(args = process.argv.slice(2), read = translatedDemo) {
  const { values } = parseArgs({
    args,
    options: {
      language: { type: "string", default: "en" },
      list: { type: "string" },
      seen: { type: "string" },
      out: { type: "string" },
    },
  });
  const folder = path.join(LAYER, "translations", values.language);
  const { german, steps, missing, unused, hashOf } = await read(values.language);
  if (values.list !== undefined) {
    const texts = missing.filter(({ piece }) => piece === values.list);
    console.log(JSON.stringify(Object.fromEntries(texts.map(({ text }) => [text, ""])), null, 2));
    return;
  }
  if (values.seen !== undefined) {
    const file = values.seen.replaceAll("\\", "/");
    const text = german.find((step) => step.files?.has(file))?.files.get(file);
    if (text === undefined) throw new Error(`The German demo company has no ${file}`);
    if (!existsSync(path.join(folder, "documents", file)))
      throw new Error(`Write translations/${values.language}/documents/${file} first`);
    const list = path.join(folder, "documents.json");
    const known = existsSync(list) ? JSON.parse(readFileSync(list, "utf8")) : {};
    const all = Object.entries({ ...known, [file]: hashOf(text) }).sort(([a], [b]) =>
      a < b ? -1 : 1,
    );
    writeFileSync(list, `${JSON.stringify(Object.fromEntries(all), null, 2)}\n`);
    return;
  }
  if (values.out !== undefined) {
    const main = steps.findLast(({ kind, ref }) => kind === "commit" && ref === "main");
    for (const [file, text] of main.files) {
      const target = path.join(values.out, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, text);
    }
    console.log(`${main.files.size} files in ${values.out}`);
  }
  for (const { text, file, changed } of missing)
    console.log(
      changed
        ? `${file} has changed since it was translated: bring the other one up to date, then --seen ${file}`
        : `${file}: no text for ${JSON.stringify(text)}`,
    );
  for (const { text, list } of unused) console.log(`${list}: not used: ${JSON.stringify(text)}`);
  if (missing.length + unused.length > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await run();
