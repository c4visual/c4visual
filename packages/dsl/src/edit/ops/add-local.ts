// `addLocalSystem` and `addLocalInterface` (ADR-0022): shadow IT and data flows a department
// knows about become `local` declarations in its files (spec §12, ADR-0003). They raise
// C4V-LOC-001 until an Expert promotes or maps them. `owner` is not written: a local element's
// owner defaults to the declaring department (spec §5).

import type {
  AddLocalInterface,
  AddLocalSystem,
  DataKey,
  EditFailure,
  OrgKey,
  RoleKey,
  Trigger,
} from "@c4visual/model";
import { parseElementKey } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { isIdentifier } from "../../names.js";
import { INTERFACE_ENDPOINTS, statementPosition } from "../../reference-positions.js";
import { childrenOf, type DeclarationMatch, statementsOf } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral, textLiteral } from "../literals.js";
import { bracesOf, type InsertAnchor, insertStatement } from "../primitives.js";
import { type ReferenceType, resolveReferenceText } from "../reference-text.js";
import { reservedWords } from "../rename.js";
import {
  blockSnippet,
  prefixed,
  type Snippet,
  type SnippetLine,
  snippetLines,
} from "../snippet.js";
import { sourceTextOf } from "../source-text.js";
import { suggestId } from "../suggest-id.js";
import { createWorkspaceEdit, type FileEdits } from "../text-edit.js";
import { type DepartmentDeclarationKind, departmentDeclarationPlace } from "./declaration-place.js";
import { type DepartmentBlocks, departmentBlocks, usesHolder } from "./department.js";
import { checkedReference } from "./reference.js";
import { usageAddition } from "./usage.js";

/**
 * Declares `local system <id> "<name>" { … }` in the department (spec §12), with `description`,
 * `external` (when `true`, spec §7) and `category` in the example's order, at the place
 * `localPlace` picks. `usedBy` (the department or its roles) get `uses <id>` in the same edit,
 * the way `addUsage` adds a target: appended to a `uses` without purpose, else a new `uses` after
 * the holder's last one, else after its last statement (a brace-less role is expanded). In a
 * empty department declaration, or when opening a compact declaration without statements, the
 * department's own new `uses` shares the declaration insertion above the new system. A newly
 * expanded role's usage lines follow that role's indentation after the parent opens.
 *
 * The id is `operation.id`, else `suggestId(name)` (prefix `system`); taken (`localIdTaken`) is
 * every id that a step's `role` in the department resolves today, which covers the department's
 * roles and local systems, the catalog's top-level elements (a local id would hide them in the
 * department, spec §4), departments and sites. A taken `id` fails with `id_taken`, a malformed
 * or reserved one with `invalid_id`
 * (`{ id, suggestion }`). `not_found` without a department declaration, `wrong_kind` for a
 * `usedBy` of another department (`{ element }`) and for a `category` that is no value
 * (`{ category }`, a reserved word such as `system`).
 */
export function planAddLocalSystem(
  linked: Pick<LinkedWorkspace, "files">,
  operation: AddLocalSystem,
): PlanResult {
  const context = localContext(linked, operation, "Performer", "system");
  if (isEditFailure(context)) return context;
  const { department, declaration, id } = context;

  const body: Snippet[] = [];
  const description = descriptionLine(operation.description);
  if (description !== undefined) body.push(description);
  if (operation.external === true) body.push("external");
  if (operation.category !== undefined) {
    const category = valueText("category", operation.category);
    if (isEditFailure(category)) return category;
    body.push(`category ${category}`);
  }
  const header = `local system ${id} ${stringLiteral(operation.name)}`;
  const declarationSnippet = body.length === 0 ? `${header} {}` : blockSnippet(`${header} {`, body);

  const users = uniqueUsers(operation.usedBy ?? []);
  const place = localPlace(department, declaration, "system", id);
  const braces = bracesOf(place.block.node);
  const source = sourceTextOf(place.block.node);
  const opensBlock =
    braces !== undefined &&
    source.lineAt(braces.open.offset) === source.lineAt(braces.close.offset);
  const files: FileEdits[] = [];
  let leading: string | undefined;
  for (const by of users) {
    if (!isOfDepartment(by, department.id)) return editFailure("wrong_kind", { element: by });
    const holder = usesHolder(linked, by);
    if (isEditFailure(holder)) return holder;
    // Share the declaration insertion when the department usage would occupy its opening gap.
    const sharedGap =
      place.empty ||
      (opensBlock &&
        holder.target.node === place.block.node &&
        declaration.node.statements.length === 0);
    if (by === operation.department && sharedGap && !hasUses(department)) {
      leading = `uses ${id}`;
      continue;
    }
    // The new id resolves to the new system in the department: department-local names come first
    // (spec §4), and no declaration there has the id (`localIdTaken`).
    const usage = usageAddition(holder, id, undefined);
    // Opening the parent moves this role one unit deeper. Adjust only new lines of its
    // usage edit (a newly expanded bare role), never the role's existing source text.
    const movesRole =
      opensBlock &&
      ast.isRole(holder.target.node) &&
      holder.target.node.$container === place.block.node;
    files.push(
      movesRole
        ? {
            ...usage,
            edits: usage.edits.map((edit) => ({
              ...edit,
              newText: edit.newText.replaceAll(source.eol, source.eol + source.unit),
            })),
          }
        : usage,
    );
  }
  files.push(localInsertion(place, declarationSnippet, leading));
  return createWorkspaceEdit({ files });
}

/**
 * Declares `local interface <id> <source> -> <target> "<name>"` in the department (spec §9, §12),
 * `<->` when `bidirectional`, with `description`, `protocol`, `format`, `trigger` and `carries` in
 * the example's order (brace-less without any), at the place `localPlace` picks. The endpoints
 * (system, module, container, component, asset or actor) and the `carries` data (masterData,
 * group or transactionData) are written with `referenceText` from inside the department, so a
 * local system of the department is its bare id.
 *
 * The id is `operation.id`, else `suggestId(name)` (prefix `interface`); taken is every id that a
 * `via` in the department resolves today (the department's local interfaces and the catalog's).
 * A taken `id` fails with `id_taken`, a malformed/reserved one with `invalid_id`
 * (`{ id, suggestion }`). References fail with
 * `not_found`, `wrong_kind` or `shadowed_reference` (`{ element }`); a `protocol` or `format` that
 * is no value is `wrong_kind` (`{ protocol }`, `{ format }`). An interface from an element to
 * itself (C4V-IF-003) is the "no new errors" gate's.
 */
export function planAddLocalInterface(
  linked: Pick<LinkedWorkspace, "files">,
  operation: AddLocalInterface,
): PlanResult {
  const context = localContext(linked, operation, "Interface", "interface");
  if (isEditFailure(context)) return context;
  const { department, declaration, id } = context;
  const site = declaration.node;

  const source = checkedReference(linked, { node: site }, operation.source, INTERFACE_ENDPOINTS);
  if (isEditFailure(source)) return source;
  const target = checkedReference(linked, { node: site }, operation.target, INTERFACE_ENDPOINTS);
  if (isEditFailure(target)) return target;

  const body: Snippet[] = [];
  const description = descriptionLine(operation.description);
  if (description !== undefined) body.push(description);
  for (const field of ["protocol", "format"] as const) {
    const value = operation[field];
    if (value === undefined) continue;
    const text = valueText(field, value);
    if (isEditFailure(text)) return text;
    body.push(`${field} ${text}`);
  }
  if (operation.trigger !== undefined) body.push(triggerLine(operation.trigger));
  const carries = carriesTexts(linked, site, operation.carries ?? []);
  if (isEditFailure(carries)) return carries;
  if (carries.length > 0) body.push(`carries ${carries.join(", ")}`);

  const arrow = operation.bidirectional === true ? "<->" : "->";
  const header = `local interface ${id} ${source} ${arrow} ${target} ${stringLiteral(operation.name)}`;
  const snippet = body.length === 0 ? header : blockSnippet(`${header} {`, body);
  const place = localPlace(department, declaration, "interface", id);
  return createWorkspaceEdit({ files: [localInsertion(place, snippet, undefined)] });
}

/** What both planners need first: the department, its declaration and the new id. */
interface LocalContext {
  readonly department: DepartmentBlocks;
  readonly declaration: DeclarationMatch<ast.Department>;
  readonly id: string;
}

/**
 * The department's blocks and declaration (`not_found` without one) and the id of the new
 * declaration: `operation.id` if it is free, else `id_taken`; without one `suggestId(name)`.
 */
function localContext(
  linked: Pick<LinkedWorkspace, "files">,
  operation: AddLocalSystem | AddLocalInterface,
  type: ReferenceType,
  prefix: string,
): LocalContext | EditFailure {
  const department = departmentBlocks(linked, operation.department);
  if (isEditFailure(department)) return department;
  const { declaration } = department;
  if (declaration === undefined) {
    return editFailure("not_found", { element: operation.department });
  }
  const taken = (candidate: string) => localIdTaken(linked, declaration.node, type, candidate);
  const id = operation.id ?? suggestId(operation.name, taken, prefix);
  if (!isIdentifier(id) || reservedWords().has(id) || taken(id)) {
    return editFailure(!isIdentifier(id) || reservedWords().has(id) ? "invalid_id" : "id_taken", {
      id,
      suggestion: suggestId(id, taken, prefix),
    });
  }
  return { department, declaration, id };
}

/**
 * `true` if a bare reference `id` of `type` inside the department resolves today (spec §4: the
 * department's scoped declarations, then the global ones by full path). A new local declaration
 * with that id would duplicate it (C4V-ID-001) or hide it in the department, so references there
 * would silently resolve to the new declaration. A name that does not resolve is free: the new
 * declaration may resolve a dangling reference.
 */
function localIdTaken(
  linked: Pick<LinkedWorkspace, "files">,
  department: ast.Department,
  type: ReferenceType,
  id: string,
): boolean {
  return resolveReferenceText(linked, { node: department, type }, id) !== undefined;
}

/** Where a new local declaration goes, and the blank lines that separate it from its neighbours. */
interface LocalPlace {
  readonly block: DeclarationMatch<ast.Department>;
  readonly anchor: InsertAnchor;
  readonly blankBefore: boolean;
  readonly blankAfter: boolean;
  /** The block has no children at all (`department x "X" {}`). */
  readonly empty: boolean;
}

/** ID/kind placement, with blank lines separating the new local from its neighbours. */
function localPlace(
  department: DepartmentBlocks,
  declaration: DeclarationMatch<ast.Department>,
  kind: DepartmentDeclarationKind,
  id: string,
): LocalPlace {
  const place = departmentDeclarationPlace(department, declaration, kind, id);
  const empty = childrenOf(place.block.node).length === 0;
  const after =
    place.anchor === "end" || (typeof place.anchor === "object" && "after" in place.anchor);
  return { ...place, blankBefore: !empty && after, blankAfter: !empty && !after, empty };
}

/** The insertion of the declaration (with `leading` above it, then a blank line) at `place`. */
function localInsertion(
  place: LocalPlace,
  declaration: Snippet,
  leading: string | undefined,
): FileEdits {
  const blank: SnippetLine = { depth: 0, text: "" };
  const lines: SnippetLine[] = [
    ...(place.blankBefore ? [blank] : []),
    ...(leading === undefined ? [] : [{ depth: 0, text: leading }, blank]),
    ...snippetLines(declaration),
    ...(place.blankAfter ? [blank] : []),
  ];
  const snippet: Snippet = lines.length === 1 ? (lines[0]?.text ?? "") : lines;
  return {
    file: place.block.file,
    edits: insertStatement(place.block.node, snippet, place.anchor, { multilineBlock: true }),
  };
}

/** `description …` for a present description (a text block for several lines). */
export function descriptionLine(description: string | undefined): Snippet | undefined {
  if (description === undefined) return undefined;
  return prefixed("description ", textLiteral(description.replace(/\r\n?/g, "\n")));
}

/** The keywords the grammar's `Value` takes besides an `Id`. */
const VALUE_KEYWORDS = new Set(["manual", "count", "site", "legalEntity"]);

/**
 * A member of an open value set as the grammar's `Value` takes it: an identifier that is no
 * reserved word, or `manual`, `count`, `site` or `legalEntity`. Else `wrong_kind` with the field and the value.
 */
export function valueText(
  field: "category" | "protocol" | "format",
  value: string,
): string | EditFailure {
  if (isIdentifier(value) && (VALUE_KEYWORDS.has(value) || !reservedWords().has(value)))
    return value;
  return editFailure("wrong_kind", { [field]: value });
}

/** `trigger event` or `trigger schedule "<text>"`. */
export function triggerLine(trigger: Trigger): string {
  return trigger.kind === "schedule"
    ? `trigger schedule ${stringLiteral(trigger.schedule)}`
    : `trigger ${trigger.kind}`;
}

/** The reference texts of the `carries` data, each key once, in the given order. */
function carriesTexts(
  linked: Pick<LinkedWorkspace, "files">,
  site: ast.Department,
  carries: readonly DataKey[],
): string[] | EditFailure {
  const position = statementPosition("CarriesStatement");
  const texts: string[] = [];
  for (const key of [...new Set(carries)]) {
    const text = checkedReference(linked, { node: site }, key, position);
    if (isEditFailure(text)) return text;
    texts.push(text);
  }
  return texts;
}

/** The users in order, each once. */
function uniqueUsers(users: readonly (OrgKey | RoleKey)[]): (OrgKey | RoleKey)[] {
  return [...new Set(users)];
}

/** `true` for the department `org:<id>` itself or one of its roles `role:<id>.<role>`. */
function isOfDepartment(by: OrgKey | RoleKey, id: string): boolean {
  const parsed = parseElementKey(by);
  if (parsed === undefined) return false;
  if (parsed.namespace === "org") return parsed.segments.length === 1 && parsed.segments[0] === id;
  return parsed.namespace === "role" && parsed.segments.length === 2 && parsed.segments[0] === id;
}

/** `true` if any block of the department has a `uses` statement of its own. */
function hasUses(department: DepartmentBlocks): boolean {
  return department.blocks.some(({ node }) => statementsOf(node, ast.isUsesStatement).length > 0);
}
