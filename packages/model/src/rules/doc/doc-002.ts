import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { fileFinding, type Rule } from "../rule";

/**
 * C4V-DOC-002 (info): a Markdown file below `departments/<id>/` or `catalog/` that no document names
 * (spec §3, spec 1.6), at the start of the file. One that cannot be read is C4V-DOC-005 only. Needs
 * the workspace's Markdown files (`RuleContext.documents`).
 */
export const doc002: Rule = {
  code: "C4V-DOC-002",
  severity: "info",
  check(model, context) {
    const named = new Set(elementsOfKind(model, "document").map(({ file }) => file));
    return (context?.documents ?? [])
      .filter(({ path, unreadable }) => unreadable === undefined && !named.has(path))
      .map(({ path }) => fileFinding(doc002, path, { file: path }))
      .sort(compareDiagnostics);
  },
};
