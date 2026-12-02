import type { InvalidChangesDetails } from "@c4visual/api-contract";
import { type CompanyModel, type RenamedKeys, renamedKeysProblem } from "@c4visual/model";
import { ApiProblem } from "../errors.ts";

/** What the check needs of a compile: its model (an engine `CompileResult` fits). */
export interface CompiledModel {
  readonly model: CompanyModel;
}

const EMPTY: CompiledModel = { model: { elements: {} } };

/**
 * Refuses a client's `renamedKeys` that are not genuine renames of the change from `base` (`null`:
 * the empty tree) to `staged` (`renamedKeysProblem` of `@c4visual/model`): 422
 * `invalid_changes` `invalid-renamed-key` with the refused pair and the failed check. Runs on
 * client-supplied keys only (`commitChanges`, `createProposal` and `commitToProposal` with a change
 * set), after the overlay compile and before the gate, so a map nobody planned can neither make a
 * new error look inherited nor write a misleading `C4visual-Renamed-Key` trailer. A planner's
 * keys (operations: `promoteLocal`, `mapLocal`, a rename) skip it: `mapLocal` maps onto an
 * existing key.
 *
 * @throws ApiProblem `invalid_changes`
 */
export function requireGenuineRenames(
  base: CompiledModel | null,
  staged: CompiledModel,
  renamedKeys: RenamedKeys | undefined,
): void {
  if (renamedKeys === undefined || Object.keys(renamedKeys).length === 0) return;
  const problem = renamedKeysProblem((base ?? EMPTY).model, staged.model, renamedKeys);
  if (problem === undefined) return;
  const details: InvalidChangesDetails = { reason: "invalid-renamed-key", ...problem };
  throw new ApiProblem(
    "invalid_changes",
    `${problem.from} -> ${problem.to} is no rename of this change (${problem.check})`,
    details,
  );
}
