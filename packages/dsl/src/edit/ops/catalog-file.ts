// Where a new catalog declaration goes and which ids it cannot take: shared by `promoteLocal`
// (a local element moves to the catalog) and the catalog operations `addSystem`, `addInterface`,
// `addMasterData`, `addTransactionData` and `addCapability` (ADR-0032, the import), and
// `addSchema` (ADR-0042) and `addValueStream` (ADR-0043).

import { type ElementKey, isSafeWorkspacePath, type Namespace } from "@c4visual/model";
import { type AstNode, AstUtils } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import {
  compareStrings,
  elementKeyOf,
  isIdentifier,
  isKeyedDeclaration,
  namespaceOf,
  pathOwner,
  scopingDepartment,
} from "../../names.js";
import { sourceFileArea } from "../../source-files.js";
import { appendDeclaration, type DeclarationAnchor, insertDeclaration } from "../primitives.js";
import type { Snippet } from "../snippet.js";
import { spanOf } from "../source-text.js";
import type { TextEdit } from "../text-edit.js";

/** The kinds of catalog declarations, as their catalog files group them. */
export type CatalogKind = "system" | "interface" | "data" | "capability" | "valueStream";

/** The catalog file of a kind when no catalog file declares one yet (the example's names). */
export const DEFAULT_CATALOG_FILES: Readonly<Record<CatalogKind, string>> = {
  system: "catalog/systems.c4v",
  interface: "catalog/interfaces.c4v",
  data: "catalog/masterdata.c4v",
  capability: "catalog/capabilities.c4v",
  valueStream: "catalog/value-streams.c4v",
};

/**
 * The catalog file of a kind: the `catalog/**\/*.c4v` file with the most top-level declarations
 * of it (systems; interfaces; masterData and transactionData; top-level capabilities; value streams; ties by
 * path), else
 * `DEFAULT_CATALOG_FILES`.
 */
export function catalogFileFor(linked: Pick<LinkedWorkspace, "files">, kind: CatalogKind): string {
  let best: { file: string; count: number } | undefined;
  const files = [...linked.files].sort((a, b) => compareStrings(a.file, b.file));
  for (const { file, ast: root } of files) {
    if (!isCatalogFile(file)) continue;
    const count = root.declarations.filter((node) => isOfKind(node, kind)).length;
    if (count > 0 && (best === undefined || count > best.count)) best = { file, count };
  }
  return best?.file ?? DEFAULT_CATALOG_FILES[kind];
}

function isOfKind(node: AstNode, kind: CatalogKind): boolean {
  switch (kind) {
    case "system":
      return ast.isSystem(node);
    case "interface":
      return ast.isInterface(node);
    case "data":
      return ast.isMasterData(node) || ast.isTransactionData(node);
    case "capability":
      return ast.isCapability(node);
    case "valueStream":
      return ast.isValueStream(node);
  }
}

/** The declarations a catalog operation adds at the top level of a catalog file. */
export type CatalogDeclaration =
  | ast.System
  | ast.Interface
  | ast.MasterData
  | ast.TransactionData
  | ast.Capability
  | ast.Schema
  | ast.ValueStream;

/** A new top-level catalog declaration: its keyword's type and its id. */
export interface NewCatalogDeclaration {
  readonly type: CatalogDeclaration["$type"];
  readonly id: string;
}

/**
 * Where a new top-level declaration goes among the file's declarations of its keyword (the
 * department rule at the top level): after the one with the greatest
 * smaller id, else before the one with the smallest id; `undefined` when the file declares none
 * (the declaration is appended). Ids compare by UTF-16 code units (`compareStrings`), ties by
 * source position. The file's own order is not read as sorted and nothing is reordered: this
 * only chooses the new declaration's neighbour. `masterData` and `transactionData` are placed
 * each among their own keyword, as the example catalog groups them.
 */
export function catalogDeclarationAnchor(
  root: ast.SourceFile,
  declaration: NewCatalogDeclaration,
): DeclarationAnchor | undefined {
  const sameKind = root.declarations
    .filter(
      (node): node is CatalogDeclaration =>
        node.$type === declaration.type &&
        node.$cstNode !== undefined &&
        typeof (node as { readonly name?: unknown }).name === "string",
    )
    .sort((a, b) => compareStrings(a.name, b.name) || spanOf(a).start - spanOf(b).start);
  const after = sameKind.filter((node) => compareStrings(node.name, declaration.id) < 0).at(-1);
  if (after !== undefined) return { after };
  const before = sameKind[0];
  return before === undefined ? undefined : { before };
}

/**
 * The one insertion that adds the declaration `snippet` to the catalog file `root`: at
 * `catalogDeclarationAnchor` (`insertDeclaration`), else at the end of the file
 * (`appendDeclaration`). The snippet's text is the same either way.
 */
export function catalogDeclarationEdits(
  root: ast.SourceFile,
  declaration: NewCatalogDeclaration,
  snippet: Snippet,
): TextEdit[] {
  const anchor = catalogDeclarationAnchor(root, declaration);
  return anchor === undefined
    ? appendDeclaration(root, snippet)
    : insertDeclaration(anchor, snippet);
}

/** A `catalog/**\/*.c4v` workspace path. */
export function isCatalogFile(file: string): boolean {
  return (
    isSafeWorkspacePath(file) && file.endsWith(".c4v") && sourceFileArea(file).area === "catalog"
  );
}

/**
 * The ids a new top-level declaration of the namespace cannot take, each with the key of the
 * declaration that has it: top-level declarations of the namespace, and for `element` and `data`
 * the departments (C4V-ID-003).
 */
export function takenTopLevelIds(
  linked: Pick<LinkedWorkspace, "files">,
  namespace: Namespace,
): ReadonlyMap<string, ElementKey> {
  const taken = new Map<string, ElementKey>();
  for (const { ast: root } of linked.files) {
    for (const entry of topLevelIdsOf(root)) {
      if (taken.has(entry.id)) continue;
      const guarded = namespace === "element" || namespace === "data";
      if (entry.namespace === namespace || (guarded && entry.department)) {
        taken.set(entry.id, entry.key);
      }
    }
  }
  return taken;
}

/** A top-level declaration's id (or a department's), with its key and namespace. */
interface TopLevelId {
  readonly id: string;
  readonly key: ElementKey;
  /** The namespace of a top-level declaration; `undefined` for a department that is none. */
  readonly namespace: Namespace | undefined;
  readonly department: boolean;
}

const topLevelIndexes = new WeakMap<AstNode, readonly TopLevelId[]>();

/**
 * The ids of one syntax tree that `takenTopLevelIds` reads, in tree order: its top-level
 * declarations and its departments. Cached per tree (a linked tree never changes), so a batch of
 * catalog operations reads each file once per version.
 */
function topLevelIdsOf(root: AstNode): readonly TopLevelId[] {
  const cached = topLevelIndexes.get(root);
  if (cached !== undefined) return cached;
  const entries: TopLevelId[] = [];
  for (const node of AstUtils.streamAst(root)) {
    if (!isKeyedDeclaration(node) || !isIdentifier(node.name)) continue;
    const key = elementKeyOf(node);
    if (key === undefined) continue;
    const topLevel = pathOwner(node) === undefined && scopingDepartment(node) === undefined;
    const department = ast.isDepartment(node);
    if (!topLevel && !department) continue;
    entries.push({
      id: node.name,
      key,
      namespace: topLevel ? namespaceOf(node) : undefined,
      department,
    });
  }
  topLevelIndexes.set(root, entries);
  return entries;
}
