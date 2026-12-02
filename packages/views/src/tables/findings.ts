import type { Diagnostic, DiagnosticCode, ElementKey, Severity } from "@c4visual/model";
import { sortedUnique } from "../compare";
import { maxSeverity } from "../graph-builder";
import type { ViewLabel } from "../types";
import { text } from "./labels";

/** Findings about a row, per severity. */
export interface TableFindingCounts {
  readonly error: number;
  readonly warning: number;
  readonly info: number;
}

/** A row's findings: the counts, the highest severity and the codes (both absent for none). */
export interface TableFindings {
  readonly findings: TableFindingCounts;
  readonly severity?: Severity;
  readonly codes?: readonly DiagnosticCode[];
}

/** The diagnostics of `diagnostics` per target, in their order. */
export function findingsByTarget(
  diagnostics: readonly Diagnostic[],
): ReadonlyMap<ElementKey, readonly Diagnostic[]> {
  const byTarget = new Map<ElementKey, Diagnostic[]>();
  for (const diagnostic of diagnostics) {
    if (diagnostic.target === undefined) continue;
    const list = byTarget.get(diagnostic.target);
    if (list === undefined) byTarget.set(diagnostic.target, [diagnostic]);
    else list.push(diagnostic);
  }
  return byTarget;
}

/** The counts, the highest severity and the sorted codes of some findings. */
export function tableFindings(found: readonly Diagnostic[]): TableFindings {
  const count = (severity: Severity) => found.filter((d) => d.severity === severity).length;
  const counts = { error: count("error"), warning: count("warning"), info: count("info") };
  if (found.length === 0) return { findings: counts };
  return {
    findings: counts,
    severity: maxSeverity(found.map((d) => d.severity)),
    codes: sortedUnique(found.map((d) => d.code)),
  };
}

/** The number of findings as a download cell, empty for none (the page shows the chips). */
export function findingCountLabel(row: TableFindings): ViewLabel {
  const total = row.findings.error + row.findings.warning + row.findings.info;
  return text(total === 0 ? "" : String(total));
}
