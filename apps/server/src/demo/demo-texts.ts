import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DEMO_LANGUAGES, type DemoLanguage } from "@c4visual/api-contract";
import { z } from "zod";

// The demo company in another language (#1027): the German one is the source, and its finished files, patches included, get other texts when the layer is read. A text is addressed by its
// German words, so a changed one is noticed because the list does not have it any more. Here the lists are read; `demo-exchange.ts` uses them, in the compile worker. `examples/demo-company-layer/README.md` says how the lists are written.

/** Another language than the German of the source. */
export type OtherDemoLanguage = Exclude<DemoLanguage, "de">;

/** What the layer in `dir` has in `language`, beside the German files. */
export const translationsIn = (dir: string, language: OtherDemoLanguage) =>
  join(resolve(dir), "translations", language);

/**
 * The languages the demo company in `dir` can be loaded in: German, and each whose `todo.json` names no open piece. A layer of somebody's own (`C4V_DEMO_DIR`) without translations has German only.
 * German depends on no file of another language: one that cannot be read goes to `unreadable`, and that language is not offered.
 */
export async function demoLanguages(
  dir: string,
  unreadable: (error: unknown) => void = () => {},
): Promise<DemoLanguage[]> {
  const languages: DemoLanguage[] = [];
  for (const language of DEMO_LANGUAGES) {
    if (language === "de" || (await isComplete(dir, language, unreadable)))
      languages.push(language);
  }
  return languages;
}

async function isComplete(
  dir: string,
  language: OtherDemoLanguage,
  unreadable: (error: unknown) => void,
): Promise<boolean> {
  try {
    const todo = await readFile(join(translationsIn(dir, language), "todo.json"), "utf8");
    return z.array(z.string()).parse(JSON.parse(todo)).length === 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") unreadable(error);
    return false;
  }
}

/** The pictures and knowledge sources that the German demo company has and the one in `language` has not, by file name below the layer. */
export async function missingFiles(dir: string, language: OtherDemoLanguage): Promise<string[]> {
  const namesIn = (folder: string) => readdir(folder).catch(() => []);
  const missing: string[] = [];
  for (const [folder, ending] of [
    ["pictures", ".png"],
    ["knowledge", ".json"],
  ] as const) {
    const there = new Set(await namesIn(join(translationsIn(dir, language), folder)));
    const german = (await namesIn(join(resolve(dir), folder))).filter((name) =>
      name.endsWith(ending),
    );
    missing.push(...german.filter((name) => !there.has(name)).map((name) => `${folder}/${name}`));
  }
  return missing.sort();
}

const Texts = z.record(z.string().min(1), z.string().min(1));
const Kept = z.array(z.string().min(1));
/** The hash of the German file each translated document was made from. */
const Documents = z.record(z.string().min(1), z.string().regex(/^[0-9a-f]{64}$/));

/** Files of the folder that are no list of texts. */
const OTHERS: ReadonlySet<string> = new Set([
  ...["comments.json", "documents.json", "kept.json", "todo.json"],
]);

export interface DemoTranslation {
  readonly language: OtherDemoLanguage;
  /** By the German text, or `<text> @<file>` for one file only, each with the list it stands in. */
  readonly texts: ReadonlyMap<string, { readonly text: string; readonly list: string }>;
  /** What stays as it is, because it is no word of a language. */
  readonly kept: ReadonlySet<string>;
  readonly documents: ReadonlyMap<string, { readonly text: string; readonly of: string }>;
  /** Comments of the `.c4v` files, line by line. Most are English in the German demo company as well, so one without an entry is not missing. */
  readonly comments: ReadonlyMap<string, string>;
}

/**
 * The lists of `language` in `translations/<language>` of the layer; `null` when the layer has none, as one of somebody's own.
 *
 * @throws Error for a broken list, or a German text that stands in two of them
 */
export async function readDemoTranslation(
  dir: string,
  language: OtherDemoLanguage,
): Promise<DemoTranslation | null> {
  const folder = translationsIn(dir, language);
  const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (names === null) return null;
  const read = async (name: string): Promise<unknown> =>
    names.includes(name) ? JSON.parse(await readFile(join(folder, name), "utf8")) : undefined;
  const texts = new Map<string, { text: string; list: string }>();
  const kept = new Set(Kept.parse((await read("kept.json")) ?? []));
  for (const list of names.filter((name) => name.endsWith(".json") && !OTHERS.has(name)).sort()) {
    for (const [german, text] of Object.entries(Texts.parse(await read(list)))) {
      const other = kept.has(german) ? "kept.json" : texts.get(german)?.list;
      if (other !== undefined) throw new Error(`"${german}" stands in ${other} and in ${list}`);
      texts.set(german, { text, list });
    }
  }
  const documents = new Map<string, { text: string; of: string }>();
  for (const [path, of] of Object.entries(Documents.parse((await read("documents.json")) ?? {})))
    documents.set(path, { of, text: await readFile(join(folder, "documents", path), "utf8") });
  const comments = new Map(Object.entries(Texts.parse((await read("comments.json")) ?? {})));
  return { language, texts, kept, documents, comments };
}
