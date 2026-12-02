import type {
  ChangedElement,
  DiffEntry,
  DiffValue,
  FieldChange,
  ModelDiff,
  PropertyScaleChange,
  WorkspaceSettingChange,
} from "./diff";
import type { ElementKey } from "./keys";
import type { CompanyModel, ElementKind, ModelElement } from "./model";

/**
 * What a `DiffSummary` of an element says.
 *
 * - `added`, `removed`, `changed`: an element.
 * - `stepAdded`, `stepRemoved`, `stepRenamed`: a step of a changed process.
 */
export const DIFF_SUMMARY_ELEMENT_CHANGES = [
  "added",
  "removed",
  "changed",
  "stepAdded",
  "stepRemoved",
  "stepRenamed",
] as const;

/**
 * What a `DiffSummary` of a value scale says: the `propertyScale` of a property was
 * added, removed or changed (`PropertyScaleChange.change`).
 */
export const DIFF_SUMMARY_SCALE_CHANGES = ["scaleAdded", "scaleRemoved", "scaleChanged"] as const;

/** What a `DiffSummary` says. Closed list; append only: stored lines of older heads stay valid. */
export const DIFF_SUMMARY_CHANGES = [
  ...DIFF_SUMMARY_ELEMENT_CHANGES,
  ...DIFF_SUMMARY_SCALE_CHANGES,
  "workspaceSettingChanged",
] as const;

export type DiffSummaryChange = (typeof DIFF_SUMMARY_CHANGES)[number];

/**
 * A line about an element. It carries the display names of its side of the diff, because a
 * reader's page may show a ref that has neither the element nor the step.
 */
export interface ElementDiffSummary {
  readonly change: (typeof DIFF_SUMMARY_ELEMENT_CHANGES)[number];
  /** The element; for a step change its process. */
  readonly key: ElementKey;
  readonly kind: ElementKind;
  /** The element's display name: `after`, of a removed element `before`. */
  readonly name: string;
  /**
   * Step changes only: the step's display name (`after`, of a removed step `before`), its id when
   * it has none.
   */
  readonly step?: string;
  /** `stepRenamed` only: the step's name `before`. */
  readonly from?: string;
}

/**
 * A line about a value scale (`ModelDiff.propertyScales`). A scale is no element: no key,
 * no kind and no display name, only the property it ranks.
 */
export interface ScaleDiffSummary {
  readonly change: (typeof DIFF_SUMMARY_SCALE_CHANGES)[number];
  /** The property key, as in `PropertyScaleChange.property`. */
  readonly property: string;
}

/**
 * One line of what a change of files does to the model, without text, as `OperationSummary` is
 * for an operation: rendered through `packages/i18n` (`edit.diffSummary.<change>`) in the
 * reader's locale. Of an element (`ElementDiffSummary`) or of a value scale (`ScaleDiffSummary`,
 * the lines with a `property`).
 */
export type DiffSummary =
  | ElementDiffSummary
  | ScaleDiffSummary
  | (WorkspaceSettingChange & { readonly change: "workspaceSettingChanged" });

/**
 * A model diff in summary lines, in a fixed order: the added elements, the removed ones, then
 * the changed ones, each list in the diff's order (by key); after them the value scales that
 * differ, in the diff's order (by property), as the review lists them after the elements.
 *
 * - An added or removed part (anything with a `parent`: a module, an attribute group, a child
 *   capability, …) whose parent is added or removed with it has no line of its own: the parent's
 *   line stands for it.
 * - A changed process reads step by step where a step was added, removed or renamed (a name on
 *   both sides), in that order, each list by step id; whatever else changed on it (links, lanes,
 *   the order, its own fields) is one `changed` line after them. Every other changed element is
 *   one `changed` line, a renamed element (a `key` change) too.
 * - A value scale that differs (`changes.propertyScales`) is one line: `scaleAdded`,
 *   `scaleRemoved` or `scaleChanged` with its property.
 *
 * `before` and `after` are the models `changes` was computed from (`diff(before, after)`); an
 * entry whose element neither has is left out.
 */
export function summarizeDiff(
  changes: ModelDiff,
  before: CompanyModel,
  after: CompanyModel,
): DiffSummary[] {
  const old = before.elements as Readonly<Record<string, ModelElement | undefined>>;
  const next = after.elements as Readonly<Record<string, ModelElement | undefined>>;
  const out: DiffSummary[] = [];
  const whole = (
    change: "added" | "removed",
    entries: readonly DiffEntry[],
    side: Readonly<Record<string, ModelElement | undefined>>,
  ) => {
    const keys = new Set<string>(entries.map((entry) => entry.key));
    for (const entry of entries) {
      const element = own(side, entry.key);
      if (element === undefined) continue;
      const parent = "parent" in element ? element.parent : undefined;
      if (parent !== undefined && keys.has(parent)) continue;
      out.push({ change, key: element.key, kind: element.kind, name: element.name });
    }
  };
  whole("added", changes.added, next);
  whole("removed", changes.removed, old);
  for (const entry of changes.changed) {
    const element = own(next, entry.key);
    if (element === undefined) continue;
    const about = { key: element.key, kind: element.kind, name: element.name };
    if (element.kind !== "process") {
      out.push({ change: "changed", ...about });
      continue;
    }
    const steps = stepChanges(entry);
    for (const step of steps.added) out.push({ change: "stepAdded", ...about, step });
    for (const step of steps.removed) out.push({ change: "stepRemoved", ...about, step });
    for (const { step, from } of steps.renamed) {
      out.push({ change: "stepRenamed", ...about, step, from });
    }
    if (steps.other) out.push({ change: "changed", ...about });
  }
  for (const scale of changes.propertyScales ?? []) {
    out.push({ change: SCALE_CHANGE[scale.change], property: scale.property });
  }
  for (const setting of changes.workspaceSettings ?? []) {
    out.push({ change: "workspaceSettingChanged", ...setting });
  }
  return out;
}

const SCALE_CHANGE = {
  added: "scaleAdded",
  removed: "scaleRemoved",
  changed: "scaleChanged",
} as const satisfies Record<PropertyScaleChange["change"], ScaleDiffSummary["change"]>;

function own<T>(record: Readonly<Record<string, T | undefined>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

interface StepChanges {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly renamed: readonly { readonly step: string; readonly from: string }[];
  /** A field change that is none of the above. */
  readonly other: boolean;
}

/** The field changes of a process, sorted by path, so the steps come in id order. */
function stepChanges(process: ChangedElement): StepChanges {
  const added: string[] = [];
  const removed: string[] = [];
  const renamed: { step: string; from: string }[] = [];
  let other = false;
  for (const field of process.fields) {
    const id = stepOf(field);
    if (id === undefined || field.type !== "value") {
      other = true;
    } else if (field.path.length === 2) {
      // A whole step: added without `before`, removed without `after`.
      if (field.before === undefined) added.push(stepName(field.after) ?? id);
      else if (field.after === undefined) removed.push(stepName(field.before) ?? id);
      else other = true;
    } else if (typeof field.before === "string" && typeof field.after === "string") {
      renamed.push({ step: field.after, from: field.before });
    } else {
      other = true;
    }
  }
  return { added, removed, renamed, other };
}

/** The step id of a change of a whole step (`["steps", id]`) or its name (`["steps", id, "name"]`). */
function stepOf(field: FieldChange): string | undefined {
  const [list, id, part, ...rest] = field.path;
  if (list !== "steps" || id === undefined || rest.length > 0) return undefined;
  return part === undefined || part === "name" ? id : undefined;
}

function stepName(step: DiffValue | undefined): string | undefined {
  if (typeof step !== "object" || step === null || Array.isArray(step)) return undefined;
  const name = (step as { readonly [key: string]: DiffValue }).name;
  return typeof name === "string" && name.trim() !== "" ? name : undefined;
}
