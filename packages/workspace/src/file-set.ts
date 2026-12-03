import { WorkspaceError } from "./errors";

/**
 * Workspace files: POSIX path relative to the workspace root → UTF-8 content with LF line endings.
 * Entries are ordered by path. Same shape as `FileSet` in `@c4visual/model` (declared here so this
 * package does not depend on model).
 */
export type FileSet = ReadonlyMap<string, string>;

/** Workspace settings file at the root (language specification §3). */
export const WORKSPACE_CONFIG_FILE = "c4visual.json";

/**
 * True for the files that make up a workspace: `c4visual.json` at the root, `*.c4v` and `*.bpmn`
 * anywhere. Other files (README, images) are ignored in v0. Extensions are case-sensitive.
 */
export function isWorkspaceFile(path: string): boolean {
  return path === WORKSPACE_CONFIG_FILE || path.endsWith(".c4v") || path.endsWith(".bpmn");
}

/** Orders paths by UTF-16 code units: stable across platforms and locales (no `localeCompare`). */
export function comparePaths(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Builds a `FileSet` with entries sorted by path. */
export function toFileSet(entries: Iterable<readonly [string, string]>): FileSet {
  const sorted = [...entries].sort(([a], [b]) => comparePaths(a, b));
  return new Map(sorted);
}

/** Converts CRLF to LF. Workspace text is stored and returned with LF line endings. */
export function toLf(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

/**
 * Workspace text as reads return it ({@link decodeText}): without a leading BOM and with LF line
 * endings. What the app writes, so that a commit's blob, its reads and its compile agree.
 */
export function toStoredText(text: string): string {
  return toLf(text.startsWith("﻿") ? text.slice(1) : text);
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** Decodes UTF-8 (dropping a BOM) and normalizes line endings; invalid UTF-8 is an error. */
export function decodeText(bytes: Uint8Array, path: string): string {
  try {
    return toLf(utf8.decode(bytes));
  } catch (cause) {
    throw new WorkspaceError("invalid-encoding", `${path} is not valid UTF-8`, { path }, { cause });
  }
}
