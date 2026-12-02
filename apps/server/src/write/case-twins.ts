import type { FileChanges } from "@c4visual/api-contract";
import { type CaseTwin, findCaseTwin } from "@c4visual/model";
import { ApiProblem } from "../errors.ts";

/**
 * The first upserted path of `changes` (in list order) that has a case twin in the tree the
 * change results in, or `undefined`: `base` are the paths of the tree the change is laid
 * over, the deleted paths leave it and the upserted ones join it (`findCaseTwin` of
 * `@c4visual/model`). Two paths that differ only in letter case, in the file name or in a folder,
 * are one file on Windows and macOS: a checkout there keeps one of them. A twin pair the base
 * already has is refused only once a change writes one of the two; deleting or moving one away
 * passes, and so does a rename that changes only the letter case (the old path is deleted).
 *
 * What a pure `checkFileChanges` cannot see (it has no tree; it finds twins among the upserts).
 */
export function caseTwinOf(
  changes: Pick<FileChanges, "upsert" | "delete">,
  base: Iterable<string>,
): CaseTwin | undefined {
  const written = changes.upsert.map((file) => file.path);
  if (written.length === 0) return undefined;
  const tree = new Set(base);
  for (const path of changes.delete) tree.delete(path);
  for (const path of written) tree.add(path);
  return findCaseTwin(written, tree);
}

/**
 * The refusal of a write with a case twin: 422 `invalid_changes` with the reason `unsafe-path`
 * and the written path, as `checkFileChanges` answers for two upserts (no reason of its own, so
 * every client shows it with the text it has for a path that cannot be written).
 */
export function caseTwinProblem(twin: CaseTwin): ApiProblem {
  return new ApiProblem(
    "invalid_changes",
    `Path differs only in letter case from ${twin.twin}: ${twin.path}`,
    { reason: "unsafe-path", path: twin.path, twin: twin.twin },
  );
}
