// The segments of a dot-path reference (`erp.app.api`): each one names a declaration of its own
// (`erp`, `erp.app`, `erp.app.api`), so navigation works per segment (spec §4).

import {
  type AstNode,
  AstUtils,
  type CstNode,
  CstUtils,
  isLeafCstNode,
  isReference,
  type Reference,
} from "langium";
import * as ast from "./generated/ast.js";
import { pathOwner } from "./names.js";
import type { C4visualScopeProvider } from "./scope-provider.js";

/** One identifier of a reference's dot path. */
export interface PathSegment {
  readonly reference: Reference;
  /** The node that holds the reference (a statement, a relationship, …). */
  readonly container: AstNode;
  /** The container's property that holds the reference (its reference type, spec §4). */
  readonly property: string;
  /** The identifier's CST leaf. */
  readonly leaf: CstNode;
  /** Zero-based position in the path. */
  readonly index: number;
  /** Number of identifiers in the path (1 for a bare name). */
  readonly count: number;
}

/** The path segment of the reference that contains the CST leaf `leaf`, if any. */
export function pathSegmentAt(leaf: CstNode): PathSegment | undefined {
  const container = leaf.astNode;
  for (const { reference, property } of AstUtils.streamReferences(container)) {
    const refNode = reference.$refNode;
    if (!isReference(reference) || refNode === undefined) continue;
    if (leaf.offset < refNode.offset || leaf.end > refNode.end) continue;
    const leaves = segmentLeaves(refNode);
    const index = leaves.findIndex((candidate) => candidate.offset === leaf.offset);
    if (index < 0) return undefined;
    return { reference, container, property, leaf, index, count: leaves.length };
  }
  return undefined;
}

/** Every path segment of every reference in `root`, in source order. */
export function* pathSegments(root: AstNode): Generator<PathSegment> {
  for (const container of AstUtils.streamAst(root)) {
    for (const { reference, property } of AstUtils.streamReferences(container)) {
      const refNode = reference.$refNode;
      if (!isReference(reference) || refNode === undefined) continue;
      const leaves = segmentLeaves(refNode);
      for (const [index, leaf] of leaves.entries()) {
        yield { reference, container, property, leaf, index, count: leaves.length };
      }
    }
  }
}

/**
 * The declaration a segment names. The last segment names the reference's target (of a field
 * path's `<line>.<header>` start the header, the segment before the line). An earlier one
 * names the declaration whose path is the prefix up to that segment: the target's path owners
 * (`pathOwner`), checked by name, and for a department the block a bare reference to its id
 * resolves to (path order, spec §4); without `scopes`, the department block that holds the target.
 * `undefined` if the reference does not resolve.
 */
export function segmentDeclaration(
  segment: PathSegment,
  scopes?: C4visualScopeProvider,
): AstNode | undefined {
  let node = segment.reference.ref;
  let steps = segment.count - 1 - segment.index;
  // A field path's `<line>.<header>` start (spec 1.1) resolves to the line's `partOf` statement:
  // its last segment names the header, the segments before name the line and its path owners.
  if (ast.isHeaderStatement(node)) {
    if (steps === 0) return node.target?.ref;
    node = node.$container;
    steps -= 1;
  }
  for (; steps > 0 && node !== undefined; steps--) {
    node = pathOwner(node);
  }
  if (node === undefined) return undefined;
  if (segment.index === segment.count - 1) return node;
  if (!("name" in node) || node.name !== segment.leaf.text) return undefined;
  if (ast.isDepartment(node) && scopes !== undefined) {
    const description = scopes.globalScope("Department").getElement(node.name);
    return description?.node ?? node;
  }
  return node;
}

/** The identifier leaves of a dot path (`erp`, `app`, `api`), without the dots. */
function segmentLeaves(refNode: CstNode): CstNode[] {
  return CstUtils.streamCst(refNode)
    .filter((node) => isLeafCstNode(node) && !node.hidden && node.text !== ".")
    .toArray();
}
