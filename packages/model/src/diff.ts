import {
  type InstructionWarnings,
  instructionWarningsOf,
  ownInstructionWarnings,
} from "./analysis/work-instructions";
import type { RenamedKeys } from "./diagnostics-delta";
import { compareElementKeys, compareStrings, type ElementKey, type OrgKey } from "./keys";
import { fiscalYearStartOf } from "./measure-data";
import { type CompanyModel, type ElementKind, elementsOfKind, type ModelElement } from "./model";
import { currencyOf } from "./portfolio";
import { isProvenance } from "./source";

/**
 * A model value as the diff reports it: plain JSON with object keys sorted and every provenance
 * left out (steps, lanes and relationships carry their own).
 */
export type DiffValue =
  string | number | boolean | readonly DiffValue[] | { readonly [key: string]: DiffValue };

/**
 * Where a field change is, from the element: field names, then a record key (`["properties",
 * "lifecycle"]`) or the id of a step or lane (`["steps", "Task_check", "system"]`). A step or lane
 * id that occurs more than once gets `#2`, `#3`, … from its second occurrence on (`"s1#2"`).
 */
export type FieldPath = readonly string[];

/**
 * A field set, removed or given another value: `before` is absent when the field was absent (an
 * added property, step or lane, an optional field set), `after` when it is absent now. Whole
 * values: a trigger, a new step with all its fields.
 */
export interface ValueChange {
  readonly type: "value";
  readonly path: FieldPath;
  readonly before?: DiffValue;
  readonly after?: DiffValue;
}

/**
 * The items a list gained and lost, compared as multisets: lists of keys (`carries`, `supports`,
 * `sites`, step `reads`, …), `tags`, `attributes`, `uses` and system `relationships`. The order
 * of these lists means nothing, so a reordered list is no change. Both lists are sorted by their
 * JSON text. A field path (a measure's `time` and `unitPath`, a column's `maps`) is a list of
 * keys whose order is its meaning: it is one value (`ValueChange`), never an items change.
 */
export interface ItemsChange {
  readonly type: "items";
  readonly path: FieldPath;
  readonly added: readonly DiffValue[];
  readonly removed: readonly DiffValue[];
}

/**
 * A list whose written order is a fact, in another order; only reported when the items both sides
 * have stand in a different relative order (added and removed items alone are no order change).
 * - `["steps"]`: the steps of a process without BPMN (the written order is their execution
 *   order); `before` and `after` are the step ids (as in `FieldPath`) of both sides.
 * - `["stages"]`: a process's stages (spec 1.3: the first written per value stream is its
 *   place); `before` and `after` are the stage keys of both sides as written, beside the
 *   `ItemsChange` of the same path for the stages it gained and lost.
 */
export interface OrderChange {
  readonly type: "order";
  readonly path: FieldPath;
  readonly before: readonly string[];
  readonly after: readonly string[];
}

export type FieldChange = ValueChange | ItemsChange | OrderChange;

/** An element on one side of the diff. */
export interface DiffEntry {
  readonly key: ElementKey;
  /** Of the added or changed element (`after`), of the removed one (`before`). */
  readonly kind: ElementKind;
  /**
   * The department whose folder declares the element (`Provenance.department`; `after`, for a
   * removed element `before`). Absent for catalog elements.
   */
  readonly department?: OrgKey;
}

/**
 * An element in both models that differs in anything but provenance, or a renamed element (the
 * `renamedKeys` of `diff`): `key` is its new key, and its fields hold the `key` change.
 */
export interface ChangedElement extends DiffEntry {
  /** Never empty, sorted by path (segment by segment, a field before its parts), then type. */
  readonly fields: readonly FieldChange[];
}

/**
 * A value scale (`propertyScale`, spec §5) that differs. A scale is a catalog declaration without
 * a key, so it is no element: `added` when only `after` declares it, `removed` when only
 * `before` does, `changed` when its values differ. The values are ordered (lowest first, the
 * ranking the capability heatmap grades by), so a value added, removed or in another position is
 * a change. Provenance is ignored: a declaration that only moved is none.
 */
export interface PropertyScaleChange {
  /** The property key, as in `PropertyScale.property`. */
  readonly property: string;
  readonly change: "added" | "removed" | "changed";
  /** The values before, lowest first; absent for an added scale. */
  readonly before?: readonly string[];
  /** The values after, lowest first; absent for a removed scale. */
  readonly after?: readonly string[];
}

/** An effective workspace setting that differs between the models. */
export type WorkspaceSettingChange =
  | { readonly setting: "currency"; readonly before: string; readonly after: string }
  | { readonly setting: "fiscalYearStart"; readonly before: number; readonly after: number }
  | InstructionWarningsChange;

/**
 * Who is told about missing work instructions differs (ADR-0050): for the company, or for one department
 * of `after` with its display name, where `null` is "as the company".
 */
export interface InstructionWarningsChange {
  readonly setting: "workInstructionWarnings";
  readonly department?: OrgKey;
  readonly name?: string;
  readonly before: InstructionWarnings | null;
  readonly after: InstructionWarnings | null;
}

/** The semantic diff of two models, by element key: each list sorted with `compareElementKeys`. */
export interface ModelDiff {
  /** Keys only in `after` (not a renamed element's new key). */
  readonly added: readonly DiffEntry[];
  /** Keys only in `before` (not a renamed element's old key). */
  readonly removed: readonly DiffEntry[];
  readonly changed: readonly ChangedElement[];
  /**
   * The value scales that differ, sorted by property (code-unit order). Absent when none
   * does, never empty, as `CompanyModel.propertyScales` is absent without a declaration: a diff
   * without scale changes reads as before. Count them with the elements (`diffChangeCount` of
   * `@c4visual/api-contract`): a diff with only a scale change is not empty.
   */
  readonly propertyScales?: readonly PropertyScaleChange[];
  /** Effective settings that differ, after resolving defaults. Absent when all agree. */
  readonly workspaceSettings?: readonly WorkspaceSettingChange[];
}

export interface DiffOptions {
  /**
   * The renames of the change (old key → new key, parts included), as `diagnosticsDelta` takes
   * them: the planners' and the F2 rename's `renamedKeys`.
   */
  readonly renamedKeys?: RenamedKeys;
}

/** Processes keep these lists keyed by `id`: their items are diffed field by field. */
const KEYED_LISTS: ReadonlySet<string> = new Set(["steps", "lanes"]);

/**
 * The typed reference fields of a record (an element, a step, a lane): the fields that hold an
 * element key or a list of keys, and the lists of records with fields that hold a key. Free text
 * (`description`, `name`, `purpose`, a relationship's `label`) and `properties` are no references.
 */
interface ReferenceFields {
  readonly keys: ReadonlySet<string>;
  /** List field → the item fields that hold a key. */
  readonly records: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * The fields that hold a measure's `formula` (spec 1.1, `MeasureFormula`): the `measure` key of
   * each operand, at any depth, is a reference.
   */
  readonly formulas: ReadonlySet<string>;
  /**
   * The key fields that hold one field path (a list of keys, `DataPath`): compared as one value,
   * not as a multiset, since the order of its keys is its meaning.
   */
  readonly paths: ReadonlySet<string>;
}

/** Of every element kind; a name means the same reference in each kind that has it. */
const ELEMENT_REFERENCES: ReferenceFields = {
  keys: new Set([
    "by", // measure: field paths (spec 1.1), each a list of keys
    "avoidsSystems", // value stream, stage (spec 1.4): the systems its steps should not run in
    "capabilities", // process
    "carries", // interface
    "consumers", // master data, attribute group
    "department", // process, role, measure, report, document
    "expectsSystems", // value stream, stage (spec 1.4): the systems its steps should run in
    "from", // measure
    "group", // field
    "holds", // table (spec 1.2): what it stores
    "leadingSystems", // master data, attribute group
    "legalEntity", // site
    "loadsFrom", // table (spec 1.2): the tables it loads from
    "maintainedBy", // master data, attribute group
    "maps", // column (spec 1.2): a field path, a list of keys
    "mapsLine", // column: the line a `maps` path is written from through its header
    "measures", // report
    "middleware", // interface
    "notTriggers", // process (spec 1.3): the hand-offs it declines
    "origin", // transaction data
    "owner", // system, master data, interface
    "parent", // module, container, component, attribute group, capability, field, table, column, stage
    "partOf", // department, transaction data (its header)
    "recipients", // report
    "references", // field (a data key), column (spec 1.2: a physical foreign key, a schema key)
    "site", // zone
    "sites", // system, department
    "stages", // process (spec 1.3): its places on value streams
    "source", // interface
    "supports", // system, module
    "system", // report, schema
    "target", // interface
    "time", // measure: a field path (spec 1.1), a list of keys
    "triggers", // process (spec 1.3): its follow-up processes
    "unitField", // field
    "unitPath", // measure: a field path
    "zone", // asset
  ]),
  records: new Map([
    ["describes", new Set(["target"])], // document (spec 1.6)
    ["relationships", new Set(["source", "target"])], // system
    ["uses", new Set(["target"])], // actor, department, role
    ["where", new Set(["path"])], // measure: a filter's field path
  ]),
  formulas: new Set(["formula"]), // measure: its operands
  paths: new Set([
    "maps", // column (spec 1.2)
    "time", // measure (spec 1.1)
    "unitPath", // measure
  ]),
};

const STEP_REFERENCES: ReferenceFields = {
  keys: new Set(["calls", "performer", "reads", "system", "via", "writes"]),
  records: new Map(),
  formulas: new Set(),
  paths: new Set(),
};

const LANE_REFERENCES: ReferenceFields = {
  keys: new Set(["performer"]),
  records: new Map(),
  formulas: new Set(),
  paths: new Set(),
};

const NO_REFERENCES: ReferenceFields = {
  keys: new Set(),
  records: new Map(),
  formulas: new Set(),
  paths: new Set(),
};

/**
 * The name of every typed reference field, sorted (code-unit order): the fields of an
 * element, a step or a lane that hold an element key or a list of keys, the lists of records
 * that hold one (`relationships`, `uses`, `where`) and a measure's `formula`, whose operands hold
 * measure keys (the web reads it as the formula's text, not as one key); the union of `ELEMENT_REFERENCES`, `STEP_REFERENCES` and `LANE_REFERENCES`. The one list for whoever reads a `FieldChange`: `diff` follows renames
 * through these fields, and the web shows their values as elements (by name), so a new reference
 * field is added here once.
 */
export const REFERENCE_FIELD_NAMES: readonly string[] = [
  ...new Set(
    [ELEMENT_REFERENCES, STEP_REFERENCES, LANE_REFERENCES].flatMap((references) => [
      ...references.keys,
      ...references.records.keys(),
      ...references.formulas,
    ]),
  ),
].sort(compareStrings);

/**
 * One typed reference of an element: the key it names and the field that holds it, as a
 * `FieldPath` (`["capabilities"]`, `["uses"]`, `["steps", "Task_check", "system"]`).
 */
export interface ElementReference {
  readonly path: readonly string[];
  readonly key: string;
}

/**
 * Every typed reference of `element`, in field order: the strings of its reference fields
 * (`REFERENCE_FIELD_NAMES`, by the same tables the diff follows renames through), the key fields
 * of their records (a usage's `target`, never its `purpose`), a formula's measure operands, and
 * the same per step and lane. Free text never counts, whatever it holds: a description, a tag, an
 * alias or a property that happens to spell a key (#440).
 */
export function elementReferences(element: ModelElement): ElementReference[] {
  const found: ElementReference[] = [];
  const strings = (value: unknown, path: readonly string[]): void => {
    if (typeof value === "string") found.push({ path, key: value });
    else if (Array.isArray(value)) for (const item of value) strings(item, path);
  };
  const operands = (value: unknown, path: readonly string[]): void => {
    if (!isPlain(value)) return;
    if (typeof value.measure === "string") found.push({ path, key: value.measure });
    if (Array.isArray(value.operands))
      for (const operand of value.operands) operands(operand, path);
  };
  const visit = (record: Plain, references: ReferenceFields, path: readonly string[]): void => {
    for (const [name, value] of Object.entries(record)) {
      const at = [...path, name];
      if (references.keys.has(name)) strings(value, at);
      else if (references.formulas.has(name)) operands(value, at);
      else if (references.records.has(name) && Array.isArray(value)) {
        const fields = references.records.get(name) ?? NONE;
        for (const item of value) {
          if (!isPlain(item)) continue;
          for (const field of fields) strings(item[field], at);
        }
      } else if (KEYED_LISTS.has(name) && isKeyedList(value)) {
        const items = name === "steps" ? STEP_REFERENCES : LANE_REFERENCES;
        for (const item of value) visit(item, items, [...at, item.id as string]);
      }
    }
  };
  visit(asRecord(element), ELEMENT_REFERENCES, []);
  return found;
}

/** An old key → its new key, for the renames the diff applies. */
type Follow = ReadonlyMap<string, string>;

/** A reference value with every old key it holds replaced by its new key. */
type FollowValue = (value: unknown) => unknown;

/**
 * The semantic diff of two compiled models (overview §5): which keys were added and removed, and,
 * for every key in both, which fields changed, with their values. Pure and deterministic: the
 * result depends only on the models' content, not on the order of their elements, object keys or
 * set-like lists, and provenance (file, ranges) is ignored at any depth, so a declaration that only
 * moved is no change.
 *
 * Relations are references by key, so relation changes are field changes of the referencing
 * element: an interface's `source`, a department's `uses`, a step's `system` or `reads`.
 *
 * With `renamedKeys`, a renamed element is one changed element under its new key instead of a
 * removal and an addition: its fields hold a `key` change (`before` the old key, `after` the new
 * one; it stands for the `id`, the key's last segment, which is not reported again) and its other
 * field changes. A pair counts when its old key is in `before` and its new key only in `after` (so
 * a `mapLocal` onto an existing element and a swap are no renames here); of pairs with the same new
 * key the first by old key (code-unit order) counts. A rename consumes the old element: an element
 * `after` declares under the old key again is added.
 *
 * A reference that only follows a rename is no change: a typed reference field (`ReferenceFields`:
 * a part's `parent`, an interface's `source`, a `uses` target, a step's `system` or `reads`, …)
 * whose `before` value, with each renamed old key replaced by its new key, equals its `after`
 * value. Only the renames the diff applies count, so the references of a `mapLocal` or a swap stay
 * changes. A reference that really changed is reported with its original `before` value, and one
 * that reads the same on both sides stays no change (also on an old key `after` declares again).
 * So a rename never adds a field change to a referencing element. Free text and `properties` are
 * compared as written.
 *
 * Value scales (`CompanyModel.propertyScales`) are no elements: the ones that differ are
 * `propertyScales` (`PropertyScaleChange`), by property.
 */
export function diff(
  before: CompanyModel,
  after: CompanyModel,
  options: DiffOptions = {},
): ModelDiff {
  const old = elementsOf(before);
  const next = elementsOf(after);
  const renames = renamesOf(old, next, options.renamedKeys ?? {});
  const renamedFrom = new Set(renames.values());
  const follow: Follow | undefined =
    renames.size === 0 ? undefined : new Map([...renames].map(([to, from]) => [from, to]));
  const added: DiffEntry[] = [];
  const removed: DiffEntry[] = [];
  const changed: ChangedElement[] = [];
  for (const key of sortedKeys(next)) {
    const element = next[key];
    if (element === undefined) continue;
    const from = renames.get(key);
    const previousKey = from ?? (renamedFrom.has(key) ? undefined : key);
    const previous =
      previousKey !== undefined && Object.hasOwn(old, previousKey) ? old[previousKey] : undefined;
    if (previous === undefined) {
      added.push(entryOf(element));
      continue;
    }
    const fields = diffElement(previous, element, from !== undefined, follow);
    if (fields.length > 0) changed.push({ ...entryOf(element), fields });
  }
  for (const key of sortedKeys(old)) {
    const element = old[key];
    if (element === undefined || renamedFrom.has(key)) continue;
    if (next[key] === undefined) removed.push(entryOf(element));
  }
  const propertyScales = diffScales(before.propertyScales, after.propertyScales);
  const workspaceSettings: WorkspaceSettingChange[] = [];
  const beforeCurrency = currencyOf(before);
  const afterCurrency = currencyOf(after);
  if (beforeCurrency !== afterCurrency) {
    workspaceSettings.push({ setting: "currency", before: beforeCurrency, after: afterCurrency });
  }
  const beforeFiscal = fiscalYearStartOf(before);
  const afterFiscal = fiscalYearStartOf(after);
  if (beforeFiscal !== afterFiscal) {
    workspaceSettings.push({
      setting: "fiscalYearStart",
      before: beforeFiscal,
      after: afterFiscal,
    });
  }
  const beforeCompany = instructionWarningsOf(before);
  const afterCompany = instructionWarningsOf(after);
  if (beforeCompany !== afterCompany)
    workspaceSettings.push({
      setting: "workInstructionWarnings",
      before: beforeCompany,
      after: afterCompany,
    });
  for (const { key, name } of elementsOfKind(after, "department")) {
    const own = ownInstructionWarnings(before, key) ?? null;
    const next = ownInstructionWarnings(after, key) ?? null;
    if (own !== next)
      workspaceSettings.push({
        setting: "workInstructionWarnings",
        department: key,
        name,
        before: own,
        after: next,
      });
  }
  return {
    added,
    removed,
    changed,
    ...(propertyScales.length === 0 ? {} : { propertyScales }),
    ...(workspaceSettings.length === 0 ? {} : { workspaceSettings }),
  };
}

/**
 * The value scales that differ, sorted by property: declared on one side only, or with other
 * values or another order of them. Property keys are free text, so they are looked up with
 * `Object.hasOwn`.
 */
function diffScales(
  before: CompanyModel["propertyScales"],
  after: CompanyModel["propertyScales"],
): PropertyScaleChange[] {
  const valuesOf = (scales: CompanyModel["propertyScales"], property: string) =>
    scales !== undefined && Object.hasOwn(scales, property) ? scales[property]?.values : undefined;
  const properties = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  const out: PropertyScaleChange[] = [];
  for (const property of [...properties].sort(compareStrings)) {
    const old = valuesOf(before, property);
    const next = valuesOf(after, property);
    if (old === undefined && next !== undefined) {
      out.push({ property, change: "added", after: [...next] });
    } else if (old !== undefined && next === undefined) {
      out.push({ property, change: "removed", before: [...old] });
    } else if (old !== undefined && next !== undefined && !sameList(old, next)) {
      out.push({ property, change: "changed", before: [...old], after: [...next] });
    }
  }
  return out;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * The renames that apply, new key → old key: the pairs whose old key is in `before` and new key
 * only in `after`, then, until none is added, those whose new key `before` declares but an
 * applied pair renames away (its old element is consumed: two histories that converge on one key,
 * `composeRenames`). For each new key the first by old key counts. Several old keys share a new
 * key when a `mapLocal` maps a local onto an element that is renamed too (`renamedKeysOf`,
 * `composeRenames`): then the pair whose old element is as `local` as the new one counts (the
 * rename of the target, not the map of the local onto it). A swap without such an anchor applies
 * nothing.
 */
export function appliedRenames(
  from: CompanyModel,
  to: CompanyModel,
  renamedKeys: RenamedKeys,
): ReadonlyMap<string, string> {
  return renamesOf(elementsOf(from), elementsOf(to), renamedKeys);
}

const elementsOf = ({ elements }: CompanyModel) =>
  elements as Readonly<Record<string, ModelElement | undefined>>;

/** {@link appliedRenames} of two sets of elements. */
function renamesOf(
  before: Readonly<Record<string, ModelElement | undefined>>,
  after: Readonly<Record<string, ModelElement | undefined>>,
  renamedKeys: RenamedKeys,
): Map<string, string> {
  const keepsLocal = (from: string, to: string) =>
    before[from]?.provenance.local === after[to]?.provenance.local;
  const pairs = Object.entries(renamedKeys)
    .sort(([a], [b]) => compareStrings(a, b))
    .filter(([from, to]) => declared(before, from) && declared(after, to));
  const renames = new Map<string, string>();
  const consumed = new Set<string>();
  for (;;) {
    const eligible = new Map<string, string>();
    for (const [from, to] of pairs) {
      if (renames.has(to) || consumed.has(from)) continue;
      if (declared(before, to) && !consumed.has(to)) continue;
      const best = eligible.get(to);
      if (best === undefined || (!keepsLocal(best, to) && keepsLocal(from, to))) {
        eligible.set(to, from);
      }
    }
    if (eligible.size === 0) return renames;
    for (const [to, from] of eligible) {
      renames.set(to, from);
      consumed.add(from);
    }
  }
}

function declared(elements: Readonly<Record<string, ModelElement | undefined>>, key: string) {
  return Object.hasOwn(elements, key) && elements[key] !== undefined;
}

function sortedKeys(elements: Readonly<Record<string, unknown>>): ElementKey[] {
  return (Object.keys(elements) as ElementKey[]).sort(compareElementKeys);
}

function entryOf(element: ModelElement): DiffEntry {
  const department = element.provenance.department;
  return department === undefined
    ? { key: element.key, kind: element.kind }
    : { key: element.key, kind: element.kind, department };
}

/**
 * The field changes between two versions of one element, sorted. Of a `renamed` element the `key`
 * change stands for the `id` (the key's last segment), so no `id` change is reported.
 */
function diffElement(
  before: ModelElement,
  after: ModelElement,
  renamed: boolean,
  follow: Follow | undefined,
): FieldChange[] {
  const out: FieldChange[] = [];
  const context: RecordContext = {
    element: true,
    skip: renamed ? IDENTITY : NONE,
    references: ELEMENT_REFERENCES,
    follow,
  };
  diffRecord([], asRecord(before), asRecord(after), out, context);
  if (
    after.kind === "process" &&
    before.kind === "process" &&
    after.bpmnFile === undefined &&
    before.bpmnFile === undefined
  ) {
    const order = orderChange(before.steps, after.steps);
    if (order !== undefined) out.push(order);
  }
  if (after.kind === "process" && before.kind === "process") {
    const order = stageOrderChange(before.stages, after.stages, follow);
    if (order !== undefined) out.push(order);
  }
  return out.sort(compareFieldChanges);
}

type Plain = Readonly<Record<string, unknown>>;

const NONE: ReadonlySet<string> = new Set();
/** The fields a renamed element's `key` change stands for. */
const IDENTITY: ReadonlySet<string> = new Set(["id"]);

function isPlain(value: unknown): value is Plain {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: object): Plain {
  return value as Plain;
}

/** How `diffRecord` compares a record's fields. */
interface RecordContext {
  /** An element (its `steps` and `lanes` are keyed lists), not a step, lane or `properties`. */
  readonly element: boolean;
  /** Fields not compared (a renamed element's `id`). */
  readonly skip: ReadonlySet<string>;
  readonly references: ReferenceFields;
  /** Absent without renames. */
  readonly follow: Follow | undefined;
}

/**
 * Compares the fields of a record (an element, a step or lane): `properties` entry by entry,
 * `steps` and `lanes` (at element level) item by item, a field path (`ReferenceFields.paths`) as
 * one value, other lists as multisets, everything else as whole values. An `undefined` field
 * counts as absent. A reference field's `before` value follows the renames first (`followOf`).
 */
function diffRecord(
  path: FieldPath,
  before: Plain,
  after: Plain,
  out: FieldChange[],
  context: RecordContext,
): void {
  const { element, skip, references, follow } = context;
  const fields = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const field of [...fields].sort(compareStrings)) {
    if (skip.has(field)) continue;
    const old = before[field];
    const next = after[field];
    if (isProvenance(field, old) || isProvenance(field, next)) continue;
    const at = [...path, field];
    if (field === "properties" && isPlain(old) && isPlain(next)) {
      diffRecord(at, old, next, out, PLAIN_RECORD);
    } else if (element && KEYED_LISTS.has(field) && isKeyedList(old) && isKeyedList(next)) {
      const items = field === "steps" ? STEP_REFERENCES : LANE_REFERENCES;
      diffKeyed(at, old, next, out, { ...PLAIN_RECORD, references: items, follow });
    } else if (Array.isArray(old) && Array.isArray(next) && !references.paths.has(field)) {
      const items = itemsChange(at, old, next, followOf(field, references, follow));
      if (items !== undefined) out.push(items);
    } else {
      const value = valueChange(at, old, next, followOf(field, references, follow));
      if (value !== undefined) out.push(value);
    }
  }
}

/** A step, a lane or `properties`: no keyed lists, no references until a caller names them. */
const PLAIN_RECORD: RecordContext = {
  element: false,
  skip: NONE,
  references: NO_REFERENCES,
  follow: undefined,
};

/**
 * How a field's values follow the renames: a key field's key (or each key of its list), a record
 * list's items with their key fields. `undefined` for a field that holds no reference, or without
 * renames.
 */
function followOf(
  field: string,
  references: ReferenceFields,
  follow: Follow | undefined,
): FollowValue | undefined {
  if (follow === undefined) return undefined;
  // A key, or a list of keys (a measure's field path, spec 1.1: `time`, a `by` item, a `where`
  // item's `path`), key by key.
  const key = (value: unknown): unknown =>
    typeof value === "string"
      ? (follow.get(value) ?? value)
      : Array.isArray(value)
        ? value.map((item) => (typeof item === "string" ? (follow.get(item) ?? item) : item))
        : value;
  if (references.keys.has(field)) return key;
  if (references.formulas.has(field)) return (value) => followFormula(value, follow);
  const keyFields = references.records.get(field);
  if (keyFields === undefined) return undefined;
  return (value) => {
    if (!isPlain(value)) return value;
    const result: Record<string, unknown> = { ...value };
    for (const name of keyFields) if (Object.hasOwn(value, name)) result[name] = key(value[name]);
    return result;
  };
}

/**
 * A `formula` (`MeasureFormula`, spec 1.1) with each operand's `measure` key replaced by its new
 * key. A formula nests only as deep as its written parentheses (at most 32 levels, C4V-SYN-007),
 * so the recursion is shallow; anything that is no formula part stays as it is.
 */
function followFormula(value: unknown, follow: Follow): unknown {
  if (!isPlain(value)) return value;
  const measure = value.measure;
  if (typeof measure === "string") return { ...value, measure: follow.get(measure) ?? measure };
  const operands = value.operands;
  if (!Array.isArray(operands)) return value;
  return { ...value, operands: operands.map((operand) => followFormula(operand, follow)) };
}

/**
 * The change of one value, `undefined` when both sides are equal. With `followed`, a `before`
 * that equals `after` once it follows the renames is no change either; a change keeps the
 * original `before`.
 */
function valueChange(
  path: FieldPath,
  before: unknown,
  after: unknown,
  followed?: FollowValue,
): ValueChange | undefined {
  const old = before === undefined ? undefined : canonical(before);
  const next = after === undefined ? undefined : canonical(after);
  if (old === undefined && next === undefined) return undefined;
  if (old !== undefined && next !== undefined) {
    if (text(old) === text(next)) return undefined;
    if (followed !== undefined && text(canonical(followed(before))) === text(next)) {
      return undefined;
    }
  }
  return {
    type: "value",
    path,
    ...(old === undefined ? {} : { before: old }),
    ...(next === undefined ? {} : { after: next }),
  };
}

/**
 * Multiset difference by JSON text; `undefined` when both lists hold the same items. With
 * `followed`, an item of `before` is matched as it is written first (as `valueChange` does: an
 * item that reads the same on both sides is no change, also on an old key `after` declares again),
 * then as it reads once it follows the renames; a removed item keeps its original value.
 */
function itemsChange(
  path: FieldPath,
  before: readonly unknown[],
  after: readonly unknown[],
  followed?: FollowValue,
): ItemsChange | undefined {
  // The items of `after` no item of `before` is matched with yet, by JSON text.
  const open = new Map<string, { value: DiffValue; count: number }>();
  for (const item of after) {
    const value = canonical(item);
    const key = text(value);
    open.set(key, { value, count: (open.get(key)?.count ?? 0) + 1 });
  }
  const take = (key: string): boolean => {
    const known = open.get(key);
    if (known === undefined || known.count === 0) return false;
    known.count -= 1;
    return true;
  };
  const unmatched = before
    .map((item) => ({ item, value: canonical(item) }))
    .filter(({ value }) => !take(text(value)));
  const removed = (
    followed === undefined
      ? unmatched
      : unmatched.filter(({ item }) => !take(text(canonical(followed(item)))))
  ).map(({ value }) => value);
  const added: DiffValue[] = [];
  for (const { value, count } of open.values()) {
    for (let i = 0; i < count; i += 1) added.push(value);
  }
  if (added.length === 0 && removed.length === 0) return undefined;
  return { type: "items", path, added: sortValues(added), removed: sortValues(removed) };
}

type Keyed = readonly (Plain & { readonly id: string })[];

function isKeyedList(value: unknown): value is Keyed {
  return (
    Array.isArray(value) && value.every((item) => isPlain(item) && typeof item.id === "string")
  );
}

/** Items by id, the second and later occurrence of an id as `id#2`, `id#3`, …, in list order. */
function byId<T extends { readonly id: string }>(items: readonly T[]): Map<string, T> {
  const result = new Map<string, T>();
  const seen = new Map<string, number>();
  for (const item of items) {
    const count = (seen.get(item.id) ?? 0) + 1;
    seen.set(item.id, count);
    result.set(count === 1 ? item.id : `${item.id}#${count}`, item);
  }
  return result;
}

function diffKeyed(
  path: FieldPath,
  before: Keyed,
  after: Keyed,
  out: FieldChange[],
  context: RecordContext,
): void {
  const old = byId(before);
  const next = byId(after);
  for (const id of [...new Set([...old.keys(), ...next.keys()])].sort(compareStrings)) {
    const a = old.get(id);
    const b = next.get(id);
    if (a !== undefined && b !== undefined) diffRecord([...path, id], a, b, out, context);
    else {
      const value = valueChange([...path, id], a, b);
      if (value !== undefined) out.push(value);
    }
  }
}

/** The step order, if the steps both sides have are in a different relative order. */
function orderChange(
  before: readonly { readonly id: string }[],
  after: readonly { readonly id: string }[],
): OrderChange | undefined {
  const old = [...byId(before).keys()];
  const next = [...byId(after).keys()];
  const inOld = new Set(old);
  const inNext = new Set(next);
  const a = old.filter((id) => inNext.has(id));
  const b = next.filter((id) => inOld.has(id));
  if (a.every((id, index) => b[index] === id)) return undefined;
  return { type: "order", path: ["steps"], before: old, after: next };
}

/**
 * The order of a process's stages, if the stages both sides have stand in a different relative
 * order: the first stage written per value stream is the process's place (C4V-VS-002, the
 * process map), so the written order is a fact. Any change of it is reported, also one that
 * leaves every place where it was. The stages are paired as `itemsChange` pairs them (as written
 * first, then as `before` reads once it follows the renames; a stage written twice occurrence by
 * occurrence); added and removed stages are the items change beside it and no order change.
 */
function stageOrderChange(
  before: readonly string[],
  after: readonly string[],
  follow: Follow | undefined,
): OrderChange | undefined {
  // The positions in `after` no stage of `before` is paired with yet, by key.
  const open = new Map<string, number[]>();
  after.forEach((key, index) => {
    const positions = open.get(key);
    if (positions === undefined) open.set(key, [index]);
    else positions.push(index);
  });
  const paired: (number | undefined)[] = before.map((key) => open.get(key)?.shift());
  if (follow !== undefined) {
    before.forEach((key, index) => {
      if (paired[index] !== undefined) return;
      const renamed = follow.get(key);
      if (renamed !== undefined) paired[index] = open.get(renamed)?.shift();
    });
  }
  const common = paired.filter((position) => position !== undefined);
  if (common.every((position, index) => index === 0 || position > (common[index - 1] as number))) {
    return undefined;
  }
  return { type: "order", path: ["stages"], before: [...before], after: [...after] };
}

/** Plain JSON: object keys sorted, provenance and `undefined` fields left out. */
function canonical(value: unknown): DiffValue {
  if (Array.isArray(value)) return value.map(canonical);
  if (isPlain(value)) {
    // Own data properties also for free-text keys such as `__proto__` (`properties`).
    const entries: [string, DiffValue][] = [];
    for (const key of Object.keys(value).sort(compareStrings)) {
      const nested = value[key];
      if (nested === undefined || isProvenance(key, nested)) continue;
      entries.push([key, canonical(nested)]);
    }
    return Object.fromEntries(entries);
  }
  return value as DiffValue;
}

function text(value: DiffValue): string {
  return JSON.stringify(value);
}

function sortValues(values: DiffValue[]): DiffValue[] {
  return values
    .map((value) => ({ value, key: text(value) }))
    .sort((a, b) => compareStrings(a.key, b.key))
    .map(({ value }) => value);
}

const TYPE_ORDER: Readonly<Record<FieldChange["type"], number>> = { value: 0, items: 1, order: 2 };

function compareFieldChanges(a: FieldChange, b: FieldChange): number {
  return comparePaths(a.path, b.path) || TYPE_ORDER[a.type] - TYPE_ORDER[b.type];
}

/** Segment by segment; a path comes before the paths it is a prefix of. */
function comparePaths(a: FieldPath, b: FieldPath): number {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const order = compareStrings(a[i] as string, b[i] as string);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}
