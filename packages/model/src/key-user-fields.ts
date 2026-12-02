import { type EditOperationOf, elementFieldKind, type InterviewOperation } from "./edit";
import { parseElementKey } from "./keys";
import type { CompanyModel, ModelElement } from "./model";

// ADR-0041's key-user field exception on a compiled model: which field
// operations a key user may send and whose data their targets are. The server's authorization
// (`apps/server/src/write/maintained-by.ts`) and the interview's draft tools
// (`packages/mcp`) ask the same questions, so the answers live here once.

/** A key-user field operation of ADR-0041: `addField`, or `setElementField` on a field. */
export type KeyUserFieldOperation =
  | EditOperationOf<"addField">
  | EditOperationOf<"setElementField">;

/**
 * The fields of a key user's `addField` (ADR-0041 "Which operations and attributes"): the id, the
 * display name, the meaning, the code list, the aliases and the caveats; never `type`,
 * `keyField`, `unit`, `unitField` or `references`.
 */
export const KEYUSER_ADD_FIELD: ReadonlySet<string> = new Set([
  "op",
  "data",
  "id",
  "name",
  "description",
  "values",
  "aliases",
  "caveats",
]);

/**
 * The fields of a key user's `setElementField` on an existing field (ADR-0041): its meaning, its
 * code list, its aliases and its caveats; never its display name, `type`, `keyField`, `unit`,
 * `unitField` or `references`.
 */
export const KEYUSER_SET_FIELD: ReadonlySet<string> = new Set([
  "op",
  "element",
  "description",
  "values",
  "aliases",
  "caveats",
]);

/**
 * The operation as a key-user field operation of ADR-0041: an `addField`, or a `setElementField`
 * whose key addresses a field, that sets only what a key user may (`KEYUSER_ADD_FIELD`,
 * `KEYUSER_SET_FIELD`). The check reads the operation's own fields, never a re-plan. `undefined`
 * for every other operation, and for one that sets an attribute that stays with IT.
 */
export function keyUserFieldOperation(
  operation: InterviewOperation,
): KeyUserFieldOperation | undefined {
  const allowed =
    operation.op === "addField"
      ? KEYUSER_ADD_FIELD
      : operation.op === "setElementField" && elementFieldKind(operation.element) === "field"
        ? KEYUSER_SET_FIELD
        : undefined;
  if (allowed === undefined) return undefined;
  const set = Object.entries(operation)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);
  if (!set.every((key) => allowed.has(key))) return undefined;
  return operation as KeyUserFieldOperation;
}

function elementOf(model: CompanyModel, key: string): ModelElement | undefined {
  return (model.elements as Readonly<Record<string, ModelElement | undefined>>)[key];
}

/** Declared in a `catalog/` file, not in a department's (no `local` data, ADR-0041). */
function inCatalog(element: ModelElement): boolean {
  const [root, ...rest] = element.provenance.file.split("/");
  return root === "catalog" && rest.length > 0 && element.provenance.department === undefined;
}

function elementsOf(model: CompanyModel): ModelElement[] {
  return Object.values(model.elements) as ModelElement[];
}

/** Whether a master-data object has explicit groups (then it has no implicit group, spec §8). */
function hasGroups(model: CompanyModel, object: string): boolean {
  return elementsOf(model).some(
    (element) => element.kind === "attributeGroup" && element.parent === object,
  );
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Department ids of org keys (`org:vertrieb` → `vertrieb`), sorted, each once. */
function departmentIds(keys: readonly string[]): string[] {
  const ids = new Set<string>();
  for (const key of keys) {
    const parsed = parseElementKey(key);
    const id =
      parsed?.namespace === "org" && parsed.segments.length === 1 ? parsed.segments[0] : undefined;
    if (id !== undefined) ids.add(id);
  }
  return [...ids].sort(compareStrings);
}

/**
 * The department ids whose own process steps write transaction data `data` or, through its
 * `partOf` chain, one of its headers (a step writing a header writes its lines, ADR-0040 §7),
 * sorted. Reading, carrying or the `origin` do not count (ADR-0041).
 */
function writingDepartments(model: CompanyModel, data: string): string[] {
  const records = new Set<string>();
  for (let key: string | undefined = data; key !== undefined && !records.has(key); ) {
    const element = elementOf(model, key);
    if (element?.kind !== "transactionData") break;
    records.add(key);
    key = element.partOf;
  }
  const writers: string[] = [];
  for (const element of elementsOf(model)) {
    if (element.kind !== "process") continue;
    if (element.steps.some((step) => step.writes.some((written) => records.has(written))))
      writers.push(element.department);
  }
  return departmentIds(writers);
}

/**
 * The department ids whose data a field holder is (ADR-0041 "Which data"), on `model`: a catalog
 * attribute group by its `maintainedBy`, a catalog master-data object without groups by its
 * object-level `maintainedBy` (its implicit group), catalog transaction data by the departments
 * whose own process steps write it or a header of it. Sorted; empty for anything else (a local
 * object, an object with groups at object level, an unknown key).
 */
export function fieldHolderDepartments(model: CompanyModel, holder: string): string[] {
  const element = elementOf(model, holder);
  if (element === undefined || !inCatalog(element)) return [];
  switch (element.kind) {
    case "attributeGroup":
      return departmentIds(element.maintainedBy);
    case "masterData":
      return hasGroups(model, element.key) ? [] : departmentIds(element.maintainedBy);
    case "transactionData":
      return writingDepartments(model, element.key);
    default:
      return [];
  }
}

/**
 * The department ids whose data a field operation's target is, on `model` (the files the
 * operation is planned on, never the batch's result, ADR-0041): an `addField`'s `data`, a
 * `setElementField`'s field by the group it is declared in (else its object). Sorted; empty when
 * the field is not declared in the catalog or its holder is nobody's.
 *
 * `declaredOn` is where a field that `model` lacks is looked up (on a change proposal: its head,
 * where an earlier save added the field, while `model` is its merge base). Only the field's
 * holder comes from there; whose data the holder is, is read on `model`, and a field `model`
 * declares keeps its holder there.
 */
export function fieldOperationDepartments(
  model: CompanyModel,
  operation: KeyUserFieldOperation,
  declaredOn?: CompanyModel,
): string[] {
  if (operation.op === "addField") return fieldHolderDepartments(model, operation.data);
  const field =
    elementOf(model, operation.element) ??
    (declaredOn === undefined ? undefined : elementOf(declaredOn, operation.element));
  if (field?.kind !== "field" || !inCatalog(field)) return [];
  return fieldHolderDepartments(model, field.group ?? field.parent);
}
