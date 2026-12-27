import {
  type CommitChangesResponse,
  type CommitOrigin,
  checkFileChanges,
  type EditFileChange,
  type FileChanges,
  type FileChangesLimits,
} from "@c4visual/api-contract";
import type { MovedPaths, RenamedKeys } from "@c4visual/model";
import type { Signature } from "@c4visual/workspace";
import { authorizeChange, type Principal, type Transport } from "../auth/permissions.ts";
import { refusalDetails, refusalMessage } from "../auth/refusal-messages.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import { requireGate } from "./gate.ts";
import { requireGenuineRenames } from "./renamed-keys.ts";

export interface CommitChangesDependencies {
  readonly models: ModelService;
  /** The change-set limits: the upload limits (`C4V_UPLOAD_MAX_MB`, `C4V_UPLOAD_MAX_FILES`). */
  readonly limits: FileChangesLimits;
}

export interface CommitChangesInput {
  /** The caller, built for {@link COMMIT_TRANSPORT} (`principalOf` on the route). */
  readonly principal: Principal;
  /** `main` or `scenario/<slug>` (the route's `WritableRef`). */
  readonly ref: string;
  /** The commit the client loaded; `null`: the first save onto a `main` that does not exist. */
  readonly expectedParent: string | null;
  readonly changes: FileChanges;
  readonly origin: CommitOrigin;
  readonly renamedKeys?: RenamedKeys | undefined;
  /** The client's recorded moves (`CommitChangesRequest.movedPaths`). */
  readonly movedPaths?: MovedPaths | undefined;
  readonly message?: string | undefined;
  readonly author: Signature;
}

/** `commitChanges` is a REST endpoint; git pushes reach the same rules over `git`. */
export const COMMIT_TRANSPORT: Transport = "rest";

type CommittedFile = CommitChangesResponse["files"][number];

function byPath(a: { readonly path: string }, b: { readonly path: string }): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

/**
 * `authorizeChange` of a change set's commit onto `ref` over REST, or 403 `forbidden` with
 * `details.reason` (and the missing `scope` for `token-scope`), its message naming the reason
 * (`refusalMessage`).
 */
export function authorizeCommit(
  principal: Principal,
  ref: string,
  changes: Pick<FileChanges, "upsert" | "delete">,
): void {
  const verdict = authorizeChange(principal, {
    action: "commit",
    target: ref,
    paths: [...changes.upsert.map((file) => file.path), ...changes.delete],
    transport: COMMIT_TRANSPORT,
  });
  if (!verdict.allowed) {
    throw new ApiProblem(
      "forbidden",
      refusalMessage(verdict.reason, "change set", { action: "commit", target: ref }),
      refusalDetails(verdict.reason, "commit"),
    );
  }
}

/**
 * Commits a change set from the DSL editor, the BPMN modeler or the writing page of documents onto `main` or a scenario
 * (ADR-0021, overview §7 "Edit"). Stateless: everything is checked again here.
 *
 * 1. `checkFileChanges` with the configured limits: 422 `invalid_changes`, 413
 *    `payload_too_large`.
 * 2. `authorizeChange` (`commit` onto `ref` over REST, every upserted and deleted path): 403
 *    `forbidden` with `details.reason`. Experts and admins, a token with the `commit` scope.
 * 3. The branch must exist (a missing `main` is the empty tree, saved with `expectedParent:
 *    null`): 404 `ref_not_found`; its head must be `expectedParent`: 409 `ref_changed` with
 *    `details { expected, actual }`. The change is never moved onto a newer head.
 * 4. Lay the change over the head and compile it (`compileOverlay`): a deleted path the head
 *    lacks is `invalid_changes` (`missing-delete`); a `movedPaths` entry that pairs no deleted
 *    path with an upsert of a new path is `invalid_changes` (`invalid-moved-path`); upserts
 *    equal to the head's file are dropped, and a change set left empty is `invalid_changes`
 *    (`no-changes`).
 * 5. `renamedKeys` must be genuine renames of the change (`requireGenuineRenames`): the
 *    old key gone, the new key new, same kind, injective, parts following their owner; else 422
 *    `invalid_changes` (`invalid-renamed-key`, `details { from, to, check }`).
 * 6. The write gate with `renamedKeys` and the moved paths (`movedPathsOf` merged with the
 *    client's `movedPaths`): 422 `compile_errors` with `details.introduced`; inherited errors do
 *    not block, also not on a file moved and edited in one save.
 * 7. One commit by `author` with compare-and-swap on the head (`ref_changed` if it moved
 *    meanwhile), the `C4visual-Origin`, `C4visual-Renamed-Key` and `C4visual-Moved-Path` (one per
 *    entry of `movedPaths`) trailers, the staged compile cached for the new commit, and the
 *    audit port.
 *
 * @throws ApiProblem `invalid_changes`, `payload_too_large`, `forbidden`, `ref_not_found`,
 *   `ref_changed`, `compile_errors`
 */
export async function commitChanges(
  deps: CommitChangesDependencies,
  input: CommitChangesInput,
): Promise<CommitChangesResponse> {
  const { principal, ref, changes } = input;
  const problem = checkFileChanges(changes, deps.limits);
  if (problem !== undefined) throw new ApiProblem(problem.code, problem.message, problem.details);

  authorizeCommit(principal, ref, changes);

  const head = await deps.models.resolve(ref);
  if (head === null && ref !== "main") throw new ApiProblem("ref_not_found", `No branch ${ref}`);
  if (head !== input.expectedParent) throw refChanged(ref, input.expectedParent, head);

  const overlay = await deps.models.compileOverlay(head, changes, {
    renamedKeys: input.renamedKeys,
    movedPaths: input.movedPaths,
  });
  if (overlay === null) throw refChanged(ref, input.expectedParent, null);

  const files: CommittedFile[] = [];
  for (const file of overlay.changes) {
    if (file.change !== "unchanged") files.push({ path: file.path, change: file.change });
  }
  if (files.length === 0) {
    throw new ApiProblem("invalid_changes", "The change set changes nothing", {
      reason: "no-changes",
    });
  }
  requireGenuineRenames(overlay.base, overlay.result, input.renamedKeys);
  requireGate(overlay.gate);

  const written = new Set(files.map((file) => file.path));
  // The texts as compared and compiled: without a leading BOM, LF (`compileOverlay`'s `stored`).
  const effective: FileChanges = {
    upsert: overlay.stored.upsert.filter((file) => written.has(file.path)),
    delete: changes.delete,
  };
  const renamedKeys = input.renamedKeys ?? {};
  const result = await deps.models.commitFiles(
    {
      ref,
      expectedParent: head,
      changes: effective,
      author: input.author,
      message: input.message ?? defaultMessage(ref, input.origin, files),
      compiled: overlay.result,
    },
    {
      origin: input.origin,
      ...(Object.keys(renamedKeys).length === 0 ? {} : { renamedKeys }),
      movedPaths: input.movedPaths,
      actor: {
        userId: principal.userId,
        tokenId: principal.tokenId,
        transport: COMMIT_TRANSPORT,
      },
    },
  );
  if (result.status === "conflict") throw refChanged(ref, result.expected, result.actual);
  return { ref, commit: result.commit, files: files.sort(byPath) };
}

function refChanged(ref: string, expected: string | null, actual: string | null): ApiProblem {
  return new ApiProblem("ref_changed", `${ref} moved since it was loaded; reload and save again`, {
    expected,
    actual,
  });
}

const SAVE_LABEL: Readonly<Record<CommitOrigin, string>> = {
  editor: "Editor save",
  bpmn: "Process editor save",
  form: "Document save",
};

const CHANGE_ORDER: readonly EditFileChange[] = ["added", "modified", "deleted"];

/** `Editor save to main: 1 added, 2 modified, 1 deleted`, then one line per file. */
function defaultMessage(ref: string, origin: CommitOrigin, files: readonly CommittedFile[]) {
  const counts = CHANGE_ORDER.flatMap((change) => {
    const count = files.filter((file) => file.change === change).length;
    return count === 0 ? [] : [`${count} ${change}`];
  });
  const lines = CHANGE_ORDER.flatMap((change) =>
    files
      .filter((file) => file.change === change)
      .sort(byPath)
      .map((file) => `${change}: ${file.path}`),
  );
  return [`${SAVE_LABEL[origin]} to ${ref}: ${counts.join(", ")}`, "", ...lines].join("\n");
}
