import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";
import { fieldsByObject } from "./fields";

/**
 * C4V-MD-008 (info, spec §8, spec 1.1): transaction data has fields, but none of them is a key
 * field (`key` on a field). Without its own key fields the grain is open: which fields identify
 * one record (one invoice, one invoice line) is not said. A line (`partOf`) inherits its header's
 * key, but still needs a key of its own (the position), so an inherited key does not count.
 *
 * Only transaction data with fields is checked: without fields there is nothing to flag, so a
 * workspace that declares no fields gets no finding. One finding per transaction data, at it:
 * `data` is its key.
 */
export const md008: Rule = {
  code: "C4V-MD-008",
  severity: "info",
  check(model) {
    const fields = fieldsByObject(model);
    return elementsOfKind(model, "transactionData")
      .flatMap((data) => {
        const own = fields.get(data.key) ?? [];
        if (own.length === 0 || own.some((field) => field.keyField)) return [];
        return [finding(md008, data, { data: data.key })];
      })
      .sort(compareDiagnostics);
  },
};
