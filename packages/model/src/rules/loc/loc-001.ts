import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";
import { declaringDepartment, LOCAL_KINDS } from "./local";

/**
 * C4V-LOC-001 (warning): local element awaiting review, shadow IT (spec §12): a `local system`,
 * `interface`, `masterData` or `transactionData`. It stays a review item until an Expert promotes
 * it to the catalog or maps it to a catalog element. `department` is the declaring department.
 */
export const loc001: Rule = {
  code: "C4V-LOC-001",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, ...LOCAL_KINDS)
      .filter((element) => element.provenance.local)
      .map((element) => {
        const department = declaringDepartment(element);
        return finding(loc001, element, {
          element: element.key,
          ...(department === undefined ? {} : { department }),
        });
      })
      .sort(compareDiagnostics);
  },
};
