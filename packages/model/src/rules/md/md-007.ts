import { compareDiagnostics } from "../../diagnostic";
import type { DataKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import type { TransactionData } from "../../types/data";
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
 * Each `partOf` chain is walked once, with a loop and no recursion, so a long chain of headers
 * costs linear time and never depends on the stack size.
 */
export const md007: Rule = {
  code: "C4V-MD-007",
  severity: "error",
  check(model) {
    return partOfCycles(model)
      .flatMap((cycle) =>
        cycle.map((member, index) =>
          finding(md007, member, {
            cycle: [...cycle.slice(index), ...cycle.slice(0, index + 1)].map(({ key }) => key),
          }),
        ),
      )
      .sort(compareDiagnostics);
  },
};

/**
 * Every `partOf` cycle of the model's transaction data, each once and in chain order. Each element is visited once: a walk follows `partOf` until it reaches an
 * element an earlier walk finished (no new cycle there), the end of the chain, or an element of
 * its own walk (the cycle is the walk from there on).
 */
function partOfCycles(model: CompanyModel): (readonly TransactionData[])[] {
  const finished = new Set<DataKey>();
  const cycles: TransactionData[][] = [];
  for (const start of elementsOfKind(model, "transactionData")) {
    const walk: TransactionData[] = [];
    const onWalk = new Map<DataKey, number>();
    let current: TransactionData | undefined = start;
    while (current !== undefined && !finished.has(current.key)) {
      const seenAt = onWalk.get(current.key);
      if (seenAt !== undefined) {
        cycles.push(walk.slice(seenAt));
        break;
      }
      onWalk.set(current.key, walk.length);
      walk.push(current);
      current = headerOf(model, current);
    }
    for (const visited of walk) finished.add(visited.key);
  }
  return cycles;
}

/** The transaction data `partOf` names, or `undefined` (none, dangling or another kind). */
function headerOf(model: CompanyModel, data: TransactionData): TransactionData | undefined {
  if (data.partOf === undefined) return undefined;
  const header = model.elements[data.partOf];
  return header?.kind === "transactionData" ? header : undefined;
}
