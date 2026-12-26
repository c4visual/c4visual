// Renaming an id: the key-aware refactoring behind the editor's F2 (root invariant 3, spec §4).
// Every reference follows, only the renamed segment of a dot path changes, and the plan lists
// every key it renames, parts included, so the "no new errors" gate compares across the rename
// (ADR-0021, ADR-0022). Langium's own rename provider would rewrite whole qualified names.

import { type EditParams, type ElementKey, SOFT_KEYWORDS } from "@c4visual/model";
import {
  type AstNode,
  AstUtils,
  type CstNode,
  CstUtils,
  GrammarAST,
  GrammarUtils,
  isReference,
  type Reference,
} from "langium";
import { isSyntaxError, type SourcePosition, type SourceRange } from "../diagnostic.js";
import * as ast from "../generated/ast.js";
import { reflection } from "../generated/ast.js";
import { C4visualGrammar } from "../generated/grammar.js";
import { type LinkedWorkspace, linkWorkspace } from "../link.js";
import {
  declarationPath,
  elementKeyOf,
  isIdentifier,
  isKeyedDeclaration,
  type KeyedDeclaration,
  namespaceOf,
  pathOwner,
} from "../names.js";
import type { ParsedFile } from "../parse.js";
import {
  type PathSegment,
  pathSegmentAt,
  pathSegments,
  segmentDeclaration,
} from "../path-segments.js";
import { prefixReferenceType } from "../scope-levels.js";
import { toLowerSnakeCase } from "../suggestions.js";
import { findDeclarations } from "./declarations.js";
import { namedDeclaration, type ReferenceType, resolveReferenceText } from "./reference-text.js";
import { sourceTextOf } from "./source-text.js";
import {
  applyWorkspaceEdit,
  createWorkspaceEdit,
  type FileEdits,
  type TextEdit,
  type WorkspaceEdit,
} from "./text-edit.js";

/**
 * Why a rename is refused. Closed list, append only; the editor shows each through
 * `packages/i18n` with its `params`.
 */
export const RENAME_FAILURE_REASONS = [
  /** Nothing renamable at the position, or no declaration with the key. */
  "not_found",
  /** A step or a lane: its id is a BPMN element id (or a step id), not a key. */
  "bpmn_id",
  /** A department: its id is the folder name and every role's and local's key prefix (backlog). */
  "department_id",
  /** The new id is no identifier (spec §2) or a reserved word; `suggestion` when one exists. */
  "invalid_id",
  /** A declaration with a new key exists, or the new id is a department's (C4V-ID-003). */
  "id_taken",
  /** A reference would resolve to another declaration than before (shadowing, either way). */
  "reference_conflict",
  /** A file the rename would edit has a syntax error (`isSyntaxError`). */
  "file_has_errors",
  /** The host could not read a `.c4v` file, so its references are unknown (language server only). */
  "file_unreadable",
] as const;

export type RenameFailureReason = (typeof RENAME_FAILURE_REASONS)[number];

/** A refused rename: nothing is edited. `params` hold keys, ids and paths, never prose. */
export interface RenameFailure {
  readonly reason: RenameFailureReason;
  readonly params: EditParams;
}

/** What a position renames: the key and the identifier under the position. */
export interface RenameTarget {
  readonly key: ElementKey;
  /** The identifier: the declared id, or one segment of a reference's dot path. */
  readonly range: SourceRange;
  /** Its text, the id before the rename. */
  readonly id: string;
}

/** `true` for a refusal of `renameTargetAt` or `renameDeclaration`. */
export function isRenameFailure(
  result: RenameTarget | WorkspaceEdit | RenameFailure,
): result is RenameFailure {
  return "reason" in result;
}

/**
 * The declaration a position in `file` renames (the editor's prepareRename): on a declared id the
 * declaration, on a segment of a reference the declaration that segment names (`erp` or `pps` in
 * `erp.pps`). Refuses steps and lanes (`bpmn_id`), departments (`department_id`) and anything
 * else (`not_found`: keywords, strings, unresolved references, positions outside the file).
 */
export function renameTargetAt(
  linked: Pick<LinkedWorkspace, "files">,
  file: string,
  position: SourcePosition,
): RenameTarget | RenameFailure {
  const parsed = linked.files.find((candidate) => candidate.file === file);
  const root = parsed?.ast.$cstNode;
  if (parsed === undefined || root === undefined) return failure("not_found", { file });
  const text = sourceTextOf(parsed.ast);
  const { line, character } = position;
  const offset = text.lineStart(line) + character;
  const inFile =
    line >= 0 && line < text.lineCount && character >= 0 && offset <= text.lineEnd(line);
  const leaf = inFile ? CstUtils.findDeclarationNodeAtOffset(root, offset) : undefined;
  if (leaf === undefined) return failure("not_found", { file });

  const declared = declaredNameAt(leaf);
  if (declared !== undefined) {
    const { node, name } = declared;
    if (ast.isStep(node) || ast.isLane(node)) return failure("bpmn_id", { id: String(node.name) });
    return targetOf(node, text.rangeOf(name.offset, name.end), name.text);
  }
  const segment = pathSegmentAt(leaf);
  const named = segment === undefined ? undefined : segmentDeclaration(segment);
  if (segment === undefined || named === undefined) return failure("not_found", { file });
  return targetOf(named, text.rangeOf(segment.leaf.offset, segment.leaf.end), segment.leaf.text);
}

/**
 * Renames the declaration with the key `target` to `newId` (the editor's rename): its identifier,
 * every copy of a duplicated id (C4V-ID-001), and the segment that names it in every reference,
 * in all files (`erp` in `erp.pps`, `pps` in `erp.pps`, a department-local `lieferantenbewertung`
 * and `einkauf.lieferantenbewertung`), also in the resolving prefix of a reference that does not
 * resolve (`erp` in `erp.foo`; it stays unresolved) and in a reference of another namespace
 * than its position accepts (`material` in `uses material.dispo`; it stays C4V-REF-002).
 * Nothing else changes: no other segment, no formatting, no comment. `renamedKeys` lists every
 * renamed key, parts included (`element:erp` → `element:sap`, `element:erp.pps` →
 * `element:sap.pps`, `data:material.dispo` → …).
 *
 * Refuses (see `RENAME_FAILURE_REASONS`) departments, invalid and reserved ids, a new key that is
 * declared already or a new top-level element or data id that is a department's (C4V-ID-003), files with
 * a syntax error (`isSyntaxError`), and a rename after which any reference of the workspace names
 * another declaration than before: the plan is verified by linking the renamed files again, so
 * neither does a renamed reference fall to a shadowing declaration nor does another reference
 * fall to the renamed one, in the namespace(s) of its position or, for a reference that does not
 * resolve there, in any (`namedKey`). The same id gives an empty plan. Pure: async only because
 * linking is.
 */
export async function renameDeclaration(
  linked: Pick<LinkedWorkspace, "files">,
  target: ElementKey,
  newId: string,
): Promise<WorkspaceEdit | RenameFailure> {
  const copies = findDeclarations(linked, target);
  const first = copies[0]?.node;
  if (first === undefined) return failure("not_found", { key: target });
  if (ast.isDepartment(first)) return failure("department_id", { key: target });
  if (!isIdentifier(newId) || reservedWords().has(newId)) {
    const suggestion = toLowerSnakeCase(newId.replace(/[^A-Za-z0-9_]+/g, "_"));
    const valid = suggestion !== undefined && !reservedWords().has(suggestion);
    return failure("invalid_id", { id: newId, ...(valid ? { suggestion } : {}) });
  }
  if (first.name === newId) return createWorkspaceEdit();

  const renamed = new Set<AstNode>(copies.map(({ node }) => node));
  const renamedKeys = renamedKeysOf(linked, renamed, newId);
  const taken = takenKey(linked, renamedKeys, first, newId);
  if (taken !== undefined) return failure("id_taken", { id: newId, key: taken });

  const files: FileEdits[] = [];
  for (const parsed of linked.files) {
    const edits = renameEdits(linked, parsed, renamed, newId);
    if (edits.length === 0) continue;
    if (parsed.diagnostics.some(({ code }) => isSyntaxError(code))) {
      return failure("file_has_errors", { file: parsed.file });
    }
    files.push({ file: parsed.file, edits });
  }
  const edit = createWorkspaceEdit({ files, renamedKeys: Object.fromEntries(renamedKeys) });
  const conflict = await referenceConflict(linked, edit, renamedKeys);
  return conflict ?? edit;
}

/** The declaration whose identifier is (or contains) `leaf`, with the identifier's CST node. */
function declaredNameAt(leaf: CstNode): { node: AstNode; name: CstNode } | undefined {
  const node = leaf.astNode;
  const name = nameNodeOf(node);
  return name !== undefined && name.offset <= leaf.offset && leaf.end <= name.end
    ? { node, name }
    : undefined;
}

/** The CST node of a node's `name` (an identifier, or a BPMN id of a step or lane). */
function nameNodeOf(node: AstNode): CstNode | undefined {
  if (!("name" in node) || node.$cstNode === undefined) return undefined;
  return GrammarUtils.findNodeForProperty(node.$cstNode, "name");
}

function targetOf(node: AstNode, range: SourceRange, id: string): RenameTarget | RenameFailure {
  const key = elementKeyOf(node);
  if (key === undefined) return failure("not_found", { id });
  if (ast.isDepartment(node)) return failure("department_id", { key });
  return { key, range, id };
}

/**
 * Old key → new key of the renamed declarations and everything below them on their dot path:
 * parts of a system or masterData (`element:erp.app.api` → `element:sap.app.api`).
 */
function renamedKeysOf(
  linked: Pick<LinkedWorkspace, "files">,
  renamed: ReadonlySet<AstNode>,
  newId: string,
): Map<ElementKey, ElementKey> {
  const keys = new Map<ElementKey, ElementKey>();
  for (const { ast: root } of linked.files) {
    for (const node of AstUtils.streamAst(root)) {
      if (!isKeyedDeclaration(node)) continue;
      let base: KeyedDeclaration | undefined = node;
      while (base !== undefined && !renamed.has(base)) base = pathOwner(base);
      const key = elementKeyOf(node);
      const namespace = namespaceOf(node);
      const path = declarationPath(node);
      const basePath = base === undefined ? undefined : declarationPath(base);
      if (base === undefined || key === undefined || namespace === undefined) continue;
      if (path === undefined || basePath === undefined) continue;
      const newBasePath = basePath.slice(0, basePath.length - base.name.length) + newId;
      keys.set(key, `${namespace}:${newBasePath}${path.slice(basePath.length)}`);
    }
  }
  return keys;
}

/**
 * A key the rename would collide with: a new key declared by another declaration, or, for a
 * top-level element (system, actor, zone, asset) or data object (masterData, transactionData), the
 * department with the new id (C4V-ID-003).
 */
function takenKey(
  linked: Pick<LinkedWorkspace, "files">,
  renamedKeys: ReadonlyMap<ElementKey, ElementKey>,
  first: KeyedDeclaration,
  newId: string,
): ElementKey | undefined {
  const newKeys = new Set(renamedKeys.values());
  const department: ElementKey = `org:${newId}`;
  // A role's or local's path owner is its department, so this holds for top-level ones only.
  // A top-level data object (masterData, transactionData) counts as one here, C4V-ID-003.
  const guarded = namespaceOf(first) === "element" || namespaceOf(first) === "data";
  const topLevelElement = guarded && pathOwner(first) === undefined;
  for (const { ast: root } of linked.files) {
    for (const node of AstUtils.streamAst(root)) {
      const key = elementKeyOf(node);
      if (key === undefined || renamedKeys.has(key)) continue;
      if (newKeys.has(key)) return key;
      if (topLevelElement && ast.isDepartment(node) && key === department) return key;
    }
  }
  return undefined;
}

/**
 * The edits of one file: the identifiers of the renamed declarations and the segments naming
 * them, the prefix segments of unresolved references (`erp` in `erp.foo`) and the segments
 * of references of another namespace (`material` in `uses material.dispo`) included.
 */
function renameEdits(
  linked: Pick<LinkedWorkspace, "files">,
  parsed: ParsedFile,
  renamed: ReadonlySet<AstNode>,
  newId: string,
): TextEdit[] {
  const text = sourceTextOf(parsed.ast);
  const ranges: CstNode[] = [];
  for (const node of AstUtils.streamAst(parsed.ast)) {
    if (!renamed.has(node)) continue;
    const name = nameNodeOf(node);
    if (name !== undefined) ranges.push(name);
  }
  for (const segments of referencePaths(parsed.ast)) {
    const named = segmentDeclarations(linked, segments);
    for (const [index, segment] of segments.entries()) {
      const declaration = named[index];
      if (declaration !== undefined && renamed.has(declaration)) ranges.push(segment.leaf);
    }
  }
  return ranges
    .sort((a, b) => a.offset - b.offset)
    .map((node) => ({ range: text.rangeOf(node.offset, node.end), newText: newId }));
}

/** The segments of each reference of a tree, one array per reference, in source order. */
function* referencePaths(root: AstNode): Generator<PathSegment[]> {
  let current: PathSegment[] = [];
  for (const segment of pathSegments(root)) {
    if (segment.index === 0 && current.length > 0) {
      yield current;
      current = [];
    }
    current.push(segment);
  }
  if (current.length > 0) yield current;
}

/**
 * The declaration each segment of one reference names (by segment index). A resolved reference:
 * `segmentDeclaration`. One that does not resolve in the namespace(s) of its position names, by
 * the linker's rules at the reference (`resolveReferenceText`):
 * - declared in another namespace (C4V-REF-002, `uses material.dispo`): the declaration
 *   the whole text names in any namespace, as the C4V-REF-002 check looks it up and as its hint
 *   param `named` says, for the last segment;
 * - otherwise (C4V-REF-001, `erp.foo` without `foo`): the declaration its longest prefix
 *   names with the reference's type (`erp`, or `erp.app` in `erp.app.foo`; a field path's start
 *   with `from`'s, `prefixReferenceType`: `rechnung` in `rechnung.fehlt`), for that prefix's
 *   last segment, the same prefix as the finding's hint param `prefix`; the last segment, and
 *   every segment when no prefix resolves, name nothing.
 *
 * The segments before name the path owners of that declaration, as `segmentDeclaration` walks
 * them. `diagnosticsDelta` follows through the hint param: it maps the `reference` of a finding
 * with `prefix` and compares a finding with `named` by that key.
 */
function segmentDeclarations(
  linked: Pick<LinkedWorkspace, "files">,
  segments: readonly PathSegment[],
): (AstNode | undefined)[] {
  const named = segments.map((segment) => segmentDeclaration(segment));
  const first = segments[0];
  if (first === undefined || first.reference.ref !== undefined) return named;
  const type = reflection.getReferenceType({
    reference: first.reference,
    container: first.container,
    property: first.property,
  });
  if (!isReferenceType(type)) return named;
  const texts = segments.map(({ leaf }) => leaf.text);
  const anyKind = { node: first.container, type: undefined };
  const elsewhere = resolveReferenceText(linked, anyKind, texts.join("."));
  if (elsewhere !== undefined) return nameSegments(named, texts, texts.length, elsewhere);
  // A field path's start looks its prefixes up as `from` does: `rechnung` of
  // `time rechnung.fehlt` names the object.
  const site = { node: first.container, type: prefixReferenceType(type) };
  for (let end = texts.length - 1; end > 0; end--) {
    const node = resolveReferenceText(linked, site, texts.slice(0, end).join("."));
    if (node !== undefined) return nameSegments(named, texts, end, node);
  }
  return named;
}

/**
 * Fills `named` for the first `end` segments of a path: `declaration` for the last of them and
 * its path owners for the ones before, each checked by name.
 */
function nameSegments(
  named: (AstNode | undefined)[],
  texts: readonly string[],
  end: number,
  declaration: AstNode,
): (AstNode | undefined)[] {
  let node: AstNode | undefined = declaration;
  for (let index = end - 1; index >= 0 && node !== undefined; index--) {
    if (!("name" in node) || node.name !== texts[index]) break;
    named[index] = node;
    node = pathOwner(node);
  }
  return named;
}

/** Exhaustive over `ReferenceType`: a new reference type fails the typecheck until it is listed. */
const REFERENCE_TYPE_FLAGS: Readonly<Record<ReferenceType, true>> = {
  OrgElement: true,
  ArchitectureElement: true,
  DataElement: true,
  Interface: true,
  Capability: true,
  Performer: true,
  Measure: true,
  DataField: true,
  MeasureSource: true,
  PathStartTarget: true,
  PhysicalElement: true,
  Process: true,
  Stage: true,
  DescribedElement: true,
};

const REFERENCE_TYPES: ReadonlySet<string> = new Set(Object.keys(REFERENCE_TYPE_FLAGS));

function isReferenceType(type: string): type is ReferenceType {
  return REFERENCE_TYPES.has(type);
}

/**
 * Links the renamed workspace and compares every reference with its counterpart before the
 * rename (same file, same order): the key of the declaration it names (`namedKey`), mapped
 * through `renamedKeys`, must be the same, and a reference that names nothing must still name
 * nothing.
 */
async function referenceConflict(
  linked: Pick<LinkedWorkspace, "files">,
  edit: WorkspaceEdit,
  renamedKeys: ReadonlyMap<ElementKey, ElementKey>,
): Promise<RenameFailure | undefined> {
  const texts = linked.files.map(({ file, ast: root }) => [file, sourceTextOf(root).text] as const);
  const after = await linkWorkspace(applyWorkspaceEdit(texts, edit));
  const relinked = new Map(after.files.map((parsed) => [parsed.file, parsed]));
  for (const parsed of linked.files) {
    const before = referencesOf(parsed.ast);
    const now = referencesOf(relinked.get(parsed.file)?.ast);
    for (const [index, written] of before.entries()) {
      const key = namedKey(linked, written);
      const expected = key === undefined ? undefined : (renamedKeys.get(key) ?? key);
      const counterpart = now[index];
      if (counterpart === undefined || namedKey(after, counterpart) !== expected) {
        const reference = (counterpart ?? written).reference.$refText;
        return failure("reference_conflict", { file: parsed.file, reference });
      }
    }
  }
  return undefined;
}

/** A reference with the node that holds it. */
interface WrittenReference {
  readonly reference: Reference;
  readonly container: AstNode;
}

/** The references of a tree in document order. */
function referencesOf(root: AstNode | undefined): WrittenReference[] {
  if (root === undefined) return [];
  const references: WrittenReference[] = [];
  for (const node of AstUtils.streamAst(root)) {
    for (const { reference, container } of AstUtils.streamReferences(node)) {
      if (isReference(reference)) references.push({ reference, container });
    }
  }
  return references;
}

/**
 * The key of the declaration a reference names (`namedDeclaration`, the planners' lookup):
 * its target after linking, or, when it does not resolve in the namespace(s) of its position, the
 * declaration its text names in any namespace (C4V-REF-002, as that check looks it up);
 * `undefined` if it names nothing (C4V-REF-001). A key carries its namespace, so the two never
 * compare equal by mistake.
 */
function namedKey(
  workspace: Pick<LinkedWorkspace, "files">,
  { reference, container }: WrittenReference,
): ElementKey | undefined {
  const named = namedDeclaration(workspace, reference, container);
  return named === undefined ? undefined : elementKeyOf(named);
}

/**
 * The reserved words (spec §2): every keyword of the grammar that looks like an identifier, except
 * the soft keywords (`SOFT_KEYWORDS`, spec 1.1 and later), which stay valid ids. So the list stays
 * at 1.0.
 */
let reserved: ReadonlySet<string> | undefined;

export function reservedWords(): ReadonlySet<string> {
  const soft = new Set<string>(SOFT_KEYWORDS);
  reserved ??= new Set(
    AstUtils.streamAllContents(C4visualGrammar())
      .filter(GrammarAST.isKeyword)
      .map((keyword) => keyword.value)
      .filter((word) => isIdentifier(word) && !soft.has(word)),
  );
  return reserved;
}

function failure(reason: RenameFailureReason, params: EditParams): RenameFailure {
  return { reason, params };
}
