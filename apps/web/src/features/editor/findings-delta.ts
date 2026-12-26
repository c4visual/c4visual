/**
 * The rows of the editor's diagnostics panel (Editor designs, "Diagnosen"; editor-live-preview).
 * Pure: the findings delta of the working copy against the loaded commit, the working copy's
 * findings, and where a click on a row's location goes.
 */
import type { Diagnostic, DiagnosticsDelta } from "@c4visual/model";
import { errorsFirst } from "../diagnostics/errors-first";
import { type EditorRange, editorRangeOf } from "./editor-search";
import { hasFile, type WorkingCopyStore } from "./working-copy-store";

/** "Änderungen" (the delta, the default) or "Alle" (every finding of the working copy). */
export type FindingsMode = "changes" | "all";

/** `introduced` gets the "neu" chip, `resolved` the "behoben" chip, `unchanged` none. */
export type FindingState = "introduced" | "resolved" | "unchanged";

export interface FindingRow {
  readonly diagnostic: Diagnostic;
  readonly state: FindingState;
  /**
   * The file a click opens and the range it selects there; absent for a finding without a place
   * or a gone file.
   */
  readonly open?: { readonly path: string } & EditorRange;
}

/**
 * Where a finding is in the working copy: its file and its range (1-based). A fixed
 * finding names a file of the loaded commit; a moved file is opened at its new path, a deleted
 * one not at all.
 */
export function findingPlace(
  diagnostic: Diagnostic,
  state: FindingState,
  store: WorkingCopyStore,
): FindingRow["open"] {
  const source = diagnostic.source;
  if (source === undefined) return undefined;
  const path =
    state === "resolved" && Object.hasOwn(store.moves, source.file)
      ? (store.moves[source.file] ?? source.file)
      : source.file;
  if (!hasFile(store, path)) return undefined;
  return { path, ...editorRangeOf(source) };
}

/**
 * The panel's rows. "Änderungen": the new findings, errors first (`errorsFirst`), then the fixed ones. "Alle": every finding of the working copy in its order, the new ones marked.
 */
export function findingRows(
  delta: DiagnosticsDelta,
  current: readonly Diagnostic[],
  mode: FindingsMode,
  store: WorkingCopyStore,
): FindingRow[] {
  const row = (diagnostic: Diagnostic, state: FindingState): FindingRow => {
    const open = findingPlace(diagnostic, state, store);
    return open === undefined ? { diagnostic, state } : { diagnostic, state, open };
  };
  if (mode === "changes") {
    return [
      ...errorsFirst(delta.introduced).map((diagnostic) => row(diagnostic, "introduced")),
      ...delta.resolved.map((diagnostic) => row(diagnostic, "resolved")),
    ];
  }
  const introduced = new Set(delta.introduced);
  return current.map((diagnostic) =>
    row(diagnostic, introduced.has(diagnostic) ? "introduced" : "unchanged"),
  );
}

/** The header's chips: new errors, new findings, fixed findings. */
export function deltaCounts(delta: DiagnosticsDelta): {
  readonly errors: number;
  readonly introduced: number;
  readonly resolved: number;
} {
  return {
    errors: delta.introduced.filter((diagnostic) => diagnostic.severity === "error").length,
    introduced: delta.introduced.length,
    resolved: delta.resolved.length,
  };
}
