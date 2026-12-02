import type {
  ElementChanges,
  ElementNames,
  ElementParents,
  StepNames,
} from "@c4visual/api-contract";
import { diagnosticKeyParams } from "@c4visual/i18n";
import {
  type CompanyModel,
  compareElementKeys,
  type Diagnostic,
  type ElementKey,
  isElementKey,
  type ModelDiff,
  type ModelElement,
} from "@c4visual/model";

// The names every preview of a change carries (shared by the upload preview, the proposal review
// and the edit previews): clients name elements their own model lacks from them.

/**
 * The names of a change preview (`UploadPreview`, `ProposalReview` and `EditPreview`: `names`,
 * `parents`, `steps`).
 */
export interface PreviewNames {
  readonly names: ElementNames;
  readonly parents: ElementParents;
  readonly steps: StepNames;
}

/** The keys of a diff (`UploadPreview.elements`), in the diff's order. */
export function elementChanges(changes: ModelDiff): ElementChanges {
  return {
    added: changes.added.map((entry) => entry.key),
    removed: changes.removed.map((entry) => entry.key),
    changed: changes.changed.map((entry) => entry.key),
  };
}

const KEY_PARAMS: ReadonlySet<string> = new Set(diagnosticKeyParams);

function elementOf(model: CompanyModel, key: string): ModelElement | undefined {
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  return Object.hasOwn(elements, key) ? elements[key] : undefined;
}

/**
 * The parent that qualifies a part's name ("ERP · PPS") or a column's ("RECHNUNGSKOPF.RECHNUNG_NR",
 * spec 1.2), as the web app's `qualifiedName`.
 */
function partParent(element: ModelElement): ElementKey | undefined {
  switch (element.kind) {
    case "module":
    case "container":
    case "component":
    case "attributeGroup":
    case "column":
      return element.parent;
    default:
      return undefined;
  }
}

/** Only typed metadata references, never arbitrary properties or free text. */
function metadataKeys(element: ModelElement | undefined): readonly ElementKey[] {
  if (element?.kind === "department")
    return [...(element.partOf === undefined ? [] : [element.partOf]), ...(element.sites ?? [])];
  if (element?.kind === "process") return element.capabilities ?? [];
  return [];
}

/** Every diagnostic target and every element key in a key param (`diagnosticKeyParams`). */
function diagnosticKeys(diagnostics: readonly Diagnostic[]): string[] {
  const keys: string[] = [];
  for (const diagnostic of diagnostics) {
    if (diagnostic.target !== undefined) keys.push(diagnostic.target);
    for (const [name, value] of Object.entries(diagnostic.params)) {
      if (!KEY_PARAMS.has(name)) continue;
      for (const item of Array.isArray(value) ? value : [value]) {
        if (isElementKey(item)) keys.push(item);
      }
    }
  }
  return keys;
}

function sortedRecord<T>(entries: Map<ElementKey, T>): Record<ElementKey, T> {
  const sorted = [...entries].sort(([a], [b]) => compareElementKeys(a, b));
  return Object.fromEntries(sorted) as Record<ElementKey, T>;
}

/**
 * Display names for a change preview, so clients can name elements their model lacks (a first
 * upload adds every element): every key of the element diff, every diagnostic target and every
 * element key in the diagnostics' key params, named as in the changed model (`after`: the staged
 * upload, the merge result, the proposal head), else as in the model before (`before`: removed
 * elements), plus the parents of the parts among them (a
 * component's container and its system too). Department parent/sites and process capability
 * references on diff subjects are included from both models, without scanning arbitrary text.
 * Keys that resolve in neither model are left out.
 * `steps` names the steps of the named processes of the staged model. Everything is sorted by key
 * (`compareElementKeys`), steps in process order.
 */
export function previewNames(
  before: CompanyModel,
  after: CompanyModel,
  changes: ElementChanges,
  diagnostics: readonly Diagnostic[],
  references: readonly ElementKey[] = [],
): PreviewNames {
  const names = new Map<ElementKey, string>();
  const parents = new Map<ElementKey, ElementKey>();
  const add = (key: string): void => {
    const element = elementOf(after, key) ?? elementOf(before, key);
    if (element === undefined || names.has(element.key)) return;
    names.set(element.key, element.name);
    const parent = partParent(element);
    if (parent === undefined) return;
    parents.set(element.key, parent);
    add(parent);
  };
  for (const key of [...changes.added, ...changes.changed, ...changes.removed]) {
    add(key);
    for (const model of [before, after]) {
      for (const reference of metadataKeys(elementOf(model, key))) add(reference);
    }
  }
  for (const key of diagnosticKeys(diagnostics)) add(key);
  for (const key of references) add(key);

  const steps = new Map<ElementKey, Record<string, string>>();
  for (const key of names.keys()) {
    const process = elementOf(after, key);
    if (process?.kind !== "process") continue;
    // The first step of an id wins, as in the model's step lookups.
    const named = new Map<string, string>();
    for (const step of process.steps) {
      if (step.name !== undefined && !named.has(step.id)) named.set(step.id, step.name);
    }
    if (named.size > 0) steps.set(key, Object.fromEntries(named));
  }
  return { names: sortedRecord(names), parents: sortedRecord(parents), steps: sortedRecord(steps) };
}
