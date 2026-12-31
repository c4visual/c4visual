/**
 * How the edit texts name things (summaries, the preview, the error notes), pure: element keys and
 * step ids read as display names for Management and Key-Users, as DSL paths and ids for Experts
 * (`diagnosticLabels` of `features/diagnostics/render.ts`), and the params of a summary or an
 * `EditFailure` become the interpolation values of their `edit.*` text.
 */
import type { Audience } from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import { type CompanyModel, type EditParam, type EditParams, isElementKey } from "@c4visual/model";
import type { TFunction } from "i18next";
import { type DiagnosticLabels, diagnosticLabels, type PreviewNames } from "../diagnostics/render";
import { dslPath, findElement } from "../views/names";

/** What every edit text needs: the translator, the locale and how the audience reads keys. */
export interface EditTextOptions {
  readonly t: TFunction;
  readonly locale: Locale;
  readonly audience: Audience;
  /**
   * The compiled model of the ref's head, when the page has it: summaries name existing elements
   * as they are named now (a renamed role by its old name), new ones by the preview's names.
   */
  readonly model?: CompanyModel;
  /**
   * A lane's name (from the BPMN drawing), `undefined` for a lane it does not know; Experts read
   * lanes as their BPMN id, everyone else reads a summary of an unknown lane without its name.
   */
  readonly laneName?: (process: string, lane: string) => string | undefined;
}

/** Names of a preview (`names`, `parents`, `steps` of the `EditPreview`); none before one exists. */
export const NO_NAMES: PreviewNames = { names: {}, parents: {}, steps: {} };

/** Labels for what the plan produces: the preview's names first (the planned state), then the head. */
export function plannedLabels(options: EditTextOptions, names: PreviewNames): DiagnosticLabels {
  return diagnosticLabels(options.model, options.audience, names);
}

/**
 * Labels for what an operation names: the head's names for elements it has (the operation changes
 * them), the preview's names for the ones the plan adds.
 */
export function headLabels(options: EditTextOptions, names: PreviewNames): DiagnosticLabels {
  const head = diagnosticLabels(options.model, options.audience);
  if (head.technical) return head;
  const planned = plannedLabels(options, names);
  const model = options.model;
  return {
    element: (key) =>
      model !== undefined && findElement(model, key) !== undefined
        ? head.element(key)
        : planned.element(key),
    step: (process, step) => {
      const name = head.step(process, step);
      return name === step ? planned.step(process, step) : name;
    },
    technical: false,
  };
}

/** Params that hold one element key. */
const KEY_PARAMS: ReadonlySet<string> = new Set([
  // The stage a new stage goes before (`addStage`).
  "before",
  "by",
  // The process a step is described by (`linkStep`).
  "calls",
  "capability",
  // A schema, table or column, `maps` the field a column's path ends at.
  "column",
  "data",
  "department",
  "document",
  "element",
  "followUp",
  "from",
  "leading",
  "local",
  "maps",
  "measure",
  "middleware",
  "object",
  "origin",
  "owner",
  "parent",
  "part",
  "partOf",
  "performer",
  "process",
  "references",
  "report",
  "role",
  "schema",
  "source",
  "stage",
  "system",
  "table",
  "target",
  "time",
  "unitField",
  "valueStream",
]);

/** Params that hold a list of element keys. */
const KEY_LIST_PARAMS: ReadonlySet<string> = new Set([
  "by",
  "capabilities",
  "carries",
  "consumers",
  // What a document belongs to, and the documents a removal asks about (#562).
  "describes",
  "documents",
  "formula",
  // What a table holds (data keys, or the org dimensions `site`, `legalEntity`).
  "holds",
  "keepDocuments",
  "loadsFrom",
  "maintainedBy",
  "measures",
  "reads",
  "recipients",
  "removeDocuments",
  "stayingDocuments",
  "sites",
  "usedBy",
  "uses",
  "via",
  "where",
  "writes",
]);

/** The interpolation values of an edit text, after `interpolate`. */
export type EditTextParams = Readonly<Record<string, string | number>>;

/**
 * The params of a summary or a failure as text values: element keys (and lists of them, joined
 * with ", " like diagnostics) through `labels`, a step id through the step's process, a lane
 * through `laneName`, other lists joined, numbers as they are. `count` becomes `number` (i18next
 * would read `count` as a plural option); booleans and the `removed` list choose the text variant
 * and are left out.
 */
export function interpolate(
  params: EditParams,
  labels: DiagnosticLabels,
  options: Pick<EditTextOptions, "laneName">,
): EditTextParams {
  const process = typeof params.process === "string" ? params.process : undefined;
  const values: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(params) as [string, EditParam][]) {
    if (typeof value === "boolean" || name === "removed") continue;
    const target = name === "count" ? "number" : name;
    if (typeof value === "number") values[target] = value;
    else if (Array.isArray(value)) {
      const items = value as readonly string[];
      values[target] = (
        KEY_LIST_PARAMS.has(name)
          ? items.map((item) => (isElementKey(item) ? labels.element(item) : item))
          : items
      ).join(", ");
    } else if (typeof value === "string") {
      values[target] = textOf(name, value, labels, process, options);
    }
  }
  return values;
}

function textOf(
  name: string,
  value: string,
  labels: DiagnosticLabels,
  process: string | undefined,
  options: Pick<EditTextOptions, "laneName">,
): string {
  // A measure's `target` is free text ("≥ 95 %"), an interface's or a usage's a key.
  if (KEY_PARAMS.has(name)) return isElementKey(value) ? labels.element(value) : value;
  if (name === "step") return labels.step(process, value);
  if (name === "lane") {
    if (labels.technical || process === undefined) return value;
    return options.laneName?.(process, value) ?? value;
  }
  return value;
}

/**
 * An attribute group as `setMaintainedBy` names it (ADR-0026): "Kontakt- und Vertriebsdaten
 * (Kundenstamm)"; an object (its implicit group) by its name; Experts read the DSL path.
 */
export function groupLabel(
  key: string,
  options: EditTextOptions,
  names: PreviewNames,
  labels: DiagnosticLabels,
): string {
  if (labels.technical) return dslPath(key);
  const model = options.model;
  const element = model === undefined ? undefined : findElement(model, key);
  if (model !== undefined && element?.kind === "attributeGroup") {
    const parent = findElement(model, element.parent);
    if (parent !== undefined) return `${element.name} (${parent.name})`;
  }
  const name = own(names.names, key);
  const parentKey = own(names.parents, key);
  const parent = parentKey === undefined ? undefined : own(names.names, parentKey);
  if (name !== undefined && parent !== undefined) return `${name} (${parent})`;
  return labels.element(key);
}

function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}
