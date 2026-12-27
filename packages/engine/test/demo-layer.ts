import { readdirSync, readFileSync, statSync } from "node:fs";
import type { FileSet } from "@c4visual/model";

// The demo layer `examples/demo-company-layer`: a manifest
// (`demo.json`) whose steps build the demo's refs on top of the demo company, and the unified
// diffs its commit steps apply. Read with `node:fs` (tests only); the format is described in the
// layer's README, which the server's demo loader follows too: its `parsePatch` and
// `applyPatch` are this file's, and `apps/server/test/demo-patch-reader.test.ts` fails when the
// two disagree, so change them together.

/** `examples/demo-company-layer`, the demo layer. */
export const DEMO = new URL("../../../examples/demo-company-layer/", import.meta.url);

/** `examples/demo-company`, the workspace the layer builds on (`demo.json`'s `example`). */
export const DEMO_COMPANY = new URL("../../../examples/demo-company/", import.meta.url);

/** Every file of the demo company (README included), POSIX paths relative to it, in path order. */
export function readDemoCompany(): FileSet {
  const paths = readdirSync(DEMO_COMPANY, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => statSync(new URL(name, DEMO_COMPANY)).isFile())
    .sort();
  return new Map(paths.map((path) => [path, readFileSync(new URL(path, DEMO_COMPANY), "utf8")]));
}

/** A commit onto `ref`: the example with `patch` applied (none: the example as it is). */
export interface DemoCommitStep {
  readonly kind: "commit";
  readonly ref: string;
  readonly patch?: string;
  readonly message: string;
}

/** A snapshot `snapshot/<name>` of the head of `ref`, with an optional tag note. */
export interface DemoSnapshotStep {
  readonly kind: "snapshot";
  readonly name: string;
  readonly ref: string;
  readonly note?: string;
}

/** A scenario `scenario/<name>` started at the head of `from`. */
export interface DemoScenarioStep {
  readonly kind: "scenario";
  readonly name: string;
  readonly from: string;
}

export type DemoStep = DemoCommitStep | DemoSnapshotStep | DemoScenarioStep;

/** `demo.json`: the example it builds on (relative to the layer) and the steps, in order. */
export interface DemoManifest {
  readonly example: string;
  readonly steps: readonly DemoStep[];
}

/** The layer's manifest. */
export function readManifest(): DemoManifest {
  return JSON.parse(demoFile("demo.json")) as DemoManifest;
}

/** The content of a file of the layer. */
export function demoFile(path: string): string {
  return readFileSync(new URL(path, DEMO), "utf8");
}

/** Every file of the layer, as POSIX paths relative to it, sorted. */
export function demoFiles(): readonly string[] {
  return readdirSync(DEMO, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => statSync(new URL(name, DEMO)).isFile())
    .sort();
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

/** What a unified diff does, by path: changes of existing files and new files. */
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

/** The paths whose content differs between two file sets (present in either), sorted. */
export function changedPaths(before: FileSet, after: FileSet): readonly string[] {
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths].filter((path) => before.get(path) !== after.get(path)).sort();
}
