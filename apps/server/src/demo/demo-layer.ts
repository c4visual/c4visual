import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  CommitUploadRequest,
  type DemoLanguage,
  RefSlug,
  ScenarioSource,
  SnapshotNote,
  SnapshotSource,
  WritableRef,
} from "@c4visual/api-contract";
import { type FileSet, FolderWorkspace } from "@c4visual/workspace";
import { z } from "zod";
import type { TranslateDemoFunction } from "./demo-exchange.ts";
import { type OtherDemoLanguage, readDemoTranslation } from "./demo-texts.ts";

// The demo layer `examples/demo-company-layer`: a manifest
// (`demo.json`) whose steps build the demo's refs on top of the demo company, and the unified
// diffs its commit steps apply. The format is the layer's README ("The manifest", "The patches");
// `packages/engine/test/demo-layer.ts` reads it the same way for the demo layer's test, and
// `test/demo-patch-reader.test.ts` fails when the two patch readers disagree.

/** A commit step's message: what an upload commit takes (`CommitUploadRequest.message`). */
const CommitMessage = CommitUploadRequest.shape.message.unwrap();

const DemoStep = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("commit"),
    ref: WritableRef,
    patch: z.string().min(1).optional(),
    message: CommitMessage,
  }),
  z.strictObject({
    kind: z.literal("snapshot"),
    name: RefSlug,
    ref: SnapshotSource,
    note: SnapshotNote.optional(),
  }),
  z.strictObject({ kind: z.literal("scenario"), name: RefSlug, from: ScenarioSource }),
]);

/** `demo.json`: the example it builds on (relative to the layer) and the steps, in order. */
export const DemoManifest = z.strictObject({
  example: z.string().min(1),
  steps: z.array(DemoStep).min(1),
});

export type DemoManifest = z.infer<typeof DemoManifest>;

/** A commit step with its files: the example's workspace files and its documents' texts, patched. */
export interface DemoCommit {
  readonly kind: "commit";
  readonly ref: string;
  readonly message: string;
  readonly files: FileSet;
}

/** A snapshot `snapshot/<name>` of the head of `ref`. */
export interface DemoSnapshot {
  readonly kind: "snapshot";
  readonly name: string;
  readonly ref: string;
  readonly note?: string | undefined;
}

/** A scenario `scenario/<name>` started at the head of `from`. */
export interface DemoScenario {
  readonly kind: "scenario";
  readonly name: string;
  readonly from: string;
}

export type DemoStep = DemoCommit | DemoSnapshot | DemoScenario;

/** The demo company in another language than its German source. */
export interface InOtherLanguage {
  readonly language: OtherDemoLanguage;
  /** `CompilePool.translateDemo` on the server. */
  readonly translate: TranslateDemoFunction;
}

/** What the readers of the layer take for `language`: nothing for German, its source. */
export const inLanguage = (
  language: DemoLanguage,
  translate: TranslateDemoFunction,
): InOtherLanguage | undefined => (language === "de" ? undefined : { language, translate });

/** The layer does not have a language, or not completely. Its message says what is missing. */
export class DemoLanguageMissing extends Error {}

/**
 * The demo layer in `dir`, ready to load: the manifest's steps, each commit step with the files
 * it uploads: the example's workspace files (`c4visual.json`, `*.c4v`, `*.bpmn`) and the texts of
 * its documents (`*.md` below `catalog/` and `departments/<id>/`, so its README stays out), with the
 * step's patch applied. Everything is read and checked here, before a loader writes anything.
 *
 * With `other` in that language: there every text has to have a translation: half a demo company in each of two languages would look like a mistake of the model, so it is refused as a whole.
 *
 * @throws DemoLanguageMissing for a language the layer does not have completely
 * @throws Error for a missing or invalid manifest, example or patch (a broken install)
 */
export async function readDemoLayer(
  dir: string,
  other?: InOtherLanguage,
): Promise<readonly DemoStep[]> {
  const german = await readGermanLayer(dir);
  if (other === undefined) return german;
  const { language, translate } = other;
  const translation = await readDemoTranslation(dir, language);
  if (translation === null)
    throw new DemoLanguageMissing(`This demo company has no texts in "${language}"`);
  const { steps, missing } = await translate(german, translation);
  const [first] = missing;
  if (first !== undefined) {
    const more = missing.length > 1 ? `, and ${missing.length - 1} more` : "";
    throw new DemoLanguageMissing(
      `No text in "${language}" for "${first.text}" (${first.file})${more}`,
    );
  }
  return steps;
}

async function readGermanLayer(dir: string): Promise<readonly DemoStep[]> {
  const root = resolve(dir);
  const manifest = DemoManifest.parse(
    JSON.parse(await readFile(resolve(root, "demo.json"), "utf8")),
  );
  const example = await readExample(resolve(root, manifest.example));
  if (example.size === 0) throw new Error(`The demo example ${manifest.example} has no files`);
  const steps: DemoStep[] = [];
  for (const step of manifest.steps) {
    if (step.kind !== "commit") {
      steps.push(step);
      continue;
    }
    const files =
      step.patch === undefined
        ? example
        : applyPatch(example, await readFile(resolve(root, step.patch), "utf8"));
    steps.push({ kind: "commit", ref: step.ref, message: step.message, files });
  }
  return steps;
}

/** The files of the workspace in `dir` that a load commits, sorted by path: also the documents' texts. */
async function readExample(dir: string): Promise<FileSet> {
  const folder = new FolderWorkspace(dir);
  const files = new Map(await folder.readFiles());
  for (const { path } of await folder.listDocuments()) {
    const text = await folder.readDocumentText(path);
    if (text !== undefined) files.set(path, text);
  }
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** One hunk of a unified diff: the lines it expects and the lines it writes instead. */
interface Hunk {
  readonly header: string;
  readonly old: readonly string[];
  readonly new: readonly string[];
}

/** What a patch does to one file: its hunks, and whether it adds the file (then one hunk, all of it new). */
interface PatchedFile {
  readonly added: boolean;
  readonly hunks: readonly Hunk[];
}

/**
 * What a unified diff (`git diff` output) does, by path: changes of existing files (`a/<path>` →
 * `b/<path>`) and new files (`/dev/null` → `b/<path>`), never a deletion or a rename; every file
 * ends with a newline.
 *
 * @throws Error for anything else
 */
export function parsePatch(patch: string): ReadonlyMap<string, PatchedFile> {
  const files = new Map<string, { added: boolean; hunks: Hunk[] }>();
  const lines = patch.split("\n");
  if (lines.at(-1) === "") lines.pop();
  let hunks: Hunk[] | undefined;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] as string;
    if (line.startsWith("diff ")) {
      hunks = undefined;
    } else if (line.startsWith("--- ")) {
      const target = lines[++index] ?? "";
      const from = line.slice(4);
      const to = target.startsWith("+++ ") ? target.slice(4) : undefined;
      const added = from === "/dev/null";
      const path = to?.startsWith("b/") ? to.slice(2) : undefined;
      if (path === undefined || !(added || from === `a/${path}`)) {
        throw new Error(`Only changed and new files are supported: ${line} / ${target}`);
      }
      if (files.has(path)) throw new Error(`${path} appears twice in the patch`);
      hunks = [];
      files.set(path, { added, hunks });
    } else if (line.startsWith("@@ ")) {
      const counts = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
      if (hunks === undefined || counts === null) throw new Error(`Unexpected hunk: ${line}`);
      const old: string[] = [];
      const next: string[] = [];
      while (index + 1 < lines.length && /^[ +-]|^$/.test(lines[index + 1] as string)) {
        const body = lines[++index] as string;
        if (body.startsWith("--- ") && (lines[index + 1] ?? "").startsWith("+++ ")) {
          index--;
          break;
        }
        // An empty line is blank context whose leading space an editor dropped.
        const [mark, text] = body === "" ? [" ", ""] : [body[0], body.slice(1)];
        if (mark !== "+") old.push(text);
        if (mark !== "-") next.push(text);
      }
      if (old.length !== Number(counts[1] ?? 1) || next.length !== Number(counts[2] ?? 1)) {
        throw new Error(`The line counts of "${line}" do not match its lines`);
      }
      hunks.push({ header: line, old, new: next });
    } else if (line.startsWith("\\")) {
      throw new Error(`Every file ends with a newline: ${line}`);
    } else if (hunks !== undefined && hunks.length > 0) {
      throw new Error(`Unexpected line in the patch: ${line}`);
    }
  }
  return files;
}

/**
 * The files with a unified diff applied. Each hunk is found by its lines, not by its line
 * numbers, so an edit elsewhere in the same file does not break it; it must occur exactly once.
 * A new file must not exist yet. No deletions: the upload write path overlays a branch.
 *
 * @throws Error when a hunk's file is missing, its lines occur other than once or a new file exists
 */
export function applyPatch(files: FileSet, patch: string): FileSet {
  const result = new Map(files);
  for (const [path, { added, hunks }] of parsePatch(patch)) {
    const content = result.get(path);
    if (added) {
      if (content !== undefined) throw new Error(`The patch adds ${path}, which exists already`);
      const [hunk] = hunks;
      if (hunk === undefined || hunks.length > 1 || hunk.old.length > 0) {
        throw new Error(`A new file is one hunk of added lines: ${path}`);
      }
      result.set(path, `${hunk.new.join("\n")}\n`);
      continue;
    }
    if (content === undefined) throw new Error(`The patch changes ${path}, which does not exist`);
    let lines = content.split("\n");
    for (const hunk of hunks) {
      const starts = occurrences(lines, hunk.old);
      if (starts.length !== 1) {
        throw new Error(`${path}: "${hunk.header}" matches ${starts.length} times, expected once`);
      }
      const start = starts[0] as number;
      lines = [...lines.slice(0, start), ...hunk.new, ...lines.slice(start + hunk.old.length)];
    }
    result.set(path, lines.join("\n"));
  }
  return result;
}

/** The start indexes of `block` in `lines`. */
function occurrences(lines: readonly string[], block: readonly string[]): number[] {
  const starts: number[] = [];
  for (let start = 0; start + block.length <= lines.length; start++) {
    if (block.every((line, offset) => lines[start + offset] === line)) starts.push(start);
  }
  return starts;
}
