// F2 rename as a key-aware refactoring (root invariant 3): the language server's rename and
// prepareRename run `renameTargetAt` and `renameDeclaration` on the workspace's documents.
// Langium's DefaultRenameProvider would rewrite whole qualified names (`erp.pps` → `sap`).

import type { RenamedKeys } from "@c4visual/model";
import type { LangiumDocument } from "langium";
import type { RenameProvider } from "langium/lsp";
import {
  isRenameFailure,
  type RenameFailure,
  type RenameTarget,
  renameDeclaration,
  renameTargetAt,
} from "../edit/rename.js";
import type { LinkedWorkspace } from "../link.js";
import { workspaceDocumentUri, workspaceFilePath } from "../workspace-session.js";
import { linkedDocuments } from "./linked-documents.js";
import type { C4visualLspServices } from "./lsp-module.js";

/** A `WorkspaceEdit` of the language server protocol. */
type LspWorkspaceEdit = NonNullable<Awaited<ReturnType<RenameProvider["rename"]>>>;

/** A `Range` of the language server protocol. */
type LspRange = NonNullable<Awaited<ReturnType<RenameProvider["prepareRename"]>>>;

/**
 * The result of a rename: the LSP `WorkspaceEdit` (`changes` by document URI, `c4visual:/<path>`)
 * plus the keys it renames (ADR-0022), which the editor records in its working copy for the save
 * gate. A client that does not know `renamedKeys` ignores it.
 */
export type C4visualRenameEdit = LspWorkspaceEdit & { readonly renamedKeys: RenamedKeys };

/**
 * Builds the error a refused rename or prepareRename throws. The language server answers the
 * request with it: a `ResponseError` (vscode-languageserver) is sent as it is, so the editor's
 * worker passes one with the reason's text in the UI language and the failure as `data`; any
 * other error reaches the client as an internal error with its message.
 */
export type RenameRefusal = (failure: RenameFailure) => Error;

/**
 * A `.c4v` file of the workspace that the host could not read, or `undefined`. Its references are
 * unknown, so while there is one no edit across files is offered: it would leave them behind.
 */
export type UnreadableFile = () => string | undefined;

/** The default refusal: the reason code as message, the failure attached. */
export class RenameRefusedError extends Error {
  readonly failure: RenameFailure;

  constructor(failure: RenameFailure) {
    super(failure.reason);
    this.name = "RenameRefusedError";
    this.failure = failure;
  }
}

/**
 * Rename and prepareRename on every segment of a dot path (spec §4): only the segment under the
 * cursor is renamed, in every file. prepareRename answers the segment's range; both refuse with
 * `refusal(failure)` (steps and lanes, departments, invalid ids, collisions, files with syntax
 * errors, a file `unreadableFile` names), see `RENAME_FAILURE_REASONS`.
 */
export class C4visualRenameProvider implements RenameProvider {
  readonly #services: C4visualLspServices;
  readonly #refusal: RenameRefusal;
  readonly #unreadableFile: UnreadableFile;

  constructor(
    services: C4visualLspServices,
    refusal: RenameRefusal,
    unreadableFile: UnreadableFile = () => undefined,
  ) {
    this.#services = services;
    this.#refusal = refusal;
    this.#unreadableFile = unreadableFile;
  }

  prepareRename(
    document: LangiumDocument,
    params: { readonly position: LspRange["start"] },
  ): LspRange | undefined {
    const file = workspaceFilePath(document.uri);
    if (file === undefined) return undefined;
    return this.#target(this.#linked(), file, params.position).range;
  }

  async rename(
    document: LangiumDocument,
    params: { readonly position: LspRange["start"]; readonly newName: string },
  ): Promise<C4visualRenameEdit | undefined> {
    const file = workspaceFilePath(document.uri);
    if (file === undefined) return undefined;
    const linked = this.#linked();
    const target = this.#target(linked, file, params.position);
    const edit = await renameDeclaration(linked, target.key, params.newName);
    if (isRenameFailure(edit)) throw this.#refusal(edit);
    const changes: NonNullable<LspWorkspaceEdit["changes"]> = {};
    for (const { file: path, edits } of edit.files) {
      changes[workspaceDocumentUri(path).toString()] = edits.map(({ range, newText }) => ({
        range,
        newText,
      }));
    }
    return { changes, renamedKeys: edit.renamedKeys };
  }

  /** What `position` renames; throws the refusal when there is nothing or a file is unreadable. */
  #target(
    linked: Pick<LinkedWorkspace, "files">,
    file: string,
    position: LspRange["start"],
  ): RenameTarget {
    const target = renameTargetAt(linked, file, position);
    if (isRenameFailure(target)) throw this.#refusal(target);
    const unreadable = this.#unreadableFile();
    if (unreadable !== undefined) {
      throw this.#refusal({ reason: "file_unreadable", params: { file: unreadable } });
    }
    return target;
  }

  /** The linked workspace documents (`c4visual:/<path>`) as `renameDeclaration` reads them. */
  #linked(): Pick<LinkedWorkspace, "files"> {
    return linkedDocuments(this.#services);
  }
}
