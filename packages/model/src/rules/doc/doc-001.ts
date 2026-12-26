import { compareDiagnostics } from "../../diagnostic";
import { documentFolder, isDocumentPath } from "../../document-files";
import { elementsOfKind } from "../../model";
import { caseFoldedPath } from "../../paths";
import type { ModelDocument } from "../../types/document";
import { finding, type Rule } from "../rule";

/**
 * C4V-DOC-001 (error): a document without a usable text (spec §13, spec 1.6, ADR-0049 §5), at the
 * document. `textProblem` says why: it has `neither` `file` nor `url`, or `both`, or its `file` is no
 * `.md` file below the document's own folder (`outside`) or does not exist (`missing`). The last two
 * carry the optional param `file`, the workspace path; a missing one also `suggestion` when a file
 * there differs in letter case only, which Windows and macOS do not notice.
 *
 * Whether a file exists is known only with the workspace's Markdown files (`RuleContext.documents`).
 * One that cannot be read exists: C4V-DOC-005 is the only finding about it.
 */
export const doc001: Rule = {
  code: "C4V-DOC-001",
  severity: "error",
  check(model, context) {
    const existing = context?.documents && new Set(context.documents.map(({ path }) => path));
    const foldedPaths = new Map(
      [...(existing ?? [])].map((path) => [caseFoldedPath(path), path] as const),
    );
    const problemOf = (document: ModelDocument): Record<string, string> | undefined => {
      const { file, url } = document;
      if (file === undefined) return url === undefined ? { textProblem: "neither" } : undefined;
      if (url !== undefined) return { textProblem: "both" };
      if (!isDocumentPath(file) || !file.startsWith(documentFolder(document))) {
        return { textProblem: "outside", file };
      }
      if (existing === undefined || existing.has(file)) return undefined;
      const suggestion = foldedPaths.get(caseFoldedPath(file));
      return { textProblem: "missing", file, ...(suggestion === undefined ? {} : { suggestion }) };
    };
    return elementsOfKind(model, "document")
      .flatMap((document) => {
        const problem = problemOf(document);
        return problem === undefined
          ? []
          : [finding(doc001, document, { document: document.key, ...problem })];
      })
      .sort(compareDiagnostics);
  },
};
