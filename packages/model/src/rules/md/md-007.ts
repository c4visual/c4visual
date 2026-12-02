import { compareDiagnostics } from "../../diagnostic";
import { type CompanyModel, elementsOfKind } from "../../model";
import type { TransactionData } from "../../types/data";
import { chainCycles, rotation } from "../cycles";
import { finding, type Rule } from "../rule";

/**
 * C4V-MD-007 (error, spec §8, spec 1.1): a cycle in the `partOf` chain of transaction data (a
 * line's header). A header that is, directly or through its headers, a line of itself has no
 * grain: the lines would inherit their own key. Every transaction data on a cycle gets a finding
 * whose `cycle` starts and ends with it (`["data:a", "data:b", "data:a"]`; transaction data that
 * is `partOf` itself gives `["data:a", "data:a"]`), like C4V-ORG-001 for departments. Transaction
 * data that only leads into a cycle is not on it and gets none; a dangling or wrongly typed
 * `partOf` is C4V-REF-001/002, never a cycle.
 *
 * Each `partOf` chain is walked once, with a loop and no recursion (`chainCycles`), so a long chain
 * of headers costs linear time and never depends on the stack size. A cycle is reported by at most
 * `MAX_CYCLE_KEYS` keys (`rotation`), so a long ring of headers costs linear output too.
 */
export const md007: Rule = {
  code: "C4V-MD-007",
  severity: "error",
  check(model) {
    return chainCycles(elementsOfKind(model, "transactionData"), (data) => headerOf(model, data))
      .flatMap((cycle) => {
        const keys = cycle.map(({ key }) => key);
        return cycle.map((member, index) =>
          finding(md007, member, { cycle: rotation(keys, index) }),
        );
      })
      .sort(compareDiagnostics);
  },
};

/** The transaction data `partOf` names, or `undefined` (none, dangling or another kind). */
function headerOf(model: CompanyModel, data: TransactionData): TransactionData | undefined {
  if (data.partOf === undefined) return undefined;
  const header = model.elements[data.partOf];
  return header?.kind === "transactionData" ? header : undefined;
}
