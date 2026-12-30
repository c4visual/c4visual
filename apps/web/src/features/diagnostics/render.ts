/**
 * Diagnostic text for an audience: how element keys and step ids read (display names for
 * Management and KeyUsers, DSL paths and ids for Experts); `@c4visual/diagnostic-text` renders the
 * message with them. The diagnostics list, the upload preview, the element panel and the view
 * pages use `diagnosticMessage`, the working-copy worker `diagnosticMessageWith`. Nothing here
 * imports React, so the worker can import it.
 */
import type { Audience, UploadPreview } from "@c4visual/api-contract";
import {
  type DiagnosticTexts,
  renderDiagnostic,
  renderDiagnosticWith,
} from "@c4visual/diagnostic-text";
import type { Locale } from "@c4visual/i18n";
import {
  type CompanyModel,
  type Diagnostic,
  elementsOfKind,
  isElementKey,
  isIsoDate,
  type OrgKey,
  SEVERITIES,
  type Severity,
} from "@c4visual/model";
import { formatIsoDate } from "../portfolio/iso-date";
import { dslPath, qualifiedName } from "../views/names";

/** How the audience reads element keys and process steps. */
export interface DiagnosticLabels {
  /** Element key → display name (Management, KeyUser; parts with their system) or DSL path. */
  readonly element: (key: string) => string;
  /** Step id of a process → its name (Management, KeyUser) or the id itself (Expert). */
  readonly step: (process: string | undefined, step: string) => string;
  /** True in Expert mode: labels are technical ids, shown in Plex Mono. */
  readonly technical: boolean;
}

/**
 * Names of elements and steps that the model lacks, as an upload preview carries them from the
 * staged compile: new elements (on a first upload, all of them) are not in the ref's model yet.
 */
export type PreviewNames = Pick<UploadPreview, "names" | "parents" | "steps">;

function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * The preview's name of a key, parts with their system ("ERP · PPS"), a column with its table
 * ("RECHNUNGSKOPF.RECHNUNG_NR"), as `qualifiedName`.
 */
function previewName(
  preview: PreviewNames,
  key: string,
  seen = new Set<string>(),
): string | undefined {
  const name = own(preview.names, key);
  if (name === undefined) return undefined;
  seen.add(key);
  const parent = own(preview.parents, key);
  const parentName =
    parent === undefined || seen.has(parent) ? undefined : previewName(preview, parent, seen);
  if (parentName === undefined) return name;
  // Of the physical elements only a column has a parent here (the server's `partParent`).
  return isElementKey(key, "schema") ? `${parentName}.${name}` : `${parentName} · ${name}`;
}

/**
 * Labels for an audience. Elements are named as the views name them (`qualifiedName`: parts carry
 * their system, "ERP · Vertrieb"), steps by their name. An upload preview passes its `names`: they
 * come first (they are the staged state), then the model. Without a model (still loading, or no
 * commit yet) and for keys that resolve in neither (REF errors), names fall back to the DSL path
 * and steps to their id.
 */
export function diagnosticLabels(
  model: CompanyModel | undefined,
  audience: Audience,
  preview?: PreviewNames,
): DiagnosticLabels {
  if (audience === "expert") {
    return { element: dslPath, step: (_process, step) => step, technical: true };
  }
  return {
    element: (key) =>
      (preview === undefined ? undefined : previewName(preview, key)) ??
      (model === undefined ? dslPath(key) : qualifiedName(model, key)),
    step: (process, step) => {
      if (process === undefined || !isElementKey(process, "process")) return step;
      const steps = preview === undefined ? undefined : own(preview.steps, process);
      return (
        (steps === undefined ? undefined : own(steps, step)) ??
        model?.elements[process]?.steps.find((item) => item.id === step)?.name ??
        step
      );
    },
    technical: false,
  };
}

/** The params that hold an ISO date (C4V-VAL-008, C4V-VAL-009). */
const DATE_PARAMS = ["date", "lastDay"] as const;

/** The dates as the app writes them elsewhere (`30.09.2026`), and not as the files do. */
function withReadableDates(diagnostic: Diagnostic, locale: Locale): Diagnostic {
  const dates = DATE_PARAMS.flatMap((name) => {
    const value = diagnostic.params[name];
    return typeof value === "string" && isIsoDate(value)
      ? [[name, formatIsoDate(value, locale)] as const]
      : [];
  });
  if (dates.length === 0) return diagnostic;
  return { ...diagnostic, params: { ...diagnostic.params, ...Object.fromEntries(dates) } };
}

/**
 * The message of a diagnostic in `locale`, with "did you mean …?" and the documented manual
 * handover appended when the diagnostic carries them. Step ids belong to the `process` param, else
 * to the diagnostic's target.
 */
export function diagnosticMessage(
  locale: Locale,
  diagnostic: Diagnostic,
  labels: DiagnosticLabels,
): string {
  return renderDiagnostic(withReadableDates(diagnostic, locale), locale, labels.element, {
    resolveStep: labels.step,
  });
}

/**
 * `diagnosticMessage` over texts the page sent (`diagnosticTexts(locale)`): the working-copy
 * worker renders with it, so its bundle carries no `packages/i18n` resources.
 */
export function diagnosticMessageWith(
  texts: DiagnosticTexts,
  diagnostic: Diagnostic,
  labels: DiagnosticLabels,
): string {
  return renderDiagnosticWith(diagnostic, texts, labels.element, { resolveStep: labels.step });
}

/** Diagnostics per severity. */
export type SeverityCounts = Readonly<Record<Severity, number>>;

export function countSeverities(diagnostics: readonly Diagnostic[]): SeverityCounts {
  const counts: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const diagnostic of diagnostics) counts[diagnostic.severity] += 1;
  return counts;
}

/** Severities in the order the filter offers them (most severe first). */
export const SEVERITY_ORDER: readonly Severity[] = SEVERITIES;

/** A department of the model as the department filter offers it. */
export interface DepartmentOption {
  readonly key: OrgKey;
  readonly label: string;
}

/**
 * The model's departments, labelled by `labels` and sorted by label. The pickers pass the KeyUser
 * labels, so they name the departments in every mode, Expert mode too.
 */
export function departmentOptions(
  model: CompanyModel | undefined,
  labels: DiagnosticLabels,
  locale: string,
): readonly DepartmentOption[] {
  if (model === undefined) return [];
  const collator = new Intl.Collator(locale);
  return elementsOfKind(model, "department")
    .map((department) => ({ key: department.key, label: labels.element(department.key) }))
    .sort((a, b) => collator.compare(a.label, b.label) || (a.key < b.key ? -1 : 1));
}

/** `file:line` (1-based) of a diagnostic, for Experts; `undefined` for workspace-level findings. */
export function sourceText(diagnostic: Diagnostic): string | undefined {
  const source = diagnostic.source;
  return source === undefined ? undefined : `${source.file}:${source.range.start.line + 1}`;
}
