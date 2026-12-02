// Finding what a plan edits: declarations by element key, their statements and the children of a
// block in source order.

import type { ElementKey } from "@c4visual/model";
import { type AstNode, AstUtils } from "langium";
import type { LinkedWorkspace } from "../link.js";
import { elementKeyOf, type KeyedDeclaration } from "../names.js";
import { spanOf } from "./source-text.js";

/** A declaration and the workspace file that holds it. */
export interface DeclarationMatch<T extends AstNode = KeyedDeclaration> {
  readonly file: string;
  readonly node: T;
}

/**
 * Every declaration with the element key `key`, by file path, then position: one for most keys,
 * every block of a department (its declaration and its contributions, spec §3), and every copy of
 * a duplicated id (C4V-ID-001; the first is the one the merge keeps). Empty if there is none.
 */
export function findDeclarations(
  linked: Pick<LinkedWorkspace, "files">,
  key: ElementKey,
): DeclarationMatch[] {
  const matches: DeclarationMatch[] = [];
  for (const { file, ast } of linked.files) {
    for (const node of declarationsOf(ast).get(key) ?? []) matches.push({ file, node });
  }
  return matches;
}

const declarationIndexes = new WeakMap<AstNode, ReadonlyMap<ElementKey, KeyedDeclaration[]>>();

/**
 * The keyed declarations of one syntax tree by element key, in tree order. Cached per tree: a
 * linked tree never changes (a session replaces the tree of a changed file), so a batch of
 * operations indexes each file once per version, not once per lookup (an import: 500 operations).
 */
function declarationsOf(root: AstNode): ReadonlyMap<ElementKey, KeyedDeclaration[]> {
  const cached = declarationIndexes.get(root);
  if (cached !== undefined) return cached;
  const index = new Map<ElementKey, KeyedDeclaration[]>();
  for (const node of AstUtils.streamAst(root)) {
    const key = elementKeyOf(node);
    if (key === undefined) continue;
    const list = index.get(key);
    if (list === undefined) index.set(key, [node as KeyedDeclaration]);
    else list.push(node as KeyedDeclaration);
  }
  declarationIndexes.set(root, index);
  return index;
}

/** The first declaration with the key (the one the merge keeps), or `undefined`. */
export function findDeclaration(
  linked: Pick<LinkedWorkspace, "files">,
  key: ElementKey,
): DeclarationMatch | undefined {
  return findDeclarations(linked, key)[0];
}

/** The statements of a node that pass `guard`, in source order (repeated ones included). */
export function statementsOf<T extends AstNode>(
  node: AstNode,
  guard: (statement: unknown) => statement is T,
): T[] {
  const statements = (node as { readonly statements?: unknown }).statements;
  return Array.isArray(statements) ? statements.filter(guard) : [];
}

/**
 * The direct children of a node (statements, nested declarations, `local` declarations, steps,
 * a lane's performer), in source order.
 */
export function childrenOf(node: AstNode): AstNode[] {
  return AstUtils.streamContents(node)
    .filter((child) => child.$cstNode !== undefined)
    .toArray()
    .sort((a, b) => spanOf(a).start - spanOf(b).start);
}
