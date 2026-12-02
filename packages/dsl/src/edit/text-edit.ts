// Text edits as the Language Server Protocol defines them, and how a plan bundles them for a
// workspace (ADR-0022): every operation planner returns a `WorkspaceEdit`, every channel applies
// it with `applyTextEdits`.

import type { RenamedKeys } from "@c4visual/model";
import type { SourcePosition, SourceRange } from "../diagnostic.js";
import { compareStrings } from "../names.js";

/**
 * One change of a text, LSP-shaped: replace `range` (zero-based lines, UTF-16 characters, end
 * exclusive) with `newText`. An empty range inserts, an empty `newText` deletes.
 */
export interface TextEdit {
  readonly range: SourceRange;
  readonly newText: string;
}

/** The edits of one existing file (workspace-relative POSIX path). */
export interface FileEdits {
  readonly file: string;
  readonly edits: readonly TextEdit[];
}

/** A file a plan creates, with its whole content. */
export interface FileCreate {
  readonly file: string;
  readonly text: string;
}

/**
 * What a plan does to a workspace: text edits of existing files, new files, deleted files, and
 * the element keys it renames (old → new, e.g. `element:einkauf.x` → `element:x` for a promote).
 * `files`, `creates` and `deletes` are sorted by path and name each path at most once across all
 * three; `createWorkspaceEdit` normalizes them.
 */
export interface WorkspaceEdit {
  readonly files: readonly FileEdits[];
  readonly creates: readonly FileCreate[];
  readonly deletes: readonly string[];
  readonly renamedKeys: RenamedKeys;
}

/** The parts of a `WorkspaceEdit`, in any order, edits of one file possibly split up. */
export interface WorkspaceEditParts {
  readonly files?: Iterable<FileEdits>;
  readonly creates?: Iterable<FileCreate>;
  readonly deletes?: Iterable<string>;
  readonly renamedKeys?: RenamedKeys;
}

/**
 * A normalized `WorkspaceEdit`: edits of the same file are joined (in the given order), files
 * without edits are dropped, everything is sorted by path and `renamedKeys` by old key. Throws if
 * a path is edited, created or deleted twice over (a plan bug).
 */
export function createWorkspaceEdit(parts: WorkspaceEditParts = {}): WorkspaceEdit {
  const edits = new Map<string, TextEdit[]>();
  for (const { file, edits: fileEdits } of parts.files ?? []) {
    if (fileEdits.length === 0) continue;
    const joined = edits.get(file) ?? [];
    joined.push(...fileEdits);
    edits.set(file, joined);
  }
  const creates = [...(parts.creates ?? [])].sort((a, b) => compareStrings(a.file, b.file));
  const deletes = [...(parts.deletes ?? [])].sort(compareStrings);
  const seen = new Set<string>(edits.keys());
  for (const path of [...creates.map(({ file }) => file), ...deletes]) {
    if (seen.has(path)) throw new Error(`workspace edit names ${path} more than once`);
    seen.add(path);
  }
  const renamed = Object.entries(parts.renamedKeys ?? {}).sort(([a], [b]) => compareStrings(a, b));
  return {
    files: [...edits]
      .sort(([a], [b]) => compareStrings(a, b))
      .map(([file, fileEdits]) => ({ file, edits: fileEdits })),
    creates,
    deletes,
    renamedKeys: Object.fromEntries(renamed),
  };
}

/** `true` if the plan changes nothing: no edits, creates, deletes or renamed keys. */
export function isEmptyWorkspaceEdit(edit: WorkspaceEdit): boolean {
  return (
    edit.files.every((file) => file.edits.length === 0) &&
    edit.creates.length === 0 &&
    edit.deletes.length === 0 &&
    Object.keys(edit.renamedKeys).length === 0
  );
}

/**
 * Applies LSP text edits to `text`. The edits may come in any order: they are sorted by range
 * (stable, so inserts at one position keep their order, and an insert comes before a replacement
 * that starts there) and refer to the original text. Line breaks are `\n`, `\r\n` or `\r`, as in
 * LSP. Throws a `RangeError` for a position outside the text (a line past the last one, a
 * character past the line's end) or a range that ends before it starts, and an `Error` if two
 * edits overlap. Text outside the ranges is copied byte for byte.
 */
export function applyTextEdits(text: string, edits: readonly TextEdit[]): string {
  if (edits.length === 0) return text;
  const lines = lineStarts(text);
  const located = edits
    .map((edit, index) => {
      const start = offsetOf(text, lines, edit.range.start);
      const end = offsetOf(text, lines, edit.range.end);
      if (end < start) throw new RangeError(`text edit ${index} ends before it starts`);
      return { start, end, newText: edit.newText };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let result = "";
  let copied = 0;
  for (const edit of located) {
    if (edit.start < copied) throw new Error("overlapping text edits");
    result += text.slice(copied, edit.start) + edit.newText;
    copied = edit.end;
  }
  return result + text.slice(copied);
}

/**
 * Applies a `WorkspaceEdit` to the files of a workspace (path → text) and returns the new files,
 * sorted by path. Throws if an edited or deleted file is missing or a created one exists.
 */
export function applyWorkspaceEdit(
  files: Iterable<readonly [file: string, text: string]>,
  edit: WorkspaceEdit,
): Map<string, string> {
  const result = new Map(files);
  for (const { file, edits } of edit.files) {
    const text = result.get(file);
    if (text === undefined) throw new Error(`no file ${file} to edit`);
    result.set(file, applyTextEdits(text, edits));
  }
  for (const file of edit.deletes) {
    if (!result.delete(file)) throw new Error(`no file ${file} to delete`);
  }
  for (const { file, text } of edit.creates) {
    if (result.has(file)) throw new Error(`file ${file} exists already`);
    result.set(file, text);
  }
  return new Map([...result].sort(([a], [b]) => compareStrings(a, b)));
}

/** Start offsets of every line; line breaks as in LSP (`\r\n`, `\n`, `\r`). */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let offset = 0; offset < text.length; offset++) {
    const char = text[offset];
    if (char === "\r") {
      if (text[offset + 1] === "\n") offset++;
      starts.push(offset + 1);
    } else if (char === "\n") {
      starts.push(offset + 1);
    }
  }
  return starts;
}

/** The offset of a position; `RangeError` outside the text. */
function offsetOf(text: string, starts: readonly number[], position: SourcePosition): number {
  const { line, character } = position;
  const start = starts[line];
  if (!Number.isInteger(line) || !Number.isInteger(character) || start === undefined) {
    throw new RangeError(`no line ${line} in the text`);
  }
  const next = starts[line + 1];
  let end = next ?? text.length;
  if (next !== undefined) end -= text[next - 2] === "\r" && text[next - 1] === "\n" ? 2 : 1;
  if (character < 0 || character > end - start) {
    throw new RangeError(`no character ${character} in line ${line}`);
  }
  return start + character;
}
