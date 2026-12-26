import { compareDiagnostics } from "../../diagnostic";
import { fileFinding, type Rule } from "../rule";

/**
 * C4V-DOC-005 (warning): a Markdown file below `departments/<id>/` or `catalog/` that cannot be read
 * (spec §3, spec 1.6), at the start of the file and the only finding about it. `unreadable` is the
 * reason of the workspace's list (`DocumentProblem`). The model and every other file are read as usual.
 */
export const doc005: Rule = {
  code: "C4V-DOC-005",
  severity: "warning",
  check(_model, context) {
    return (context?.documents ?? [])
      .flatMap(({ path, unreadable }) =>
        unreadable === undefined ? [] : [fileFinding(doc005, path, { file: path, unreadable })],
      )
      .sort(compareDiagnostics);
  },
};
