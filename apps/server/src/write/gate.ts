import type { CompileErrorsDetails } from "@c4visual/api-contract";
import {
  type Diagnostic,
  type DiagnosticsDelta,
  diagnosticsDelta,
  type MovedPaths,
  type RenamedKeys,
} from "@c4visual/model";
import { ApiProblem } from "../errors.ts";

/** What the gate needs of a compile: its findings (an engine `CompileResult` fits). */
export interface GateInput {
  readonly diagnostics: readonly Diagnostic[];
}

export interface WriteGateOptions {
  /** Keys the change renames (from the planner or the rename refactoring); none by default. */
  readonly renamedKeys?: RenamedKeys | undefined;
  /** Files the change moves (`movedPathsOf`); none by default. */
  readonly movedPaths?: MovedPaths | undefined;
}

/** The "no new errors" verdict on a change. */
export interface WriteGate {
  /** Every finding the change introduces and resolves. */
  readonly delta: DiagnosticsDelta;
  /** The introduced findings of severity `error`, sorted (`compareDiagnostics`). */
  readonly introducedErrors: readonly Diagnostic[];
  /** `true` when the change introduces no error: it may be written. */
  readonly passes: boolean;
}

const NO_FINDINGS: GateInput = { diagnostics: [] };

/**
 * The "no new errors" gate of every write (ADR-0021): compares the staged compile with the base
 * through `diagnosticsDelta` (code, severity, target, params and file; ranges ignored), after
 * mapping the base findings through the change's renamed keys and moved paths. Errors the base
 * already has (inherited) never block, also not on a renamed element or a moved file; a new
 * error does. New warnings and infos never block. `base` `null` is the empty tree.
 *
 * Covers uploads now and every write channel later: editor saves, form commits, proposal
 * create, append and merge, refresh (both heads, `refreshGate` in proposals/refresh.ts), pushes
 * to `main` and `scenario/*`, MCP `propose_change`. No override.
 */
export function writeGate(
  base: GateInput | null,
  staged: GateInput,
  options: WriteGateOptions = {},
): WriteGate {
  const delta = diagnosticsDelta((base ?? NO_FINDINGS).diagnostics, staged.diagnostics, {
    ...(options.renamedKeys === undefined ? {} : { renamedKeys: options.renamedKeys }),
    ...(options.movedPaths === undefined ? {} : { movedPaths: options.movedPaths }),
  });
  const introducedErrors = delta.introduced.filter((finding) => finding.severity === "error");
  return { delta, introducedErrors, passes: introducedErrors.length === 0 };
}

/**
 * Refuses a write the gate does not pass: 422 `compile_errors` with `details.introduced`, the
 * errors the change introduces (`CompileErrorsDetails`).
 *
 * @throws ApiProblem `compile_errors`
 */
export function requireGate(gate: WriteGate): void {
  if (gate.passes) return;
  const details: CompileErrorsDetails = { introduced: [...gate.introducedErrors] };
  const count = gate.introducedErrors.length;
  throw new ApiProblem(
    "compile_errors",
    `The change introduces ${count} error${count === 1 ? "" : "s"}`,
    details,
  );
}
