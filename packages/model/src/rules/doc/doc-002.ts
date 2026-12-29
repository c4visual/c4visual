import { compareDiagnostics } from "../../diagnostic";
import { documentFolder } from "../../document-files";
import { fileFinding, type Rule } from "../rule";
import { namedTexts, textFiles } from "./text-files";

/**
 * C4V-DOC-002 (info): a Markdown file below `departments/<id>/` or `catalog/` that no document names
 * (spec §3, spec 1.6), at the start of the file. One that cannot be read is C4V-DOC-005 only, and one that
 * C4V-DOC-001 suggests for a missing file is not called needless as well. Nothing is said of a folder
 * whose document may have lost its `file` to a syntax error. Needs the workspace's Markdown files
 * (`RuleContext.documents`).
 */
export const doc002: Rule = {
  code: "C4V-DOC-002",
  severity: "info",
  check(model, context) {
    const documents = context?.documents ?? [];
    const named = namedTexts(model, textFiles(documents));
    const lost = [...(context?.documentsWithLostStatements ?? [])].flatMap((key) => {
      const document = model.elements[key];
      const isNameless =
        document?.kind === "document" && document.file === undefined && document.url === undefined;
      return isNameless ? [documentFolder(document)] : [];
    });
    return documents
      .filter(({ path, unreadable }) => unreadable === undefined && !named.has(path))
      .filter(({ path }) => !lost.some((folder) => path.startsWith(folder)))
      .map(({ path }) => fileFinding(doc002, path, { file: path }))
      .sort(compareDiagnostics);
  },
};
