import { describedTarget } from "../../analysis/documents";
import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { isArchivedProcess } from "../../portfolio";
import { finding, type Rule } from "../rule";

/**
 * C4V-DOC-003 (warning): a document describes an archived process (`lifecycle` `end_of_life`, spec
 * §13, spec 1.6), or a step of one. One finding per document and process, at the document; its
 * `describes` line stays.
 */
export const doc003: Rule = {
  code: "C4V-DOC-003",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "document")
      .flatMap((document) => {
        const archived = document.describes.flatMap((target) => {
          const element = describedTarget(model, document, target);
          return element?.kind === "process" && isArchivedProcess(model, element)
            ? [element.key]
            : [];
        });
        return [...new Set(archived)].map((process) =>
          finding(doc003, document, { document: document.key, process }),
        );
      })
      .sort(compareDiagnostics);
  },
};
