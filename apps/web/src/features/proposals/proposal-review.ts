/**
 * The review page of one proposal without React: the merge check, where "In den Ansichten
 * öffnen" leads, how field changes of the semantic diff read, and the timeline entries. The page
 * (`proposal-review-page.tsx`), the actions (web-proposal-actions) and the tests share them.
 */
import type {
  MergeConflictKind,
  ProposalDetail,
  ProposalEvent,
  ProposalReview,
  ProposalSummary,
} from "@c4visual/api-contract";
import {
  type DiffValue,
  type ElementKind,
  type FieldChange,
  type FilterOperator,
  formulaText,
  isElementKey,
  isReviewStatus,
  type MeasureFormula,
  type ModelDiff,
  type PropertyScaleChange,
  REFERENCE_FIELD_NAMES,
} from "@c4visual/model";

/**
 * Whether the proposal can be merged now, and why not (docs/design/README.md "Prüfung",
 * Übernahme): `ready` (open, no conflict, no new error), `conflict` (an Expert refreshes first),
 * `errors` (the merge result brings `count` new errors to the target), `targetGone` (the target
 * branch no longer exists), `closed` (merged, declined or withdrawn). `canMerge` of the review is
 * the server's verdict; the state only says which reason to name.
 */
export type MergeCheck =
  | { readonly state: "ready" }
  | { readonly state: "conflict"; readonly files: number }
  | { readonly state: "errors"; readonly count: number }
  | { readonly state: "targetGone" }
  | { readonly state: "closed" };

/** New errors among the review's introduced findings. */
export function introducedErrors(review: Pick<ProposalReview, "diagnostics">): number {
  return review.diagnostics.introduced.filter((diagnostic) => diagnostic.severity === "error")
    .length;
}

export function mergeCheck(
  review: Pick<
    ProposalReview,
    "status" | "targetHead" | "mergeable" | "conflicts" | "canMerge" | "diagnostics"
  >,
): MergeCheck {
  if (review.status !== "open") return { state: "closed" };
  if (review.targetHead === null) return { state: "targetGone" };
  if (!review.mergeable) return { state: "conflict", files: review.conflicts.length };
  if (review.canMerge) return { state: "ready" };
  return { state: "errors", count: introducedErrors(review) };
}

/**
 * The 12px reason next to a disabled "Übernehmen" ("Erst aktualisieren: Konflikt mit main"), as
 * an i18n key of `proposals.review.mergeReason` with its params; `undefined` when it can merge.
 */
export function mergeReason(
  check: MergeCheck,
  target: string,
):
  | {
      readonly key: `proposals.review.mergeReason.${"conflict" | "errors" | "targetGone" | "closed"}`;
      readonly params: { readonly target: string; readonly count?: number };
    }
  | undefined {
  switch (check.state) {
    case "ready":
      return undefined;
    case "errors":
      return { key: "proposals.review.mergeReason.errors", params: { target, count: check.count } };
    default:
      return { key: `proposals.review.mergeReason.${check.state}`, params: { target } };
  }
}

/**
 * Where "In den Ansichten öffnen" leads: the branch while the proposal is open, its (archived)
 * head commit once it is closed (ADR-0023: closed proposals have no branch, commit ids are refs
 * of the views).
 */
export function viewsRef(proposal: Pick<ProposalSummary, "status" | "ref" | "head">): string {
  return proposal.status === "open" ? proposal.ref : proposal.head;
}

/** The merge commit of a merged proposal, from its timeline: also of a merge the server found after a restore. */
export function mergeCommit(proposal: Pick<ProposalDetail, "events">): string | undefined {
  for (const event of proposal.events) {
    if (event.type === "merged") return event.commit;
    if (event.type === "reconciled" && event.status === "merged") return event.commit;
  }
  return undefined;
}

/**
 * Where the findings delta's `file:line` links lead: the editor at the commit of each
 * side, a new finding's on the "to" side and a fixed one's on the "from" side. Only when the review
 * compares commits that exist: `head` (the merge base → the proposal head) and `merged` (the
 * merge's first parent → the merge commit). A clean open proposal's "to" side is the merge result,
 * which has no ref, so `merge` links nothing and every source stays plain text.
 */
export function deltaSourceRefs(
  review: Pick<ProposalReview, "compared" | "head" | "from">,
  proposal: Pick<ProposalDetail, "events">,
): { readonly introduced: string | undefined; readonly resolved: string | undefined } | undefined {
  if (review.compared === "merge") return undefined;
  const to = review.compared === "head" ? review.head : mergeCommit(proposal);
  return { introduced: to, resolved: review.from ?? undefined };
}

/** The event that closed the proposal (merged, declined, withdrawn or reconciled), if any. */
export function closingEvent(proposal: Pick<ProposalDetail, "events">): ProposalEvent | undefined {
  return proposal.events.findLast(
    (event) =>
      event.type === "merged" ||
      event.type === "declined" ||
      event.type === "withdrawn" ||
      event.type === "reconciled",
  );
}

/** The label of each conflict kind (`MERGE_CONFLICT_KINDS`). */
export const CONFLICT_LABELS = {
  content: "proposals.review.conflict.content",
  "add-add": "proposals.review.conflict.addAdd",
  "modify-delete": "proposals.review.conflict.modifyDelete",
  "file-directory": "proposals.review.conflict.fileDirectory",
  rename: "proposals.review.conflict.rename",
  other: "proposals.review.conflict.other",
} as const satisfies Record<MergeConflictKind, string>;

// --- Field lines of the semantic diff ------------------------------------------------------------

/**
 * Fields whose label is `explore.element.fact.<name>` (the element panel's), so a field reads the
 * same in the panel and in the review.
 */
const FACT_FIELDS: ReadonlySet<string> = new Set([
  "assetKind",
  "attributes",
  "bpmnFile",
  "businessKey",
  "capabilities",
  "carries",
  "category",
  "consumers",
  "count",
  "database",
  "department",
  "describes",
  "dialect",
  "documentKind",
  "file",
  "format",
  "legalEntity",
  "level",
  "landing",
  "maintainedBy",
  "middleware",
  "origin",
  "owner",
  "parent",
  "partOf",
  "protocol",
  "site",
  "sites",
  "source",
  "steps",
  "supports",
  "system",
  "tags",
  "target",
  "technology",
  "trigger",
  "uses",
  "vendor",
  "via",
  "zone",
]);

/**
 * Fields with a label of their own under `proposals.review.field.<name>`; the fields of a KPI, a
 * report and a field (spec 1.1) and of a table and a column (spec 1.2) among them, so none of them
 * reads as its model name.
 */
const REVIEW_FIELDS: ReadonlySet<string> = new Set([
  "aggregation",
  "aliases",
  "avoidsCategories",
  "avoidsSystems",
  "bidirectional",
  "by",
  "calls",
  "caveats",
  "city",
  "content",
  "datatype",
  "dbt",
  "description",
  "direction",
  "expectsCategories",
  "expectsSystems",
  "external",
  "formula",
  "from",
  "grain",
  "group",
  "guidelines",
  "history",
  "holds",
  "holdsOrg",
  "key",
  "keyColumn",
  "keyField",
  "label",
  "lanes",
  "leadingSystems",
  "loadsFrom",
  "manual",
  "maps",
  "mapsLine",
  "measures",
  "name",
  "notTriggers",
  "order",
  "overTime",
  "performer",
  "properties",
  "purpose",
  "questions",
  "reads",
  "recipients",
  "references",
  "relationships",
  "snapshot",
  "stages",
  "surrogate",
  "tableKind",
  "targetValue",
  "time",
  "triggers",
  "type",
  "unit",
  "unitField",
  "unitPath",
  "url",
  "values",
  "where",
  "writes",
]);

/**
 * The physical details of a schema, a table and a column: a schema's database, dialect and landing,
 * a table's dbt model and a column's datatype. Physical names stay in Expert mode, so the
 * review and the change list show them there only; the DSL text stays as in every review.
 */
const TECHNICAL_FIELDS: Readonly<Partial<Record<string, ReadonlySet<string>>>> = {
  schema: new Set(["database", "dialect", "landing"]),
  table: new Set(["dbt"]),
  column: new Set(["datatype"]),
};

/** Whether a field of an element of `kind` is a physical detail (`TECHNICAL_FIELDS`). */
export function isTechnicalField(kind: string, path: readonly string[]): boolean {
  const [field] = path;
  return field !== undefined && TECHNICAL_FIELDS[kind]?.has(field) === true;
}

/**
 * The field lines a mode shows of an element of `kind`: every one in Expert mode (`technical`),
 * else without the physical details.
 */
export function shownFields<T extends { readonly path: readonly string[] }>(
  fields: readonly T[],
  kind: string,
  technical: boolean,
): readonly T[] {
  return technical ? fields : fields.filter((field) => !isTechnicalField(kind, field.path));
}

/** The i18n key of one field name; `undefined` for a field without a label (shown as written). */
export function fieldNameKey(name: string): string | undefined {
  if (FACT_FIELDS.has(name)) return `explore.element.fact.${name}`;
  if (REVIEW_FIELDS.has(name)) return `proposals.review.field.${name}`;
  return undefined;
}

/**
 * One segment of a field label: a field name (`count`), a step or lane of a process, or a property
 * key. The page turns each into text and joins them with " · ".
 */
export type FieldLabelPart =
  | { readonly kind: "field"; readonly name: string }
  | { readonly kind: "step"; readonly id: string }
  | { readonly kind: "lane"; readonly id: string }
  | { readonly kind: "property"; readonly key: string };

/** A repeated step or lane id carries `#2`, `#3` (`FieldPath`); its name is the first one's. */
export function baseId(id: string): string {
  return id.replace(/#\d+$/, "");
}

/**
 * The label of a field path, part by part: `["count"]` → Personen; `["properties", "lifecycle"]`
 * → Eigenschaft lifecycle; `["steps", "Task_check", "system"]` → Schritt <name> · System.
 */
export function fieldLabelParts(path: readonly string[]): FieldLabelPart[] {
  const parts: FieldLabelPart[] = [];
  let index = 0;
  while (index < path.length) {
    const segment = path[index] as string;
    const next = path[index + 1];
    if ((segment === "steps" || segment === "lanes") && next !== undefined) {
      parts.push({ kind: segment === "steps" ? "step" : "lane", id: next });
      index += 2;
    } else if (segment === "properties" && next !== undefined) {
      parts.push({ kind: "property", key: next });
      index += 2;
    } else {
      parts.push({ kind: "field", name: segment });
      index += 1;
    }
  }
  return parts;
}

/** A process's `review_status` property (#402). */
function isReviewStatusField(kind: ElementKind, path: readonly string[]): boolean {
  return (
    kind === "process" &&
    path.length === 2 &&
    path[0] === "properties" &&
    path[1] === "review_status"
  );
}

/** Only field positions count: a BPMN node can itself be named properties. */
function isPropertyField(path: readonly string[]): boolean {
  return (
    path[0] === "properties" ||
    ((path[0] === "steps" || path[0] === "lanes") && path[2] === "properties")
  );
}

/** Enum sets of fields whose values are DSL keywords (`enums:<set>.<value>`), by element kind. */
export function enumSetOf(kind: ElementKind, path: readonly string[]): string | undefined {
  if (isPropertyField(path)) return undefined;
  const field = path.at(-1);
  if (field === "category") {
    if (kind === "system") return "systemCategory";
    if (kind === "process") return "processCategory";
    return undefined;
  }
  if (field === "snapshot" && kind === "transactionData") return "snapshotKind";
  if (kind === "measure") {
    if (field === "aggregation") return "measureAggregation";
    if (field === "overTime") return "overTimeAggregation";
    if (field === "direction") return "measureDirection";
  }
  if (field === "type" && kind === "field") return "fieldType";
  if (field === "history" && kind === "column") return "history";
  if (field === "tableKind" && kind === "table") return "tableKind";
  if (field === "documentKind" && kind === "document") return "documentKind";
  // A schema's `dialect` by its product name, a table's `holdsOrg` by the org kind's.
  if (field === "dialect" && kind === "schema") return "dialect";
  if (field === "holdsOrg" && kind === "table") return "elementKind";
  if (field === "assetKind" || field === "format" || field === "protocol" || field === "level") {
    return field;
  }
  return undefined;
}

/** A diff value as the page shows it. */
export type ShownValue =
  | { readonly kind: "text"; readonly text: string }
  /**
   * An element by key; a `uses` item also carries its statement's purpose text, a document's
   * `describes` item the id of the process's step (shown by name, in Expert mode by its id).
   */
  | {
      readonly kind: "element";
      readonly key: string;
      readonly purpose?: string;
      readonly step?: string;
    }
  | {
      readonly kind: "relationship";
      readonly source: string;
      readonly target: string;
      readonly label?: string;
      readonly technology?: string;
    }
  | { readonly kind: "enum"; readonly set: string; readonly value: string | number }
  | { readonly kind: "boolean"; readonly value: boolean }
  /** An interface trigger: its kind (`enums:trigger`) and a schedule's text. */
  | { readonly kind: "trigger"; readonly trigger: string; readonly schedule?: string }
  /**
   * A field path of a measure (`time`, a `by` item, `unitPath`; spec 1.1): its fields' keys from
   * the start field on, one per `->` hop. By name (Expert: as the DSL writes it, `fieldPathText`).
   */
  | { readonly kind: "path"; readonly keys: readonly string[] }
  /** A `where` filter of a measure: its path, `in` or `notIn` (`enums:filterOperator`), values. */
  | {
      readonly kind: "filter";
      readonly path: readonly string[];
      readonly operator: FilterOperator;
      readonly values: readonly string[];
    }
  /** A whole list of paths or filters (a `by` or `where` set at once): each item as above. */
  | { readonly kind: "list"; readonly items: readonly ShownValue[] }
  /** A record (a whole new step or an unknown shape): its `name`, else its JSON for Experts. */
  | { readonly kind: "record"; readonly name?: string; readonly json: string };

function isRecord(value: DiffValue): value is { readonly [key: string]: DiffValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The fields whose values are element keys: the model's one list (`REFERENCE_FIELD_NAMES`, the
 * fields `diff` follows renames through), so a new reference field reads as an element
 * here without a second list to extend.
 */
const REFERENCE_FIELDS: ReadonlySet<string> = new Set(REFERENCE_FIELD_NAMES);

/**
 * The key change of a renamed element (`diff` with `renamedKeys`): old key → new key,
 * shown as elements (by name, Expert: by key) like a reference.
 */
function isRenameField(path: readonly string[]): boolean {
  return path.length === 1 && path[0] === "key";
}

/**
 * A renamed element whose old and new key read the same (`name`: Management and KeyUser labels):
 * an F2 rename of `plm` to `plm_system` that keeps "PLM". Outside Expert mode its line reads
 * "Kennung geändert" instead of "PLM → PLM"; Expert mode keeps both keys.
 */
export function isSameNameRename(change: FieldChange, name: (key: string) => string): boolean {
  if (change.type !== "value" || !isRenameField(change.path)) return false;
  const { before, after } = change;
  return (
    typeof before === "string" &&
    typeof after === "string" &&
    isElementKey(before) &&
    isElementKey(after) &&
    name(before) === name(after)
  );
}

/** A measure's formula in a diff: a number, a measure or an operation (`operands`, `operators`). */
function isFormula(
  value: Record<string, unknown>,
): value is MeasureFormula & Record<string, unknown> {
  return (
    typeof value.number === "string" ||
    typeof value.measure === "string" ||
    Array.isArray(value.operands)
  );
}

/** A measure's field path in a diff: a non-empty list of element keys. */
function isPath(value: DiffValue): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === "string" && isElementKey(item))
  );
}

/** A measure's `where` filter in a diff (`MeasureFilter`). */
function filterOf(value: DiffValue): Extract<ShownValue, { kind: "filter" }> | undefined {
  if (!isRecord(value)) return undefined;
  const { path, operator, values } = value;
  if (path === undefined || !isPath(path)) return undefined;
  if (operator !== "in" && operator !== "notIn") return undefined;
  if (!Array.isArray(values) || !values.every((item) => typeof item === "string")) {
    return undefined;
  }
  return { kind: "filter", path, operator, values: values as readonly string[] };
}

/** The fields of a measure that hold one field path (spec 1.1). */
const PATH_FIELDS: ReadonlySet<string> = new Set(["time", "unitPath"]);

/**
 * A measure's path fields: `time` and `unitPath` hold one path, `by` a list of paths and
 * `where` a list of filters; an item of `by` or `where` (an items change) is one of them.
 * `undefined` for any other field or shape.
 */
function measureValue(
  value: DiffValue,
  kind: ElementKind,
  path: readonly string[],
): ShownValue | undefined {
  if (kind !== "measure" || path.length !== 1) return undefined;
  const field = path[0];
  if ((PATH_FIELDS.has(field ?? "") || field === "by") && isPath(value)) {
    return { kind: "path", keys: value };
  }
  if (field === "by" && Array.isArray(value) && value.length > 0 && value.every(isPath)) {
    return { kind: "list", items: value.map((keys) => ({ kind: "path", keys })) };
  }
  if (field === "where") {
    const filter = filterOf(value);
    if (filter !== undefined) return filter;
    if (Array.isArray(value) && value.length > 0) {
      const filters = value.map(filterOf);
      if (filters.every((item) => item !== undefined)) return { kind: "list", items: filters };
    }
  }
  return undefined;
}

/**
 * A column's `maps` (spec 1.2): one field path, as a measure's `time`; the diff reports it
 * as one value, before and after whole.
 */
function columnMapsValue(
  value: DiffValue,
  kind: ElementKind,
  path: readonly string[],
): ShownValue | undefined {
  if (kind !== "column" || path.length !== 1 || path[0] !== "maps" || !isPath(value)) {
    return undefined;
  }
  return { kind: "path", keys: value };
}

/**
 * A schema's `landing "<database>" "<schema>"` (ADR-0042 §9) as the element details write it:
 * "BIDW.raw_erp".
 */
function landingText(value: DiffValue, kind: ElementKind, path: readonly string[]) {
  if (kind !== "schema" || path.length !== 1 || path[0] !== "landing") return undefined;
  if (!isRecord(value) || typeof value.database !== "string" || typeof value.schema !== "string") {
    return undefined;
  }
  return `${value.database}.${value.schema}`;
}

/** A code of a field's code list (`value "MB" "Maschinenbau"`): "MB – Maschinenbau". */
function codeValueText(value: DiffValue, kind: ElementKind, path: readonly string[]) {
  if (kind !== "field" || path.length !== 1 || path[0] !== "values") return undefined;
  if (!isRecord(value) || typeof value.code !== "string") return undefined;
  return typeof value.label === "string" ? `${value.code} – ${value.label}` : value.code;
}

/** Actual reference fields use element labels; authored text/properties remain literal. */
export function shownValue(
  value: DiffValue,
  kind: ElementKind,
  path: readonly string[],
): ShownValue {
  const measure = measureValue(value, kind, path) ?? columnMapsValue(value, kind, path);
  if (measure !== undefined) return measure;
  const code = codeValueText(value, kind, path) ?? landingText(value, kind, path);
  if (code !== undefined) return { kind: "text", text: code };
  // A document's text by the short form of its content id, as a commit is shown (spec 1.6).
  if (
    kind === "document" &&
    path.length === 1 &&
    path[0] === "content" &&
    typeof value === "string"
  ) {
    return { kind: "text", text: value.slice(0, 7) };
  }
  // A process's review status by its label (#402): „Entwurf → Abgestimmt“.
  if (isReviewStatusField(kind, path) && isReviewStatus(value)) {
    return { kind: "enum", set: "review_status", value };
  }
  if (typeof value === "string") {
    if (isRenameField(path) && isElementKey(value)) return { kind: "element", key: value };
    if (!isPropertyField(path) && REFERENCE_FIELDS.has(path.at(-1) ?? "") && isElementKey(value)) {
      return { kind: "element", key: value };
    }
    const set = enumSetOf(kind, path);
    return set === undefined ? { kind: "text", text: value } : { kind: "enum", set, value };
  }
  if (typeof value === "number") {
    const set = enumSetOf(kind, path);
    return set === undefined ? { kind: "text", text: String(value) } : { kind: "enum", set, value };
  }
  if (typeof value === "boolean") return { kind: "boolean", value };
  if (path.at(-1) === "trigger" && isRecord(value) && typeof value.kind === "string") {
    const schedule = value.schedule;
    return {
      kind: "trigger",
      trigger: value.kind,
      ...(typeof schedule === "string" ? { schedule } : {}),
    };
  }
  // What a document describes (spec 1.6): the element, a step of a process by its id.
  if (
    kind === "document" &&
    path.at(-1) === "describes" &&
    isRecord(value) &&
    typeof value.target === "string" &&
    isElementKey(value.target)
  ) {
    const step = value.step;
    return {
      kind: "element",
      key: value.target,
      ...(typeof step === "string" ? { step } : {}),
    };
  }
  if (
    path.at(-1) === "uses" &&
    isRecord(value) &&
    typeof value.target === "string" &&
    isElementKey(value.target)
  ) {
    const purpose = value.purpose;
    return {
      kind: "element",
      key: value.target,
      ...(typeof purpose === "string" ? { purpose } : {}),
    };
  }
  if (
    path.at(-1) === "relationships" &&
    isRecord(value) &&
    typeof value.source === "string" &&
    isElementKey(value.source) &&
    typeof value.target === "string" &&
    isElementKey(value.target)
  ) {
    return {
      kind: "relationship",
      source: value.source,
      target: value.target,
      ...(typeof value.label === "string" ? { label: value.label } : {}),
      ...(typeof value.technology === "string" ? { technology: value.technology } : {}),
    };
  }
  if (path.at(-1) === "formula" && isRecord(value) && isFormula(value)) {
    return { kind: "text", text: formulaText(value) };
  }
  const name = isRecord(value) && typeof value.name === "string" ? value.name : undefined;
  return { kind: "record", ...(name === undefined ? {} : { name }), json: JSON.stringify(value) };
}

/** The authored label and, for Experts only, technology; omit empty parentheses. */
export function relationshipDetails(
  value: Extract<ShownValue, { kind: "relationship" }>,
  technical: boolean,
): string | undefined {
  const details = [value.label, ...(technical ? [value.technology] : [])].filter(
    (part) => part !== undefined && part !== "",
  );
  return details.length === 0 ? undefined : details.join(", ");
}

/** A stable React key of a field change. */
export function fieldChangeKey(change: FieldChange): string {
  return `${change.path.join("\u0000")}:${change.type}`;
}

// --- Value scales of the semantic diff ---------------------------------------------------

const NO_SCALES: readonly PropertyScaleChange[] = [];

/**
 * The value scales a diff changes (`ModelDiff.propertyScales`, absent without one): no elements,
 * so every change summary lists them beside the elements, by property.
 */
export function scaleChanges(
  diff: Pick<ModelDiff, "propertyScales">,
): readonly PropertyScaleChange[] {
  return diff.propertyScales ?? NO_SCALES;
}

/** The values of a scale as one text, lowest first, as the DSL lists them: "niedrig, mittel, hoch". */
export function scaleValuesText(values: readonly string[]): string {
  return values.join(", ");
}
