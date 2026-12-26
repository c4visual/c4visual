// Reference text: how a planner writes a reference to an element key at a place in the text, the
// way a person would write it (spec §4): the shortest dot path that resolves to the key from
// there, department-local and system-relative names first.

import {
  type EditFailure,
  type ElementKey,
  type Namespace,
  parseElementKey,
} from "@c4visual/model";
import { type AstNode, AstUtils, GrammarUtils, type Reference } from "langium";
import * as ast from "../generated/ast.js";
import type { LinkedWorkspace } from "../link.js";
import {
  declarationPath,
  elementKeyOf,
  enclosingDepartment,
  isKeyedDeclaration,
  type KeyedDeclaration,
  namespaceOf,
  scopingDepartment,
} from "../names.js";
import type { ParsedFile } from "../parse.js";
import { referencePosition } from "../reference-positions.js";
import {
  compareSourceFiles,
  compareSourceOffsets,
  departmentRelativeName,
  headerText,
  inNamespaces,
  lineHeader,
  placeReferenceType,
  preferredDeclaration,
  recordFields,
  type ScopeLevel,
  schemaParts,
  scopeLevelsAt,
  systemParts,
} from "../scope-levels.js";
import { editFailure } from "./failure.js";

/**
 * The cross-reference types of the grammar, one per namespace (spec §4); `Performer` is the
 * `role` of a step or lane and a report's `recipients` (namespaces `role`, `element` and `org`),
 * `Measure` a report's `measures` (spec 1.1), `DataField` a field's `unit` (spec 1.1, by the
 * field's id within its record) and a field path's `->` hop (by the field's id within the object
 * the segment before references), `MeasureSource` a measure's `from` (spec 1.1: a field or a data
 * object) and `PathStartTarget` the start of a field path (a field by its object's path, or a
 * line's header, spec 1.1), `PhysicalElement` a schema, table or column (spec 1.2: the target of
 * the statements later stories add).
 */
export type ReferenceType =
  | "OrgElement"
  | "ArchitectureElement"
  | "DataElement"
  | "Interface"
  | "Capability"
  | "Performer"
  | "Measure"
  | "DataField"
  | "MeasureSource"
  | "PathStartTarget"
  | "PhysicalElement"
  | "Process"
  | "Stage"
  | "DescribedElement";

/**
 * The reference type of a key's namespace; reports, value streams and documents are never referenced,
 * measures by a report's `measures` (spec 1.1), fields by a field's `unit` and a measure's `time`
 * (spec 1.1), processes by `triggers` and `notTriggers` (spec 1.3) and by a step's `calls` (spec
 * 1.5), stages by a process's `stage` (spec 1.3).
 */
const TYPE_OF_NAMESPACE: Readonly<Record<Namespace, ReferenceType | undefined>> = {
  org: "OrgElement",
  element: "ArchitectureElement",
  data: "DataElement",
  interface: "Interface",
  capability: "Capability",
  role: "Performer",
  process: "Process",
  measure: "Measure",
  report: undefined,
  field: "DataField",
  schema: "PhysicalElement",
  valueStream: undefined,
  stage: "Stage",
  document: undefined,
};

/** Where a reference is (or will be) written. */
export interface ReferenceSite {
  /**
   * The node the reference sits in: its statement, or the block a new statement goes into. Only
   * its enclosing system block and department block matter for resolution.
   */
  readonly node: AstNode;
  /**
   * The cross-reference type of the position (the grammar's `[Type:QualifiedName]`, e.g.
   * `ArchitectureElement` for `uses`, `Performer` for a step's `role`). Default: the type of the
   * key's namespace (`Performer` for a role key).
   */
  readonly type?: ReferenceType;
  /**
   * The kinds the position accepts (`ReferencePosition.accepts`, spec §16). Default: those of
   * `node`'s reference position, when `node` is the statement that holds the reference. A planner
   * whose `node` is the block a new statement goes into names them itself (`checkedReference`
   * does): where a level has the text in several namespaces of the type (a field and a group of
   * one object at `from`), they decide which one it names (`preferredDeclaration`).
   */
  readonly accepts?: readonly string[];
}

/** A reference site whose cross-reference type is given (an existing reference's site). */
export type TypedReferenceSite = ReferenceSite & { readonly type: ReferenceType };

/**
 * The text to write at `site` for a reference to `key`: the shortest dot-path suffix of the key's
 * path (`pps`, `erp.pps`; `einkaeufer`, `einkauf.einkaeufer`) that resolves to `key` there, with
 * the linker's rules (spec §4: the enclosing system's parts, then the enclosing department's
 * scoped elements, then the global namespace by full path). Every candidate is verified with
 * `resolveReferenceText`, which resolves exactly as the linker does.
 *
 * Fails with `not_found` if no declaration has the key, `wrong_kind` if it is not of the site's
 * type (or a process), and `shadowed_reference` if every candidate resolves to another element
 * (a department-local id that hides a catalog element of the same path).
 *
 * `options.without`: declarations the plan deletes, resolved as if they were gone (a `mapLocal`
 * deletes the local `dms` that hides the catalog's `dms`, so `dms` is the text to write).
 * `options.promoted`: a `local` declaration the plan moves to the catalog; `key` may then be one
 * of its keys after the move (`element:lieferantenbewertung`), and texts resolve as they will
 * once it is there (`promoteLocal`).
 */
export function referenceText(
  linked: Pick<LinkedWorkspace, "files">,
  site: ReferenceSite,
  key: ElementKey,
  options: ResolveOptions = {},
): string | EditFailure {
  const declared = declaredKey(linked, key, options);
  if (declared === undefined) return editFailure("not_found", { element: key });
  const { parsed, target, keyOf } = declared;
  const type = site.type ?? TYPE_OF_NAMESPACE[parsed.namespace];
  if (type === undefined || !inNamespaces(target.$type, placeReferenceType(site.node, type))) {
    return editFailure("wrong_kind", { element: key });
  }
  for (let start = parsed.segments.length - 1; start >= 0; start--) {
    const text = parsed.segments.slice(start).join(".");
    const resolved = resolveReferenceText(linked, { ...site, type }, text, options);
    if (resolved !== undefined && keyOf(resolved) === key) return text;
  }
  return editFailure("shadowed_reference", { element: key });
}

/**
 * The text to write at `site` for a reference that names `key` there, whatever the site's type:
 * `referenceText` when the type takes the key's namespace. Otherwise the reference is one of
 * another namespace than its position accepts (C4V-REF-002, `uses einkauf.liste`, a masterData),
 * which the linker leaves unresolved: the shortest dot-path suffix of the key's path that resolves
 * to nothing with the site's type and to `key` in any namespace, as the C4V-REF-002 check looks a
 * text up (`resolveReferenceText` with type `undefined`). So the reference stays a C4V-REF-002 that
 * names the key, as its hint param `named` says.
 *
 * Fails with `not_found` if no declaration has the key and `shadowed_reference` if no candidate
 * names it: every one resolves with the site's type (a namesake the position accepts, which the
 * reference would then point to) or names another declaration. Options as `referenceText`.
 */
export function namingReferenceText(
  linked: Pick<LinkedWorkspace, "files">,
  site: TypedReferenceSite,
  key: ElementKey,
  options: ResolveOptions = {},
): string | EditFailure {
  const declared = declaredKey(linked, key, options);
  if (declared === undefined) return editFailure("not_found", { element: key });
  const { parsed, target, keyOf } = declared;
  if (inNamespaces(target.$type, placeReferenceType(site.node, site.type))) {
    return referenceText(linked, site, key, options);
  }
  for (let start = parsed.segments.length - 1; start >= 0; start--) {
    const text = parsed.segments.slice(start).join(".");
    if (resolveReferenceText(linked, site, text, options) !== undefined) continue;
    const named = resolveReferenceText(linked, { ...site, type: undefined }, text, options);
    if (named !== undefined && keyOf(named) === key) return text;
  }
  return editFailure("shadowed_reference", { element: key });
}

/**
 * The declaration a reference names: its target after linking, or, when it does not resolve in
 * the namespace(s) of its position, the declaration its text names in any namespace (the
 * C4V-REF-002 check's lookup and that finding's hint param `named`); `undefined` if it
 * names nothing (C4V-REF-001). `container` is the node that holds the reference.
 */
export function namedDeclaration(
  linked: Pick<LinkedWorkspace, "files">,
  reference: Reference,
  container: AstNode,
): AstNode | undefined {
  const ref = reference.ref;
  // A field path's `<line>.<header>` start resolves to the line's `partOf` statement; it names
  // the header (spec 1.1).
  if (ast.isHeaderStatement(ref)) return ref.target?.ref;
  if (ref !== undefined) return ref;
  if (reference.$refText === "") return undefined;
  return resolveReferenceText(linked, { node: container, type: undefined }, reference.$refText);
}

/** The declaration of `key` as `referenceText` writes it, with the key's parts. */
interface DeclaredKey {
  readonly parsed: NonNullable<ReturnType<typeof parseElementKey>>;
  readonly target: KeyedDeclaration;
  /** A declaration's key; after a promotion, its declarations have their new keys only. */
  readonly keyOf: (node: KeyedDeclaration) => ElementKey | undefined;
}

/**
 * The declaration with the key `key`: the first one declared, or with `options.promoted` the
 * promoted declaration or part that gets the key; `undefined` if there is none.
 */
function declaredKey(
  linked: Pick<LinkedWorkspace, "files">,
  key: ElementKey,
  options: ResolveOptions,
): DeclaredKey | undefined {
  const parsed = parseElementKey(key);
  const promoted = promotionOf(options.promoted);
  const keyOf = (node: KeyedDeclaration): ElementKey | undefined =>
    promoted?.moved.has(node) === true ? promoted.keyOf.get(node) : elementKeyOf(node);
  const declared = indexOf(linked).byKey.get(key);
  const target =
    promoted?.byKey.get(key) ??
    (declared !== undefined && keyOf(declared) === key ? declared : undefined);
  return parsed === undefined || target === undefined ? undefined : { parsed, target, keyOf };
}

/**
 * The declaration that the reference text `text` (a dot path such as `erp.pps`) resolves to at
 * `site`, or `undefined` if it does not resolve. The same lookup as the linker's scope provider
 * (`C4visualScopeProvider`): both take the levels of `scopeLevelsAt` (spec §4, innermost first:
 * (1) inside a system block the system's parts by their path relative to it, (2) inside a
 * department block the department-scoped declarations of that department, every file, by their
 * path relative to it, (3) every declaration by its full path), the system parts, the
 * department-relative names and the namespaces of the site's type from `scope-levels.ts`; here
 * the declarations come from the linked syntax trees alone, so planners need no language services.
 * Within a level the first by file path, then position, or, when the level has the text in
 * several namespaces, the one of a kind the position accepts (`preferredDeclaration` with
 * `site.accepts`, by default the kinds of `site.node`'s reference position, as the scope provider's
 * `scopeAt`). Declarations in `options.without` do not count. With `options.promoted`, the promoted declaration and its parts are no longer
 * department-scoped: they resolve under their new full paths (`lieferantenbewertung`,
 * `lieferantenbewertung.blatt`) at their place in the global level's order (`Promotion.place`:
 * the catalog file and offset they move to, as the linker orders by file path and position;
 * without a place after every other declaration), a site inside them is in no department, and a
 * promoted system's parts stay its parts. A site `type` of
 * `undefined` accepts every namespace (as the linker's C4V-REF-002 check looks a text up).
 */
export function resolveReferenceText(
  linked: Pick<LinkedWorkspace, "files">,
  site: {
    readonly node: AstNode;
    readonly type: ReferenceType | undefined;
    readonly accepts?: readonly string[];
  },
  text: string,
  options: ResolveOptions = {},
): KeyedDeclaration | undefined {
  const without = options.without;
  const promoted = promotionOf(options.promoted);
  const kinds = site.accepts ?? referencePosition(site.node)?.accepts;
  const type = site.type === undefined ? undefined : placeReferenceType(site.node, site.type);
  const counts = (node: AstNode): boolean =>
    inNamespaces(node.$type, type) && without?.has(node) !== true;
  // Beyond the system level, a promoted declaration resolves only under its new path.
  const stays = (entry: IndexEntry): boolean =>
    counts(entry.node) && promoted?.moved.has(entry.node) !== true;
  /** The declaration the text names among those of one level that have it, in resolution order. */
  const named = <T extends AstNode>(nodes: readonly T[]): T | undefined =>
    preferredDeclaration(nodes, (node) => node.$type, kinds);
  const index = indexOf(linked);
  const inPromoted = promoted !== undefined && isInside(site.node, promoted.declaration);
  const lookUp = (level: ScopeLevel): KeyedDeclaration | undefined => {
    switch (level.kind) {
      case "record":
      case "path": {
        const object = level.kind === "record" ? level.record : level.object;
        return recordFields(object).find((field) => field.name === text && counts(field));
      }
      case "system":
        return systemParts(level.system).find((part) => part.name === text && counts(part.node))
          ?.node;
      case "schema":
        return schemaParts(level.schema).find((part) => part.name === text && counts(part.node))
          ?.node;
      case "department": {
        if (inPromoted) return undefined;
        const entries = index.byDepartment.get(level.department) ?? [];
        return named(
          entries
            .filter(
              (entry) =>
                departmentRelativeName(level.department, entry.path) === text && stays(entry),
            )
            .map((entry) => entry.node),
        );
      }
      case "processes":
        return (index.byPath.get(text) ?? []).find(
          ({ node }) =>
            stays({ node, path: text }) && enclosingDepartment(node)?.name === level.department,
        )?.node;
      case "everyProcess":
        return (index.byPath.get(text) ?? []).find(
          (entry) => ast.isProcess(entry.node) && stays(entry),
        )?.node;
      case "global": {
        const found = (index.byPath.get(text) ?? []).filter(stays);
        const moved = (promoted?.entries ?? []).filter(
          (entry) => entry.path === text && counts(entry.node),
        );
        // The promoted declarations sit at their place among the others (`promotedFirst`).
        const after = found.findIndex((entry) => promotedFirst(entry, promoted?.place));
        const before = after < 0 ? found.length : after;
        return named(
          [...found.slice(0, before), ...moved, ...found.slice(before)].map((entry) => entry.node),
        );
      }
      case "header": {
        // The line resolves at the levels of the path's statement (the scope provider's rule).
        const split = headerText(text);
        if (split === undefined) return undefined;
        const at = { node: site.node.$container ?? site.node, type: "DataElement" as const };
        const statement = lineHeader(
          resolveReferenceText(linked, at, split.line, options),
          split.header,
        );
        const header = statement?.target?.ref;
        return statement !== undefined && counts(statement) && header !== undefined
          ? header
          : undefined;
      }
    }
  };
  for (const level of scopeLevelsAt(site.node, site.type)) {
    const found = lookUp(level);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * `true` if the promoted declarations come before `found` in the global level's order (file path,
 * then position): they sit at `place`, before every declaration of that file from its offset on.
 * Without a place they come after every other declaration.
 */
function promotedFirst(found: GlobalEntry, place: PromotionPlace | undefined): boolean {
  if (place === undefined) return false;
  return (compareSourceFiles(place, found) || place.offset - found.offset) <= 0;
}

/** Options of `referenceText` and `resolveReferenceText`. */
export interface ResolveOptions {
  /** Declarations the plan deletes: they resolve no text (the next level's declaration does). */
  readonly without?: ReadonlySet<AstNode>;
  /** A `local` declaration the plan promotes to the catalog: texts resolve as after the move. */
  readonly promoted?: Promotion;
}

/**
 * A department's `local` declaration that becomes the top-level catalog declaration `id`
 * (`promoteLocal`, spec §14 step 6): its key `<namespace>:<department>.<old id>` becomes
 * `<namespace>:<id>`, and its parts' keys follow (`element:einkauf.tabelle.blatt` →
 * `element:tabelle.blatt`).
 */
export interface Promotion {
  readonly declaration: KeyedDeclaration;
  readonly id: string;
  /**
   * Where the declaration goes, for the global level's order: without it, the promoted
   * declarations resolve after every other declaration of the global level.
   */
  readonly place?: PromotionPlace;
}

/**
 * The catalog file a promoted declaration moves to and the offset in that file's text (before the
 * plan) where it is inserted: the file's declarations before the offset come first, the others
 * after it (0 in a new file, the text's length when it is appended).
 */
export interface PromotionPlace {
  readonly file: string;
  readonly offset: number;
}

/**
 * The promoted declaration and each of its parts with its key after the move, in source order
 * (`einkauf.tabelle` → `element:tabelle`, `einkauf.tabelle.blatt` → `element:tabelle.blatt`).
 */
export function promotedKeys(promotion: Promotion): ReadonlyMap<KeyedDeclaration, ElementKey> {
  return promotionOf(promotion)?.keyOf ?? new Map();
}

/** A promotion with its declarations under their new paths and keys. */
interface PromotionIndex {
  readonly declaration: KeyedDeclaration;
  readonly place: PromotionPlace | undefined;
  /** The promoted declaration and its parts. */
  readonly moved: ReadonlySet<AstNode>;
  /** The same under their new full paths, in source order. */
  readonly entries: readonly IndexEntry[];
  /** By their new keys. */
  readonly byKey: ReadonlyMap<ElementKey, KeyedDeclaration>;
  /** Their new keys. */
  readonly keyOf: ReadonlyMap<KeyedDeclaration, ElementKey>;
}

const promotions = new WeakMap<Promotion, PromotionIndex>();

/** The promotion's index, cached per `Promotion` object (the trees never change). */
function promotionOf(promotion: Promotion | undefined): PromotionIndex | undefined {
  if (promotion === undefined) return undefined;
  const cached = promotions.get(promotion);
  if (cached !== undefined) return cached;
  const { declaration, id } = promotion;
  const oldPath = declarationPath(declaration);
  const entries: IndexEntry[] = [];
  const byKey = new Map<ElementKey, KeyedDeclaration>();
  const keyOf = new Map<KeyedDeclaration, ElementKey>();
  for (const node of AstUtils.streamAst(declaration)) {
    if (!isKeyedDeclaration(node) || oldPath === undefined) continue;
    const path = declarationPath(node);
    const namespace = namespaceOf(node);
    if (path === undefined || namespace === undefined) continue;
    if (path !== oldPath && !path.startsWith(`${oldPath}.`)) continue;
    const entry = { node, path: id + path.slice(oldPath.length) };
    entries.push(entry);
    const key: ElementKey = `${namespace}:${entry.path}`;
    byKey.set(key, node);
    keyOf.set(node, key);
  }
  const moved = new Set<AstNode>(keyOf.keys());
  const index = { declaration, place: promotion.place, moved, entries, byKey, keyOf };
  promotions.set(promotion, index);
  return index;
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

/** A keyed declaration of the workspace under its full dot path. */
interface IndexEntry {
  readonly node: KeyedDeclaration;
  readonly path: string;
}

/** An entry of the global level, with its place in the resolution order. */
interface GlobalEntry extends IndexEntry {
  readonly file: string;
  readonly offset: number;
}

/**
 * The declarations of a linked workspace in resolution order (`compareSourceOrder`: file path, then
 * position), built file by file (`compareSourceFiles`) from each file's entries by position
 * (`compareSourceOffsets`), so the per-file entries stay cached.
 */
interface WorkspaceIndex {
  readonly byPath: ReadonlyMap<string, readonly GlobalEntry[]>;
  readonly byDepartment: ReadonlyMap<string, readonly IndexEntry[]>;
  /** The first declaration of each key (the one the merge keeps). */
  readonly byKey: ReadonlyMap<ElementKey, KeyedDeclaration>;
}

const indexes = new WeakMap<readonly ParsedFile[], WorkspaceIndex>();

/** The index of a linked workspace, cached per `files` array (the trees never change). */
function indexOf(linked: Pick<LinkedWorkspace, "files">): WorkspaceIndex {
  const cached = indexes.get(linked.files);
  if (cached !== undefined) return cached;
  const files = [...linked.files].sort(compareSourceFiles);
  const byPath = new Map<string, GlobalEntry[]>();
  const byDepartment = new Map<string, IndexEntry[]>();
  const byKey = new Map<ElementKey, KeyedDeclaration>();
  for (const { file, ast: root } of files) {
    for (const entry of fileEntriesOf(root)) {
      push(byPath, entry.path, { ...entry, file });
      if (entry.department !== undefined) push(byDepartment, entry.department, entry);
      if (entry.key !== undefined && !byKey.has(entry.key)) byKey.set(entry.key, entry.node);
    }
  }
  const index = { byPath, byDepartment, byKey };
  indexes.set(linked.files, index);
  return index;
}

/** An index entry of one file, with what the workspace index files it under. */
interface FileEntry extends IndexEntry {
  /** The offset of its identifier (`nameOffset`). */
  readonly offset: number;
  readonly department: string | undefined;
  readonly key: ElementKey | undefined;
}

const fileEntries = new WeakMap<AstNode, readonly FileEntry[]>();

/**
 * The keyed declarations of one syntax tree by position, cached per tree (the trees never change;
 * a session replaces a changed file's tree): a batch of operations reads each file once per
 * version instead of every file once per operation (an import: 500 operations).
 */
function fileEntriesOf(root: AstNode): readonly FileEntry[] {
  const cached = fileEntries.get(root);
  if (cached !== undefined) return cached;
  const entries: FileEntry[] = [];
  for (const node of AstUtils.streamAst(root)) {
    if (!isKeyedDeclaration(node)) continue;
    const path = declarationPath(node);
    if (path === undefined) continue;
    entries.push({
      node,
      path,
      offset: nameOffset(node),
      department: scopingDepartment(node)?.name,
      key: elementKeyOf(node),
    });
  }
  entries.sort(compareSourceOffsets);
  fileEntries.set(root, entries);
  return entries;
}

/** The offset of a declaration's identifier (the index's position, as Langium's descriptions). */
function nameOffset(node: AstNode): number {
  const cst = node.$cstNode;
  if (cst === undefined) return 0;
  return GrammarUtils.findNodeForProperty(cst, "name")?.offset ?? cst.offset;
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}
