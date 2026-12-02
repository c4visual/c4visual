import { AstUtils, isReference } from "langium";
import { expect } from "vitest";
import {
  type Diagnostic,
  type LinkedWorkspace,
  linkWorkspace,
  type ParsedFile,
  referenceKey,
} from "../src/index.js";

/** Links the given files (workspace-relative path → content) as one workspace. */
export function link(files: Readonly<Record<string, string>>): Promise<LinkedWorkspace> {
  return linkWorkspace(Object.entries(files));
}

/** Links the files and asserts that they have no diagnostics at all. */
export async function linkClean(files: Readonly<Record<string, string>>): Promise<LinkedWorkspace> {
  const workspace = await link(files);
  expect(workspace.diagnostics).toEqual([]);
  return workspace;
}

export function fileOf(workspace: LinkedWorkspace, file: string): ParsedFile {
  const found = workspace.files.find((candidate) => candidate.file === file);
  if (found === undefined) throw new Error(`no file ${file}`);
  return found;
}

/**
 * The target keys of every reference written as `text` in `file`, in source order (`undefined`
 * for unresolved references).
 */
export function targets(workspace: LinkedWorkspace, file: string, text: string): unknown[] {
  const keys: unknown[] = [];
  for (const node of AstUtils.streamAst(fileOf(workspace, file).ast)) {
    for (const info of AstUtils.streamReferences(node)) {
      const reference = info.reference;
      if (isReference(reference) && reference.$refText === text) {
        keys.push(referenceKey(reference));
      }
    }
  }
  return keys;
}

/** The only target key of the references written as `text` in `file`. */
export function target(workspace: LinkedWorkspace, file: string, text: string): unknown {
  const keys = targets(workspace, file, text);
  expect(keys, `references "${text}" in ${file}`).toHaveLength(1);
  return keys[0];
}

/** Compact form of diagnostics for assertions: code, params, `file:line:character`, target. */
export function summary(diagnostics: readonly Diagnostic[]): unknown[] {
  return diagnostics.map((diagnostic) => ({
    code: diagnostic.code,
    params: diagnostic.params,
    at: `${diagnostic.source.file}:${diagnostic.source.range.start.line}:${diagnostic.source.range.start.character}`,
    ...(diagnostic.target === undefined ? {} : { target: diagnostic.target }),
  }));
}

/** The diagnostics of one code, in compact form. */
export function only(workspace: LinkedWorkspace, code: string): unknown[] {
  return summary(workspace.diagnostics.filter((diagnostic) => diagnostic.code === code));
}
