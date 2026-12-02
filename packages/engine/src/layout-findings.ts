import { bpmnFilePaths } from "@c4visual/bpmn";
import type { CompanyModel, Diagnostic, SourceLocation } from "@c4visual/model";
import type { FileKind } from "./classify";

/** Diagnostic code for a `.c4v` or `.bpmn` file outside the workspace layout (spec §3, §15). */
export const FILE_OUTSIDE_LAYOUT = "C4V-FILE-006";

/** Diagnostic code for a `.bpmn` file below `departments/<id>/` that no process names (§13, §15). */
export const BPMN_NOT_NAMED = "C4V-PR-008";

/**
 * True for a path `classifyFile` ignores although it is a `.c4v` or `.bpmn` file: one outside
 * `catalog/` and `departments/<id>/` (or a `.bpmn` in `catalog/`). The extensions are compared
 * case-sensitively, as `classifyFile` does: `systems.C4V` is just another ignored file.
 */
export function isOutsideLayout(path: string, kind: FileKind): boolean {
  return kind === "ignored" && (path.endsWith(".c4v") || path.endsWith(".bpmn"));
}

/**
 * The findings about the file set itself, which only the engine sees whole:
 *
 * - C4V-FILE-006 (warning) for each path of `outsideLayout`: the file is ignored, so its
 *   declarations or its diagram are missing from the model.
 * - C4V-PR-008 (info) for each path of `bpmnPaths` (the `.bpmn` files below
 *   `departments/<id>/`) that no process of `model` names in its `bpmn` statement. The file is not
 *   read, so a file that would not parse gets only this finding.
 *
 * Params: `file`. Source: the start of the file, so the finding sits in its folder (department
 * filter) and on its row of the file tree. No `target`: the file is no element.
 */
export function layoutFindings(
  outsideLayout: readonly string[],
  bpmnPaths: Iterable<string>,
  model: CompanyModel,
): Diagnostic[] {
  const named = new Set(bpmnFilePaths(model));
  const findings: Diagnostic[] = outsideLayout.map((file) => ({
    code: FILE_OUTSIDE_LAYOUT,
    severity: "warning",
    params: { file },
    source: startOf(file),
  }));
  for (const file of bpmnPaths) {
    if (named.has(file)) continue;
    findings.push({
      code: BPMN_NOT_NAMED,
      severity: "info",
      params: { file },
      source: startOf(file),
    });
  }
  return findings;
}

function startOf(file: string): SourceLocation {
  return { file, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } };
}
