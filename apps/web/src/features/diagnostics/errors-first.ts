import type { Diagnostic } from "@c4visual/model";

/**
 * New findings with the errors first, each group in its order: an error blocks a save or an upload, and the
 * lists that show new findings are cut.
 */
export function errorsFirst(introduced: readonly Diagnostic[]): readonly Diagnostic[] {
  const isError = ({ severity }: Diagnostic) => severity === "error";
  return [
    ...introduced.filter(isError),
    ...introduced.filter((diagnostic) => !isError(diagnostic)),
  ];
}
