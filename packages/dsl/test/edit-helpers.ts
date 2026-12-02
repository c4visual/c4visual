// The round-trip harness for edit plans (ADR-0007): every primitive test and every operation
// test runs its plan through `roundTrip`.

import { diagnosticsDelta, type RenamedKeys } from "@c4visual/model";
import { expect } from "vitest";
import {
  applyWorkspaceEdit,
  type Diagnostic,
  type LinkedWorkspace,
  linkWorkspace,
  type TextEdit,
  type WorkspaceEdit,
} from "../src/index.js";

/** A synchronous plan: an operation planner's (`planOperation` is synchronous). */
export type SyncPlan = (linked: LinkedWorkspace) => WorkspaceEdit;

/** A plan under test: the linked workspace in, a `WorkspaceEdit` out (async for a rename). */
export type Plan = (linked: LinkedWorkspace) => WorkspaceEdit | Promise<WorkspaceEdit>;

export interface RoundTripOptions {
  /**
   * Plan again on the result and expect no change (default `true`): planners are written so that
   * running them twice is the same as running them once.
   */
  readonly idempotent?: boolean;
  /**
   * The link of `files`, when the test has it already (the example, linked once per file): spares
   * linking the input again. Planners only read a linked workspace.
   */
  readonly linked?: LinkedWorkspace;
}

export interface RoundTrip {
  /** The planned edit. */
  readonly edit: WorkspaceEdit;
  /** The files after the edit, by path. */
  readonly files: Readonly<Record<string, string>>;
  /** The files after the edit, linked. */
  readonly linked: LinkedWorkspace;
}

/**
 * Links `files` (unless `options.linked` is their link), plans, applies the plan and checks it:
 * 1. the result links without a SYN or REF finding that the input does not have (ranges ignored),
 * 2. text outside the edit ranges is byte-identical, files the plan does not name are unchanged,
 * 3. planning again on the result changes nothing (unless `idempotent: false`).
 */
export async function roundTrip(
  files: Readonly<Record<string, string>>,
  plan: Plan,
  options: RoundTripOptions = {},
): Promise<RoundTrip> {
  const before = options.linked ?? (await linkWorkspace(Object.entries(files)));
  const edit = await plan(before);
  const after = Object.fromEntries(applyWorkspaceEdit(Object.entries(files), edit));
  const linked = await linkWorkspace(Object.entries(after));

  expect(
    newFindings(before.diagnostics, linked.diagnostics, edit.renamedKeys),
    "new SYN/REF findings",
  ).toEqual([]);

  const named = new Set([
    ...edit.files.map(({ file }) => file),
    ...edit.creates.map(({ file }) => file),
    ...edit.deletes,
  ]);
  for (const [file, text] of Object.entries(files)) {
    if (!named.has(file)) expect(after[file], `${file} is not part of the plan`).toBe(text);
  }
  for (const { file, edits } of edit.files) {
    expectUnchangedOutside(files[file] ?? "", after[file] ?? "", edits, file);
  }

  if (options.idempotent !== false) {
    const again = Object.fromEntries(applyWorkspaceEdit(Object.entries(after), await plan(linked)));
    expect(again, "planning twice changes nothing").toEqual(after);
  }
  return { edit, files: after, linked };
}

/** `roundTrip` on one file; returns its text after the edit. */
export async function roundTripFile(
  file: string,
  text: string,
  plan: Plan,
  options?: RoundTripOptions,
): Promise<string> {
  const result = await roundTrip({ [file]: text }, plan, options);
  return result.files[file] ?? "";
}

/** The parsed file of a linked workspace. */
export function astOf(linked: LinkedWorkspace, file: string): LinkedWorkspace["files"][number] {
  const found = linked.files.find((candidate) => candidate.file === file);
  if (found === undefined) throw new Error(`no file ${file}`);
  return found;
}

/**
 * SYN and REF findings of `after` without a match in `before` (code, file, params), as the "no new
 * errors" gate compares them: `diagnosticsDelta` with the plan's `renamedKeys` (ADR-0021), so a
 * rename's unresolved reference with a renamed prefix (`erp.fehlt` → `sap.fehlt`) and a
 * shifted hint param are no new finding.
 */
function newFindings(
  before: readonly Diagnostic[],
  after: readonly Diagnostic[],
  renamedKeys: RenamedKeys,
): string[] {
  const relevant = (diagnostic: Diagnostic) => /^C4V-(SYN|REF)-/.test(diagnostic.code);
  const { introduced } = diagnosticsDelta(before.filter(relevant), after.filter(relevant), {
    renamedKeys,
  });
  return introduced.map(
    (diagnostic) =>
      `${diagnostic.code} ${diagnostic.source?.file} ${JSON.stringify(diagnostic.params)}`,
  );
}

/**
 * Checks, independently of `applyTextEdits`, that the text between the edits (and before the
 * first and after the last) appears unchanged and in order in the new text.
 */
function expectUnchangedOutside(
  oldText: string,
  newText: string,
  edits: readonly TextEdit[],
  file: string,
): void {
  const lineOffsets = [0];
  for (const match of oldText.matchAll(/\r\n|\n|\r/g)) {
    lineOffsets.push((match.index ?? 0) + match[0].length);
  }
  const offset = ({ line, character }: { line: number; character: number }) =>
    (lineOffsets[line] ?? Number.NaN) + character;
  const ranges = edits
    .map((edit) => ({
      start: offset(edit.range.start),
      end: offset(edit.range.end),
      length: edit.newText.length,
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let oldPosition = 0;
  let newPosition = 0;
  for (const range of ranges) {
    const kept = oldText.slice(oldPosition, range.start);
    expect(newText.slice(newPosition, newPosition + kept.length), `${file} before an edit`).toBe(
      kept,
    );
    newPosition += kept.length + range.length;
    oldPosition = range.end;
  }
  expect(newText.slice(newPosition), `${file} after the last edit`).toBe(
    oldText.slice(oldPosition),
  );
}
