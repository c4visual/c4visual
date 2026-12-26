import {
  type AstNodeDescription,
  type AstNodeDescriptionProvider,
  AstUtils,
  Cancellation,
  interruptAndCheck,
  type LangiumCoreServices,
  type LangiumDocument,
  type LocalSymbols,
  MultiMap,
  type ScopeComputation,
} from "langium";
import * as ast from "./generated/ast.js";
import {
  declarationPath,
  enclosingDepartment,
  isKeyedDeclaration,
  scopingDepartment,
} from "./names.js";

/**
 * An exported symbol: a keyed declaration under its full dot path (`erp.pps`,
 * `vertrieb.innendienst`), plus the department that scopes it, if any.
 */
export interface C4visualDescription extends AstNodeDescription {
  /**
   * Id of the department block that scopes the declaration (roles, documents, `local` declarations
   * and their parts). Inside that department the declaration is also visible by its path relative to the
   * department (`innendienst`, `lieferantenbewertung`).
   */
  readonly department?: string;
  /**
   * Of a process, the id of the department block that declares it: a document's `describes` sees only
   * the processes of its own department (spec 1.6).
   */
  readonly processOf?: string;
}

/** `isLocalDeclaration` of an exported symbol: a `local` declaration of a department or a part of one. */
export function isLocalDescription(description: AstNodeDescription): boolean {
  return (
    (description as C4visualDescription).department !== undefined &&
    description.type !== ast.Role.$type &&
    description.type !== ast.Document.$type
  );
}

/**
 * Exports every keyed declaration of a file into the global index under its full dot path
 * (spec §4). The index is shared by all files of a workspace, so references resolve across files.
 * There are no document-local symbols: the scope provider derives the system-relative and
 * department-relative names itself.
 */
export class C4visualScopeComputation implements ScopeComputation {
  readonly #descriptions: AstNodeDescriptionProvider;

  constructor(services: LangiumCoreServices) {
    this.#descriptions = services.workspace.AstNodeDescriptionProvider;
  }

  async collectExportedSymbols(
    document: LangiumDocument,
    cancelToken = Cancellation.CancellationToken.None,
  ): Promise<AstNodeDescription[]> {
    const exports: C4visualDescription[] = [];
    for (const node of AstUtils.streamAllContents(document.parseResult.value)) {
      await interruptAndCheck(cancelToken);
      if (!isKeyedDeclaration(node)) continue;
      const path = declarationPath(node);
      if (path === undefined) continue;
      const description = this.#descriptions.createDescription(node, path, document);
      const department = scopingDepartment(node)?.name;
      const processOf = ast.isProcess(node) ? enclosingDepartment(node)?.name : undefined;
      exports.push({
        ...description,
        ...(department === undefined ? {} : { department }),
        ...(processOf === undefined ? {} : { processOf }),
      });
    }
    return exports;
  }

  async collectLocalSymbols(): Promise<LocalSymbols> {
    return new MultiMap();
  }
}
