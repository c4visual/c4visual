import type { FileChangesLimits, FileChangesProblem } from "./changes";
import type { RouteDescriptor } from "./descriptor";
import { ROUTES } from "./routes";

// The file entries a write request carries, counted before its schemas run (ADR-0021: the
// configured `maxFiles` is a size limit, 413 `payload_too_large`, never `bad_request`).

/** `object[key]` when `object` is an object, else `undefined`. */
function at(object: unknown, key: string): unknown {
  return typeof object === "object" && object !== null ? Reflect.get(object, key) : undefined;
}

/** Length of `value` when it is an array, else 0. */
function lengthOf(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

/** Entries of a change set as `checkFileChanges` counts them: upserts plus deletes. */
function changeSetEntries(changes: unknown): number {
  return lengthOf(at(changes, "upsert")) + lengthOf(at(changes, "delete"));
}

/**
 * `changes` of a change-set body (`source` left out or `"changes"`), or `extraChanges` of an
 * operations body (`source: "operations"`). Another `source` is no body type of the route: it
 * counts nothing, so the schema refuses it as `bad_request` before any size limit applies.
 */
function changesOrExtraChanges(body: unknown): number {
  const source = at(body, "source");
  if (source === "operations") return changeSetEntries(at(body, "extraChanges"));
  if (source === undefined || source === "changes") return changeSetEntries(at(body, "changes"));
  return 0;
}

function extraChanges(body: unknown): number {
  return changeSetEntries(at(body, "extraChanges"));
}

/** What a route's file list is called in its `payload_too_large` message. */
type FileListKind = "change set" | "upload";

/**
 * The routes whose body carries a file list, each with the entries its schema takes: exactly the
 * lists that schema defines for the body's type (`source`, `kind`), so a key the schema does not
 * know never counts. Read from the lists' lengths alone, never an entry.
 */
const FILE_LISTS = new Map<RouteDescriptor, [FileListKind, (body: unknown) => number]>([
  [ROUTES.commitChanges, ["change set", (body) => changeSetEntries(at(body, "changes"))]],
  [ROUTES.createProposal, ["change set", changesOrExtraChanges]],
  [ROUTES.createAndMergeProposal, ["change set", changesOrExtraChanges]],
  [ROUTES.commitToProposal, ["change set", changesOrExtraChanges]],
  [ROUTES.previewEdits, ["change set", extraChanges]],
  [ROUTES.commitEdits, ["change set", extraChanges]],
  [
    ROUTES.stageUpload,
    ["upload", (body) => (at(body, "kind") === "files" ? lengthOf(at(body, "files")) : 0)],
  ],
]);

/** Whether a route's body carries a file list that {@link fileListsTooLarge} counts. */
export function hasFileLists(route: RouteDescriptor): boolean {
  return FILE_LISTS.has(route);
}

/**
 * `payload_too_large` (`maxFiles`, `PayloadTooLargeDetails` with the server's `limits`) when the
 * body of `route` carries more file entries than `limits.maxFiles`: upserts plus deletes of the
 * change set the body's type takes, or an upload's files, as `checkFileChanges` and the upload
 * count them. The server checks it before `parseRequest`, so a size limit is never `bad_request`,
 * also past the schemas' `FILE_CHANGES_MAX` or the value budget; a set within the limit goes
 * through the schemas as before. `undefined` for a route without file lists.
 */
export function fileListsTooLarge(
  route: RouteDescriptor,
  body: unknown,
  limits: FileChangesLimits,
): FileChangesProblem | undefined {
  const list = FILE_LISTS.get(route);
  if (list === undefined) return undefined;
  const [kind, entries] = list;
  if (entries(body) <= limits.maxFiles) return undefined;
  const message =
    kind === "upload"
      ? `The upload exceeds ${limits.maxFiles} files`
      : `The change set exceeds ${limits.maxFiles} files`;
  return {
    code: "payload_too_large",
    message,
    details: { limit: "maxFiles", maxBytes: limits.maxBytes, maxFiles: limits.maxFiles },
  };
}
