// Worker-only: it needs the parser, which never runs on the server's thread (`model/compile-worker.ts`). The server asks `CompilePool.translateDemo`; the script and the tests call it themselves.
import { createHash } from "node:crypto";
import { exchangeTexts } from "@c4visual/engine";
import { WORKSPACE_CONFIG_FILE } from "@c4visual/engine/classify";
import { isDocumentPath } from "@c4visual/model";
import type { FileSet } from "@c4visual/workspace";
import type { DemoStep } from "./demo-layer.ts";
import type { DemoTranslation, OtherDemoLanguage } from "./demo-texts.ts";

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

export type TranslateDemoFunction = (
  steps: readonly DemoStep[],
  translation: DemoTranslation,
) => Promise<TranslatedDemo>;

/** Words, or a number written the German way ("≤ 1,5 %"): what another language writes otherwise. */
const needsText = /\p{L}|\d,\d|\d %/u;

/**
 * The steps of the German layer with the texts of `translation`: the same files, ids and links. What has no translation stays German and is named.
 */
export const translateDemo: TranslateDemoFunction = async (steps, translation) => {
  const missing = new Map<string, MissingText>();
  const used = new Set<string>();
  const exchange = (text: string, file: string, piece = pieceOf(file)): string => {
    if (!needsText.test(text)) return text;
    // One word may need another one in one file only: "Wareneingang" is a record, and a role in the warehouse.
    const id = translation.texts.has(`${text} @${file}`) ? `${text} @${file}` : text;
    used.add(id);
    const known = translation.texts.get(id);
    if (known !== undefined) return known.text;
    if (translation.kept.has(text)) return text;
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
  const filesOf = (files: FileSet): FileSet => {
    const all = new Map<string, string>();
    for (const [path, text] of files) {
      const id = `${path}\n${text}`;
      let next = done.get(id);
      if (next === undefined) {
        if (isDocumentPath(path)) next = documentOf(path, text);
        else if (path === WORKSPACE_CONFIG_FILE) next = configOf(text, translation.language);
        else next = exchangeTexts(new Map([[path, text]]), exchangeIn).get(path) ?? text;
        done.set(id, next);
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
        files: filesOf(step.files),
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
};

/** The workspace speaks the language of its texts (`defaultLocale`, ADR-0011). */
function configOf(text: string, language: OtherDemoLanguage): string {
  const next = text.replace(/("defaultLocale"\s*:\s*)"de"/, `$1"${language}"`);
  if (next === text) throw new Error("The demo company does not say that it is German");
  return next;
}
