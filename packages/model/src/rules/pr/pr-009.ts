/**
 * C4V-PR-009 (spec §13, §15): a process describes a step id or a lane id more than once. Step ids
 * anchor findings, comments, deep links and edits (invariant 3), so a second `step s1` in the
 * same process makes all of them ambiguous. Reported at every copy after the first, steps and
 * lanes each among themselves: a lane may share its id with no other lane, a step with no other
 * step. `kind` is the DSL keyword of the copy (`step` or `lane`).
 *
 * Not C4V-ID-001: that one is about keyed declarations (params `id`, `file`), and steps and lanes
 * have no key.
 */

import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { type CompanyModel, elementsOfKind } from "../../model";
import { type Provenance, selectionOf } from "../../source";
import type { Process } from "../../types/process";
import type { Rule } from "../rule";

export const pr009: Rule = {
  code: "C4V-PR-009",
  severity: "error",
  check(model: CompanyModel): readonly Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    for (const process of elementsOfKind(model, "process")) {
      diagnostics.push(...repeated(process, "lane", process.lanes));
      diagnostics.push(...repeated(process, "step", process.steps));
    }
    return diagnostics.sort(compareDiagnostics);
  },
};

/** One finding per entry whose id an earlier entry of `entries` already has. */
function repeated(
  process: Process,
  kind: "lane" | "step",
  entries: readonly { readonly id: string; readonly provenance: Provenance }[],
): Diagnostic[] {
  const seen = new Set<string>();
  const diagnostics: Diagnostic[] = [];
  for (const entry of entries) {
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      continue;
    }
    diagnostics.push({
      code: pr009.code,
      severity: pr009.severity,
      params: { process: process.key, kind, id: entry.id },
      target: process.key,
      source: selectionOf(entry.provenance),
    });
  }
  return diagnostics;
}
