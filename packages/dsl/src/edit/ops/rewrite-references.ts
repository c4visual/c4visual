// Rewriting the references to declarations so they point to other keys: the core of the review
// queue's `mapLocal` and `promoteLocal`. Each reference keeps its place and gets the reference
// text of the new key there; for a map, a list that would then name the key twice drops the extra
// items. A reference of another namespace than its position accepts (C4V-REF-002) that names a
// declaration is rewritten too and stays what it is.

import type { EditFailure, ElementKey } from "@c4visual/model";
import { type AstNode, AstUtils, isReference, type Reference, type ReferenceInfo } from "langium";
import { reflection } from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { elementKeyOf } from "../../names.js";
import { isEditFailure } from "../failure.js";
import { removeListItems, replaceValue } from "../primitives.js";
import { namedDeclaration, type ReferenceSite, type ReferenceType } from "../reference-text.js";
import type { FileEdits, TextEdit } from "../text-edit.js";

/** What `rewriteReferences` rewrites, and to what. */
export interface ReferenceRewrite {
  /**
   * The declarations whose references are rewritten, each with the key its references name
   * afterwards. A reference is one to the declaration it names (`namedDeclaration`): its target,
   * or for one that does not resolve at its position the declaration its text names in any
   * namespace (C4V-REF-002, `uses einkauf.liste`, a masterData).
   */
  readonly targets: ReadonlyMap<AstNode, ElementKey>;
  /** A subtree whose references stay as they are (the declaration the plan deletes). */
  readonly skip?: AstNode;
  /**
   * Keep each new key once per list (`mapLocal`: the local becomes an element that the list may
   * name already); a list item that names the key already is kept. Without it every reference
   * keeps its place (`promoteLocal`: only the key changes).
   */
  readonly onceInLists?: boolean;
  /**
   * The text to write at a reference's site (`namingReferenceText` of `key`: the site's type
   * does not take the key's namespace when the reference is of the wrong kind), or a refusal.
   */
  readonly textAt: (site: Required<ReferenceSite>, key: ElementKey) => string | EditFailure;
}

/**
 * The edits that make every reference to a declaration of `targets` (outside `skip`) a reference
 * to its new key, per file: a reference gets `textAt` of its site (no edit if it reads the same
 * already). With `onceInLists`, a list (`uses`, `consumers`, `carries`, `reads`, `writes`,
 * `via`, …) names the new key once: if an item names it already, every reference to the old
 * declaration goes with its separator; else the first one is rewritten and the others go. Fails
 * with the first refusal of `textAt`, in file and source order. The edits come from the
 * primitives `replaceValue` and `removeListItems`.
 */
export function rewriteReferences(
  linked: Pick<LinkedWorkspace, "files">,
  rewrite: ReferenceRewrite,
): FileEdits[] | EditFailure {
  const files: FileEdits[] = [];
  for (const { file, ast: root } of linked.files) {
    const edits: TextEdit[] = [];
    for (const node of AstUtils.streamAst(root)) {
      if (rewrite.skip !== undefined && isInside(node, rewrite.skip)) continue;
      for (const items of referenceGroups(linked, node)) {
        for (const [from, to] of rewrite.targets) {
          const result = groupEdits(items, from, to, rewrite);
          if (isEditFailure(result)) return result;
          edits.push(...result);
        }
      }
    }
    if (edits.length > 0) files.push({ file, edits });
  }
  return files;
}

/** A resolved-or-not reference with where it sits and the declaration it names. */
interface Item {
  readonly info: ReferenceInfo;
  readonly reference: Reference;
  /** `namedDeclaration`: the target, or what a reference of another namespace names. */
  readonly named: AstNode | undefined;
}

/** The references of a node per property, in source order (one group per list). */
function referenceGroups(linked: Pick<LinkedWorkspace, "files">, node: AstNode): Item[][] {
  const groups = new Map<string, Item[]>();
  for (const info of AstUtils.streamReferences(node)) {
    const reference = info.reference;
    if (!isReference(reference) || reference.$refNode === undefined) continue;
    const item = { info, reference, named: namedDeclaration(linked, reference, info.container) };
    const group = groups.get(info.property);
    if (group === undefined) groups.set(info.property, [item]);
    else group.push(item);
  }
  return [...groups.values()];
}

function groupEdits(
  items: readonly Item[],
  from: AstNode,
  to: ElementKey,
  rewrite: ReferenceRewrite,
): TextEdit[] | EditFailure {
  const mapped = items.filter(({ named }) => named === from);
  const [first] = mapped;
  if (first === undefined) return [];
  const { container, property } = first.info;
  const isList =
    rewrite.onceInLists === true &&
    Array.isArray((container as unknown as Record<string, unknown>)[property]);
  const present =
    isList && items.some(({ named }) => named !== undefined && elementKeyOf(named) === to);
  const kept = !isList ? mapped : present ? [] : [first];
  const edits: TextEdit[] = [];
  for (const item of kept) {
    const site = {
      node: item.info.container,
      type: reflection.getReferenceType(item.info) as ReferenceType,
    };
    const text = rewrite.textAt(site, to);
    if (isEditFailure(text)) return text;
    edits.push(...replaceValue(item.info.container, item.info.property, text, item.info.index));
  }
  const removed = mapped.filter((item) => !kept.includes(item));
  if (removed.length > 0) {
    const indices = removed.map((item) => item.info.index ?? 0);
    edits.push(...removeListItems(container, property, indices));
  }
  return edits;
}

/** `true` if `node` is `ancestor` or inside it. */
function isInside(node: AstNode, ancestor: AstNode): boolean {
  for (
    let current: AstNode | undefined = node;
    current !== undefined;
    current = current.$container
  ) {
    if (current === ancestor) return true;
  }
  return false;
}
