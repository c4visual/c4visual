import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setImmediate } from "node:timers/promises";
import { WORKSPACE_CONFIG_FILE } from "@c4visual/engine/classify";
import { isDocumentPath } from "@c4visual/model";
import type { FileSet } from "@c4visual/workspace";
import { z } from "zod";
import type { DemoStep } from "./demo-layer.ts";

// The demo company in another language (#1027): the German one is the source, and its finished files, patches included, get other texts when the layer is read. A text is addressed by its
// German words, so a changed one is noticed because the list does not have it any more. `examples/demo-company-layer/README.md` says how the lists are written.

export const DEMO_LANGUAGES = ["de", "en"] as const;
export type DemoLanguage = (typeof DEMO_LANGUAGES)[number];

const Texts = z.record(z.string().min(1), z.string().min(1));
const Kept = z.array(z.string().min(1));
/** The hash of the German file each translated document was made from. */
const Documents = z.record(z.string().min(1), z.string().regex(/^[0-9a-f]{64}$/));

/** Files of the folder that are no list of texts. */
const OTHERS: ReadonlySet<string> = new Set([
  ...["comments.json", "documents.json", "kept.json", "todo.json"],
]);

export interface DemoTranslation {
  readonly language: DemoLanguage;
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
  language: Exclude<DemoLanguage, "de">,
): Promise<DemoTranslation | null> {
  const folder = join(resolve(dir), "translations", language);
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

export const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");

/** The pieces the lists are written in, told by where a text stands. */
export type DemoPiece = "catalog" | "departments" | "drawings" | "documents" | "layer";

const pieceOf = (path: string): DemoPiece => {
  if (path.endsWith(".bpmn")) return "drawings";
  return path.startsWith("catalog/") ? "catalog" : "departments";
};

/** A German text without another one. `changed`: a document that is translated, but from another German text. */
export interface MissingText {
  readonly text: string;
  readonly file: string;
  readonly piece: DemoPiece;
  readonly changed?: true;
}

export interface TranslatedDemo {
  readonly steps: readonly DemoStep[];
  /** What stayed German for want of a translation, each once. */
  readonly missing: readonly MissingText[];
  /** Entries that no text needs. */
  readonly unused: readonly { readonly text: string; readonly list: string }[];
}

const hasLetter = /\p{L}/u;

/**
 * The steps of the German layer with the texts of `translation`: the same files, ids and links. What has no translation stays German and is named. The parser is loaded here and not before,
 * since only a load in another language needs it, and requests get their turn between two files.
 */
export async function translateDemo(
  steps: readonly DemoStep[],
  translation: DemoTranslation,
): Promise<TranslatedDemo> {
  const { exchangeTexts } = await import("@c4visual/engine");
  const missing = new Map<string, MissingText>();
  const used = new Set<string>();
  const exchange = (text: string, file: string, piece = pieceOf(file)): string => {
    if (!hasLetter.test(text)) return text;
    // One word may need another one in one file only: "Wareneingang" is a record, and a role in the warehouse.
    const id = translation.texts.has(`${text} @${file}`) ? `${text} @${file}` : text;
    used.add(id);
    if (translation.kept.has(text)) return text;
    const known = translation.texts.get(id);
    if (known !== undefined) return known.text;
    if (!missing.has(text)) missing.set(text, { text, file, piece });
    return text;
  };
  const commentsUsed = new Set<string>();
  const exchangeIn = (text: string, file: string, place: string) => {
    if (place !== "comment") return exchange(text, file);
    commentsUsed.add(text);
    return translation.comments.get(text);
  };
  const documentOf = (path: string, text: string) => {
    const known = translation.documents.get(path);
    used.add(path);
    if (known?.of === hashOf(text)) return known.text;
    const changed = known === undefined ? {} : { changed: true as const };
    missing.set(path, { text: path, file: path, piece: "documents", ...changed });
    return text;
  };
  /** Most files are the same in every step. */
  const done = new Map<string, string>();
  const filesOf = async (files: FileSet): Promise<FileSet> => {
    const all = new Map<string, string>();
    for (const [path, text] of files) {
      const id = `${path}\n${text}`;
      let next = done.get(id);
      if (next === undefined) {
        if (isDocumentPath(path)) next = documentOf(path, text);
        else if (path === WORKSPACE_CONFIG_FILE) next = configOf(text, translation.language);
        else next = exchangeTexts(new Map([[path, text]]), exchangeIn).get(path) ?? text;
        done.set(id, next);
        await setImmediate();
      }
      all.set(path, next);
    }
    return all;
  };
  const other = (text: string) => exchange(text, "demo.json", "layer");
  const translated: DemoStep[] = [];
  for (const step of steps) {
    if (step.kind === "commit")
      translated.push({
        ...step,
        message: other(step.message),
        files: await filesOf(step.files),
      });
    else if (step.kind === "scenario" || step.note === undefined) translated.push(step);
    else translated.push({ ...step, note: other(step.note) });
  }
  const unused = [
    ...[...translation.texts].map(([text, { list }]) => ({ text, list })),
    ...[...translation.kept].map((text) => ({ text, list: "kept.json" })),
    ...[...translation.documents.keys()].map((text) => ({ text, list: "documents.json" })),
  ]
    .filter(({ text }) => !used.has(text))
    .concat(
      [...translation.comments.keys()]
        .filter((text) => !commentsUsed.has(text))
        .map((text) => ({ text, list: "comments.json" })),
    );
  return { steps: translated, missing: [...missing.values()], unused };
}

/** The workspace speaks the language of its texts (`defaultLocale`, ADR-0011). */
function configOf(text: string, language: DemoLanguage): string {
  const next = text.replace(/("defaultLocale"\s*:\s*)"de"/, `$1"${language}"`);
  if (next === text) throw new Error("The demo company does not say that it is German");
  return next;
}
