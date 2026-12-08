// `promoteLocal` (ADR-0022, spec §14 step 6): the review queue's "take into the catalog". A
// department's confirmed `local` element moves, with its parts and comments, into a catalog file;
// only its key and its review status change.

import type { ElementKey, PromoteLocal } from "@c4visual/model";
import { type AstNode, AstUtils, isReference } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import {
  elementKeyOf,
  isIdentifier,
  isKeyedDeclaration,
  type KeyedDeclaration,
  namespaceOf,
  scopingDepartment,
} from "../../names.js";
import { findDeclaration, statementsOf } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { movedDeclaration, movedSpan } from "../move.js";
import { type InsertAnchor, insertStatement, removeNode, replaceValue } from "../primitives.js";
import {
  namedDeclaration,
  namingReferenceText,
  type Promotion,
  promotedKeys,
  referenceText,
} from "../reference-text.js";
import { reservedWords } from "../rename.js";
import { renderSnippet } from "../snippet.js";
import { type Span, sourceTextOf, spanOf } from "../source-text.js";
import { suggestId } from "../suggest-id.js";
import {
  createWorkspaceEdit,
  type FileCreate,
  type FileEdits,
  type TextEdit,
} from "../text-edit.js";
import {
  catalogDeclarationAnchor,
  catalogDeclarationEdits,
  catalogFileFor,
  isCatalogFile,
  type NewCatalogDeclaration,
  takenTopLevelIds,
} from "./catalog-file.js";
import { duplicateLocal, isLocalDeclaration } from "./local-declarations.js";
import { rewriteReferences } from "./rewrite-references.js";

/**
 * Promotes the local element `local` (a `local system`, `interface`, `masterData` or
 * `transactionData` of a department) to the catalog:
 *
 * - The declaration moves with its parts, its own-line comments above it and a trailing comment
 *   (the text `removeNode(…, { leadingComments: true })` removes) into a catalog file, without
 *   `local`, re-indented for the top level (`movedDeclaration`). The file: `file`, else the
 *   catalog file that declares the most top-level elements of the kind (systems; interfaces;
 *   masterData and transactionData), else `DEFAULT_CATALOG_FILES`; a missing file is created.
 *   In an existing file it goes beside its id neighbour among the file's declarations of its
 *   keyword (`catalogDeclarationEdits`: after the greatest smaller id, else before the
 *   smallest), at the end of a file without one.
 * - A system, interface or masterData without `owner` gets `owner <department>`, so the owner the
 *   model defaulted to stays, where the example catalog writes it (`ownerAnchor`).
 * - The id stays (`id` names another one when it is taken in the catalog): the key becomes
 *   `<namespace>:<id>`, and every part's key follows. Every reference to the local or a part is
 *   rewritten to the reference text of its new key (`referenceText` with `promoted`): references
 *   from other departments and the catalog by full path (`einkauf.tabelle` → `tabelle`), while the
 *   department's own bare references (`tabelle`, `tabelle.blatt`) keep their text and resolve
 *   globally. A reference of another namespace than its position accepts that names the local or
 *   a part (C4V-REF-002, another department's `uses einkauf.liste`, a local masterData)
 *   follows in the same way (`namingReferenceText`: `uses liste`): the linker leaves it
 *   unresolved, and kept as written it would name nothing after the move (C4V-REF-001, a new
 *   error for the gate). It stays the C4V-REF-002 it was; `diagnosticsDelta` compares the finding
 *   by the key it names (`named`).
 * - `renamedKeys` holds every key: `element:<department>.x` → `element:x`, parts included.
 *
 * Refusals: `not_found` (`element`; `file` for a path that is no `catalog/**\/*.c4v` file),
 * `not_department_owned` (`element`: no `local` declaration), `duplicate_declaration` (`element`,
 * `file`: the local is declared more than once, C4V-ID-001; `file` holds the second copy, which
 * would keep the department-scoped key), `id_taken` (`id`, `suggestion`, and
 * `element` for the declaration that has it: the key is declared, or a department has the id of a
 * new top-level element or data object, C4V-ID-003), `invalid_id` (`id`, `suggestion`: reserved or malformed id),
 * `depends_on_local` (`element`, `local`: the declaration refers to a department-scoped element
 * that is not part of it, which the catalog must not; also by a reference of the wrong kind whose
 * text names one), `shadowed_reference` (`element`: at a reference no text resolves to the new
 * key, as another department's local of the same id hides it there; or no text names it where a
 * wrong-kind reference stands, as a declaration its position accepts has the new path).
 */
export function planPromoteLocal(
  linked: Pick<LinkedWorkspace, "files">,
  operation: PromoteLocal,
): PlanResult {
  const match = findDeclaration(linked, operation.local);
  if (match === undefined) return editFailure("not_found", { element: operation.local });
  const { file: from, node: local } = match;
  const department = scopingDepartment(local);
  const namespace = namespaceOf(local);
  if (!isLocalDeclaration(local) || department === undefined || namespace === undefined) {
    return editFailure("not_department_owned", { element: operation.local });
  }
  const duplicate = duplicateLocal(linked, operation.local);
  if (duplicate !== undefined) return duplicate;

  const id = operation.id ?? local.name;
  const taken = takenTopLevelIds(linked, namespace);
  if (!isIdentifier(id) || reservedWords().has(id) || taken.has(id)) {
    const holder = taken.get(id);
    return editFailure(!isIdentifier(id) || reservedWords().has(id) ? "invalid_id" : "id_taken", {
      id,
      ...(holder === undefined ? {} : { element: holder }),
      suggestion: suggestId(id, (candidate) => taken.has(candidate)),
    });
  }
  const kind = promotedKind(local);
  const target = operation.file ?? catalogFileFor(linked, kind);
  if (!isCatalogFile(target)) return editFailure("not_found", { file: target });

  const destination = linked.files.find(({ file }) => file === target);
  const promotion: Promotion = {
    declaration: local,
    id,
    place: { file: target, offset: insertionOffset(destination?.ast, { type: local.$type, id }) },
  };
  const keys = promotedKeys(promotion);
  const dependency = localDependency(linked, local, keys);
  if (dependency !== undefined) {
    return editFailure("depends_on_local", { element: operation.local, local: dependency });
  }

  const rewritten = rewriteReferences(linked, {
    targets: keys,
    textAt: (site, key) => namingReferenceText(linked, site, key, { promoted: promotion }),
  });
  if (isEditFailure(rewritten)) return rewritten;
  const owner = ownerEdits(linked, local, department, promotion);
  if (isEditFailure(owner)) return owner;

  // References inside the declaration move with it; the others stay in their files.
  const source = sourceTextOf(local);
  const span = movedSpan(local);
  const inside: TextEdit[] = [];
  const files: FileEdits[] = [];
  for (const { file, edits } of rewritten) {
    const within = (edit: TextEdit) =>
      file === from &&
      isWithin(source.offsetAt(edit.range.start), source.offsetAt(edit.range.end), span);
    inside.push(...edits.filter(within));
    files.push({ file, edits: edits.filter((edit) => !within(edit)) });
  }
  files.push({
    file: from,
    edits: removeNode(local, { leadingComments: true, blankLines: "collapse" }),
  });

  const destinationText = destination === undefined ? undefined : sourceTextOf(destination.ast);
  const unit =
    destinationText !== undefined && /^[ \t]+\S/m.test(destinationText.text)
      ? destinationText.unit
      : source.unit;
  const renamed = id === local.name ? [] : replaceValue(local, "name", id);
  const lines = movedDeclaration(local, [...renamed, ...inside, ...owner], { unit });
  const creates: FileCreate[] = [];
  if (destination === undefined) {
    const text = renderSnippet(lines, { indent: "", unit, eol: source.eol });
    creates.push({ file: target, text: text + source.eol });
  } else {
    files.push({
      file: target,
      edits: catalogDeclarationEdits(destination.ast, { type: local.$type, id }, lines),
    });
  }

  const renamedKeys: Record<ElementKey, ElementKey> = {};
  for (const [node, key] of keys) {
    const old = elementKeyOf(node);
    if (old !== undefined) renamedKeys[old] = key;
  }
  return createWorkspaceEdit({ files, creates, renamedKeys });
}

/**
 * The offset in the catalog file's text where `catalogDeclarationEdits` inserts the declaration,
 * for the resolution order of the promoted declarations (`Promotion.place`): after its
 * anchor's span, before the anchor `before`, at the end of a file without one, 0 in a new file.
 */
function insertionOffset(
  root: ast.SourceFile | undefined,
  declaration: NewCatalogDeclaration,
): number {
  if (root === undefined) return 0;
  const anchor = catalogDeclarationAnchor(root, declaration);
  if (anchor === undefined) return sourceTextOf(root).text.length;
  return "after" in anchor ? spanOf(anchor.after).end : spanOf(anchor.before).start;
}

function promotedKind(local: ast.System | ast.Interface | ast.MasterData | ast.TransactionData) {
  return ast.isSystem(local) ? "system" : ast.isInterface(local) ? "interface" : "data";
}

/**
 * The key of the first department-scoped element (a role, another local or its part) that a
 * reference inside the declaration names, in source order; `undefined` if there is none. A
 * reference names its target, or, of another namespace than its position accepts (C4V-REF-002),
 * the declaration its text names (`namedDeclaration`): in the catalog that text would name
 * nothing.
 */
function localDependency(
  linked: Pick<LinkedWorkspace, "files">,
  local: KeyedDeclaration,
  keys: ReadonlyMap<KeyedDeclaration, ElementKey>,
): ElementKey | undefined {
  for (const node of AstUtils.streamAst(local)) {
    for (const { reference, container } of AstUtils.streamReferences(node)) {
      const target = isReference(reference)
        ? namedDeclaration(linked, reference, container)
        : undefined;
      if (target === undefined || !isKeyedDeclaration(target) || keys.has(target)) continue;
      if (scopingDepartment(target) !== undefined) return elementKeyOf(target);
    }
  }
  return undefined;
}

/**
 * `owner <department>` for a system, interface or masterData without `owner`, at `ownerAnchor`,
 * as the reference text from the catalog.
 */
function ownerEdits(
  linked: Pick<LinkedWorkspace, "files">,
  local: ast.System | ast.Interface | ast.MasterData | ast.TransactionData,
  department: ast.Department,
  promotion: Promotion,
) {
  if (ast.isTransactionData(local)) return [];
  if (statementsOf(local, ast.isOwnerStatement).length > 0) return [];
  const text = referenceText(
    linked,
    { node: local, type: "OrgElement" },
    `org:${department.name}`,
    {
      promoted: promotion,
    },
  );
  if (isEditFailure(text)) return text;
  return insertStatement(local, `owner ${text}`, ownerAnchor(local));
}

/**
 * The statements `owner` follows, per kind, in the statement order of the example catalog
 * (`examples/muster-fertigung/catalog/`): a system's `description`, `category` and
 * `vendor`; an interface's `description`, `protocol`, `format`, `trigger`, `middleware` and
 * `carries`; a masterData's `description` and `key`.
 */
const OWNER_FOLLOWS: Readonly<Record<"system" | "interface" | "data", (node: unknown) => boolean>> =
  {
    system: (node) =>
      ast.isDescriptionStatement(node) ||
      ast.isCategoryStatement(node) ||
      ast.isVendorStatement(node),
    interface: (node) =>
      ast.isDescriptionStatement(node) ||
      ast.isProtocolStatement(node) ||
      ast.isFormatStatement(node) ||
      ast.isTriggerStatement(node) ||
      ast.isMiddlewareStatement(node) ||
      ast.isCarriesStatement(node),
    data: (node) => ast.isDescriptionStatement(node) || ast.isKeyStatement(node),
  };

/**
 * Where `owner` goes (a per-kind anchor): after the last statement of `OWNER_FOLLOWS`, else
 * as the block's first child, so it comes before `level`, `sites`, `tags`, `properties`, groups
 * and parts, as in the catalog.
 */
function ownerAnchor(local: ast.System | ast.Interface | ast.MasterData): InsertAnchor {
  const follows = OWNER_FOLLOWS[promotedKind(local)];
  const last = (local.statements as readonly AstNode[]).filter(follows).at(-1);
  return last === undefined ? "start" : { after: last };
}

function isWithin(start: number, end: number, span: Span): boolean {
  return start >= span.start && end <= span.end;
}
