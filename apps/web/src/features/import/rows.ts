import {
  IGNORED_SHEET_REASONS,
  type ImportFieldChange,
  type ImportInfo,
  type ImportIssue,
  type ImportPreview,
  type ImportRowPreview,
  type ImportRowRef,
  ProposalTitle,
} from "@c4visual/api-contract";
import type { ResourceKey } from "@c4visual/i18n";
import {
  type CompanyModel,
  EDIT_FAILURE_REASONS,
  type EditFailureReason,
  elementsOfKind,
  isElementKey,
  type LandscapeKey,
} from "@c4visual/model";
import type { TFunction } from "i18next";
import { invalidProblem } from "../edit/errors";
import { dslPath, qualifiedName } from "../views/names";

// The rules of the import dialog's preview, without React: which rows a sheet tab
// shows, which rows the Expert may untick, why "Übernehmen" is disabled, and how issue params and
// changed values read. The dialog is Expert mode only, so element keys read as DSL paths.

/** The rows of one content sheet, in the preview's (the applied) order. */
export function sheetRows(preview: ImportPreview, sheet: string): readonly ImportRowPreview[] {
  return preview.rows.filter((row) => row.sheet === sheet);
}

/** A row's identity in the request (`excludedRows`). */
export function rowRef(row: Pick<ImportRowPreview, "sheet" | "row">): ImportRowRef {
  return { sheet: row.sheet, row: row.row };
}

function sameRow(a: ImportRowRef, b: ImportRowRef): boolean {
  return a.sheet === b.sheet && a.row === b.row;
}

/**
 * Whether the row's "übernehmen" checkbox can change: a row that plans something (Neu, Ändern),
 * or one the Expert unticked. A row with issues, or one equal to the model, has nothing to take.
 */
export function canToggle(row: ImportRowPreview): boolean {
  return row.excluded || row.action === "new" || row.action === "changed";
}

/** Whether the row is taken: it plans something and the Expert did not untick it. */
export function isTaken(row: ImportRowPreview): boolean {
  return !row.excluded && (row.action === "new" || row.action === "changed");
}

/**
 * The unticked rows after ticking (`take`) or unticking one: each row once, in the order they were
 * unticked.
 */
export function withRowTaken(
  excluded: readonly ImportRowRef[],
  row: ImportRowRef,
  take: boolean,
): readonly ImportRowRef[] {
  const rest = excluded.filter((other) => !sameRow(other, row));
  return take ? rest : [...rest, row];
}

/** Why "Übernehmen" and "Als Vorschlag speichern" are disabled (the 12px reason under them). */
export type SubmitBlock =
  /** The plan introduces errors (the gate, ADR-0021: no override). */
  | { readonly kind: "introduced"; readonly count: number }
  /** More operations than one import writes (`IMPORT_LIMITS.maxOperations`). */
  | { readonly kind: "tooMany"; readonly count: number; readonly max: number }
  /** No row plans an operation, or the plan changes no file. */
  | { readonly kind: "nothing" };

/** The block of a preview, `undefined` when it can be submitted (`canSubmit`). */
export function submitBlock(preview: ImportPreview): SubmitBlock | undefined {
  if (preview.canSubmit) return undefined;
  if (preview.operations > preview.maxOperations) {
    return { kind: "tooMany", count: preview.operations, max: preview.maxOperations };
  }
  const errors =
    preview.plan?.introduced.filter((diagnostic) => diagnostic.severity === "error").length ?? 0;
  return errors > 0 ? { kind: "introduced", count: errors } : { kind: "nothing" };
}

/** A text that may name element keys ("element:erp", or several joined by ", "), as DSL paths. */
function keyText(text: string): string {
  if (isElementKey(text)) return dslPath(text);
  if (!text.includes(", ")) return text;
  return text
    .split(", ")
    .map((part) => (isElementKey(part) ? dslPath(part) : part))
    .join(", ");
}

type ParamValue = string | number | boolean | readonly string[];

function paramText(value: ParamValue): string | number {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return String(value);
  if (typeof value === "string") return keyText(value);
  return value.map(keyText).join(", ");
}

/** The interpolation values of a row issue or a note: its params, its column and its sheet. */
export function messageParams(
  message: Pick<ImportIssue, "params" | "sheet"> & { readonly column?: string | undefined },
): Readonly<Record<string, string | number>> {
  const params: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(message.params)) params[name] = paramText(value);
  params.sheet = message.sheet;
  if (message.column !== undefined) params.column = message.column;
  return params;
}

/**
 * The interpolation values of a row issue: `messageParams`, and for `planner_failed` its `reason`
 * as the planner's refusal reads elsewhere (`edit.errors.invalid.<reason>[_variant]`, Expert mode:
 * file paths and DSL paths, `ref` the previewed ref), never the reason's code.
 */
export function issueParams(
  issue: ImportIssue,
  ref: string,
  t: TFunction,
): Readonly<Record<string, string | number>> {
  const params = messageParams(issue);
  if (issue.code !== "planner_failed") return params;
  const { reason, op: _op, ...refusal } = issue.params;
  const known =
    typeof reason === "string" && (EDIT_FAILURE_REASONS as readonly string[]).includes(reason);
  const text = invalidProblem(
    {
      index: 0,
      reason: known ? (reason as EditFailureReason) : "unsupported_operation",
      params: known ? refusal : {},
    },
    { ref, operations: [], technical: true },
  );
  const values: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(text.params)) values[name] = paramText(value);
  return { ...params, reason: t(text.key, values) };
}

/** The kinds an unknown department or site reference names (`params.kind`). */
const UNKNOWN_KINDS = ["department", "site", "noCompany"] as const;

/**
 * The message key of a row issue: `import.issue.<code>`; an unknown department or site by its
 * kind (the text says how the systems sheet creates it), a capability's changed parent at
 * the top level by itself.
 */
export function issueKey(issue: ImportIssue): ResourceKey<"ui"> {
  if (issue.code === "unknown_reference") {
    const kind = UNKNOWN_KINDS.find((known) => known === issue.params.kind);
    if (kind !== undefined) return `import.issue.unknown_reference_${kind}`;
  }
  if (issue.code === "parent_changed" && issue.params.current === "") {
    return "import.issue.parent_changed_top";
  }
  return `import.issue.${issue.code}`;
}

/** The message key of a note: `import.info.<code>`, an ignored sheet by its reason. */
export function infoKey(info: ImportInfo): ResourceKey<"ui"> {
  if (info.code === "ignored_sheet") {
    const reason = info.params.reason;
    if (
      typeof reason === "string" &&
      (IGNORED_SHEET_REASONS as readonly string[]).includes(reason)
    ) {
      return `import.info.ignored_sheet_${reason as (typeof IGNORED_SHEET_REASONS)[number]}`;
    }
  }
  return `import.info.${info.code}`;
}

/** A changed cell's value as the details read it: a list joined, element keys as DSL paths. */
export function changeValueText(value: ImportFieldChange["new"]): string {
  return typeof value === "string" ? keyText(value) : value.map(keyText).join(", ");
}

/**
 * The proposal's title for "Als Vorschlag speichern": the dialog has no title field, so the
 * file names it ("Import aus systeme.xlsx"), cut to `ProposalTitle`'s 120 characters.
 */
export function importProposalTitle(text: string): string {
  const trimmed = text.trim();
  const title = trimmed.length <= 120 ? trimmed : `${trimmed.slice(0, 119)}…`;
  return ProposalTitle.parse(title);
}

/** Whether the preview holds a tables sheet: the dialog then offers its system. */
export function hasTablesSheet(preview: Pick<ImportPreview, "sheets">): boolean {
  return preview.sheets.some((sheet) => sheet.kind === "tables");
}

/** One choice of the tables sheet's system: its key and what the select reads. */
export interface TableSystemOption {
  readonly key: LandscapeKey;
  readonly label: string;
}

/**
 * What the tables sheet's system select offers: the catalog's systems and
 * containers (a schema's `system`, ADR-0042 §1), never a department's local element, each as its
 * qualified name with its DSL path ("ERP · ERP-Datenbank (erp.db)": the dialog is Expert mode
 * only), sorted by that name in `locale`, so a system's containers follow it.
 */
export function tableSystemOptions(
  model: CompanyModel,
  locale: string,
): readonly TableSystemOption[] {
  const collator = new Intl.Collator(locale);
  return elementsOfKind(model, "system", "container")
    .filter((element) => !element.provenance.local)
    .map((element) => ({
      key: element.key,
      name: qualifiedName(model, element.key),
      label: `${qualifiedName(model, element.key)} (${dslPath(element.key)})`,
    }))
    .sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.label, b.label))
    .map(({ key, label }) => ({ key, label }));
}
