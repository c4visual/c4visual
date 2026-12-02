import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-ORG-002 (error): the workspace has no `company`, or more than one (spec §6). `companies` is
 * the number found. Without a company the finding is workspace-level (no target, no source);
 * with several, every company declaration gets one.
 */
export const org002: Rule = {
  code: "C4V-ORG-002",
  severity: "error",
  check(model) {
    const companies = elementsOfKind(model, "company");
    if (companies.length === 1) return [];
    if (companies.length === 0) {
      return [{ code: org002.code, severity: org002.severity, params: { companies: 0 } }];
    }
    return companies
      .map((company) => finding(org002, company, { companies: companies.length }))
      .sort(compareDiagnostics);
  },
};
