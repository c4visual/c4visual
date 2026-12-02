import { z } from "zod";
import {
  type ClientOrigin,
  FileChangesShape,
  MovedPathsSchema,
  RenamedKeysSchema,
} from "./changes";
import { EditFileChange } from "./edits";
import { CommitId, SafeRelativePath, WritableRef } from "./primitives";
import { CommitMessage } from "./proposals";

// Direct commits of a change set (ADR-0021 "Saves that send FileChanges"): the DSL editor and the
// BPMN modeler save one `FileChanges` on the commit the client loaded, as one commit by the user
// on `main` or a scenario, compare-and-swap on that commit. Saves to proposal refs go through
// `commitToProposal`; KeyUsers and "Als Vorschlag speichern" through `createProposal`.

/** The origins of `commitChanges`: the DSL editor and the BPMN modeler (process editor). */
export const COMMIT_ORIGINS = ["editor", "bpmn"] as const satisfies readonly ClientOrigin[];

export const CommitOrigin = z.enum(COMMIT_ORIGINS);

export type CommitOrigin = z.infer<typeof CommitOrigin>;

/** Path params of `commitChanges`: the branch the change set is committed to. */
export const CommitTargetParams = z.strictObject({
  ref: WritableRef,
});

export type CommitTargetParams = z.infer<typeof CommitTargetParams>;

/**
 * Body of `commitChanges`. `expectedParent` is the commit the client loaded (`WorkspaceResponse
 * .commit`); `null` only for the first save onto a `main` that does not exist yet. The server
 * writes with compare-and-swap on it and never moves the change onto a newer head
 * (`ref_changed`). It checks `changes` with `checkFileChanges` and its configured limits
 * (`invalid_changes`, 413) and runs the write gate with `renamedKeys` and the moved paths: its own
 * pairing (`movedPathsOf`) merged with the client's recorded `movedPaths`, which must each pair a
 * deleted path with an upsert of a new path (`invalid_changes` `invalid-moved-path`)
 * (`compile_errors`). `message` defaults to one naming the ref and the files.
 */
export const CommitChangesRequest = z.strictObject({
  expectedParent: CommitId.nullable(),
  changes: FileChangesShape,
  message: CommitMessage.optional(),
  renamedKeys: RenamedKeysSchema.optional(),
  movedPaths: MovedPathsSchema.optional(),
  origin: CommitOrigin,
});

export type CommitChangesRequest = z.infer<typeof CommitChangesRequest>;

/** Answer of `commitChanges`: the new commit and what it did to each file. */
export const CommitChangesResponse = z.object({
  ref: WritableRef,
  commit: CommitId,
  /**
   * Every file the commit writes or deletes, sorted by path. Upserts equal to the parent's file
   * are left out (and not committed).
   */
  files: z.array(z.object({ path: SafeRelativePath, change: EditFileChange })),
});

export type CommitChangesResponse = z.infer<typeof CommitChangesResponse>;
