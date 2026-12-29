/**
 * What the two tabs of "Kennzahlen" share: the Schnittstellen table's look
 * (column paddings, label-style heads, 13px rows), the filter row (the search field, then the
 * Filter button with the Abteilung select and the tab's checkboxes), the translation of
 * the views' table labels and the links to a KPI's or a report's page.
 */
import type { CompanyModel, ElementKey, OrgKey, ReportKey, SourceLocation } from "@c4visual/model";
import { isElementKey } from "@c4visual/model";
import { type TableLabelRows, tableTexts, type ViewLabel } from "@c4visual/views";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useContentLocale } from "../../i18n/use-locale";
import { areaOfKind, useAreas } from "../../lib/areas";
import { cn } from "../../lib/utils";
import { SourceLink } from "../editor/source-link";
import { type ActiveFilter, FilterMenu } from "../landscape/filter-menu";
import { FilterSelect } from "../proposals/proposal-list-page";
import { dslPath, nameOf, type Translate } from "../views/text";
import { MAX_TEXT } from "./kpis-search";

export const HEAD =
  "py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
export const CELL = "py-2.5 align-top";
/** Column paddings: 12px between columns, the panel's 16px at both ends. */
export const FIRST = "pr-1.5 pl-4";
export const MIDDLE = "px-1.5";
export const LAST = "pr-4 pl-1.5";

/** The last two columns in Expert mode, "DSL-Pfad" and "Quelle": the path and the declaration. */
export function PathAndSourceCells(props: {
  readonly element: ElementKey;
  readonly source: SourceLocation;
  readonly currentRef: string;
}) {
  return (
    <>
      <td className={cn(CELL, MIDDLE, "whitespace-nowrap font-mono text-xs leading-5")}>
        {dslPath(props.element)}
      </td>
      <td className={cn(CELL, LAST, "whitespace-nowrap font-mono text-text-3 text-xs leading-5")}>
        <SourceLink source={props.source} currentRef={props.currentRef} className="leading-5" />
      </td>
    </>
  );
}

/** The text rows of a table download: the views' labels in the page's language. */
export function labelTexts(t: Translate, rows: TableLabelRows): string[][] {
  return tableTexts(rows, (label: ViewLabel) =>
    "text" in label ? label.text : t(label.key, label.params),
  );
}

/** Whether `key` names a KPI or a report: the keys `/r/$ref/kpis/$key` opens. */
export function isKpiPageKey(key: string): key is ElementKey<"measure" | "report"> {
  return isElementKey(key, "measure") || isElementKey(key, "report");
}

/**
 * A link to the page of a KPI or a report (`/r/$ref/kpis/$key`), else to the element page; a key
 * the model lacks, and an element of an area that is switched off (ADR-0055), is its name as text.
 */
export function KpiLink(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly element: ElementKey;
  readonly className?: string;
}) {
  const content = useContentLocale();
  const areas = useAreas(props.currentRef);
  const name = nameOf(props.model, props.element);
  const element = props.model.elements[props.element];
  if (element === undefined || !areas.isOn(areaOfKind(element.kind)))
    return <span lang={content}>{name}</span>;
  const params = { ref: props.currentRef, key: props.element };
  return isKpiPageKey(props.element) ? (
    <Link to="/r/$ref/kpis/$key" params={params} lang={content} className={props.className}>
      {name}
    </Link>
  ) : (
    <Link to="/r/$ref/e/$key" params={params} lang={content} className={props.className}>
      {name}
    </Link>
  );
}

/** Several references as links, comma-separated, in the given order. */
export function KpiLinks(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly elements: readonly ElementKey[];
}): ReactNode {
  return props.elements.map((element, index) => (
    <span key={element}>
      {index > 0 && ", "}
      <KpiLink model={props.model} currentRef={props.currentRef} element={element} />
    </span>
  ));
}

function orgKey(value: string): OrgKey | undefined {
  return isElementKey(value, "org") ? value : undefined;
}

function reportKey(value: string): ReportKey | undefined {
  return isElementKey(value, "report") ? value : undefined;
}

/** The Bericht select of the Filter popover (the coverage report). */
export interface ReportFilter {
  /** The reports to offer. */
  readonly reports: readonly ReportKey[];
  readonly value: ReportKey | undefined;
  readonly onChange: (report: ReportKey | undefined) => void;
}

/** A checkbox of the Filter popover ("Nur ohne Daten"). */
export interface FilterFlag {
  readonly id: string;
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}

/**
 * The filter row: the search field stays visible; the compact popover holds the
 * department select and the checkboxes. Active filters stay visible as removable chips, including
 * a search loaded from the URL.
 */
export function KpiFilters(props: {
  readonly model: CompanyModel;
  /** The departments of the table's rows. */
  readonly departments: readonly OrgKey[];
  readonly q: string | undefined;
  readonly department: OrgKey | undefined;
  readonly searchLabel: string;
  readonly flags: readonly FilterFlag[];
  /** The Bericht select after Abteilung (the coverage report). */
  readonly report?: ReportFilter;
  /** Controls after the Filter button, before the chips (the coverage report's segment). */
  readonly after?: ReactNode;
  readonly collator: Intl.Collator;
  readonly onSearch: (q: string | undefined) => void;
  readonly onDepartment: (department: OrgKey | undefined) => void;
  readonly onReset: () => void;
}) {
  const { t } = useTranslation();
  const searchId = useId();
  const { model, collator } = props;
  // The field keeps what is typed; the URL follows it and, when it changes elsewhere, sets it.
  const [query, setQuery] = useState(props.q ?? "");
  useEffect(() => {
    setQuery((current) =>
      (current.trim() === "" ? undefined : current) === props.q ? current : (props.q ?? ""),
    );
  }, [props.q]);
  const departments = useMemo(
    () =>
      [...new Set(props.departments)]
        .map((key) => ({ value: key, label: nameOf(model, key) }))
        .sort((a, b) => collator.compare(a.label, b.label) || (a.value < b.value ? -1 : 1)),
    [props.departments, model, collator],
  );
  const reportOptions = props.report?.reports;
  const reports = useMemo(
    () =>
      [...new Set(reportOptions ?? [])]
        .map((key) => ({ value: key, label: nameOf(model, key) }))
        .sort((a, b) => collator.compare(a.label, b.label) || (a.value < b.value ? -1 : 1)),
    [reportOptions, model, collator],
  );

  const active: ActiveFilter[] = [];
  if (props.department !== undefined)
    active.push({
      id: "department",
      label: t("explore.filters.department.label"),
      value: nameOf(model, props.department),
      onRemove: () => props.onDepartment(undefined),
    });
  const report = props.report;
  if (report?.value !== undefined)
    active.push({
      id: "report",
      label: t("explore.kpis.coverage.filter.report"),
      value: nameOf(model, report.value),
      onRemove: () => report.onChange(undefined),
    });
  for (const flag of props.flags) {
    if (flag.checked)
      active.push({ id: flag.id, label: flag.label, onRemove: () => flag.onChange(false) });
  }
  if (props.q !== undefined)
    active.push({
      id: "q",
      label: props.searchLabel,
      value: props.q,
      onRemove: () => props.onSearch(undefined),
    });

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-border border-b px-4 py-3">
      <label htmlFor={searchId} className="sr-only">
        {props.searchLabel}
      </label>
      <input
        id={searchId}
        type="search"
        value={query}
        // The URL keeps no longer text: a longer one would empty the field.
        maxLength={MAX_TEXT}
        placeholder={props.searchLabel}
        onChange={(event) => {
          const q = event.currentTarget.value;
          setQuery(q);
          props.onSearch(q.trim() === "" ? undefined : q);
        }}
        className="min-h-10 w-full max-w-[280px] rounded-lg border border-border-input bg-surface px-3 text-sm text-text placeholder:text-text-muted"
      />
      <FilterMenu active={active} onReset={props.onReset} after={props.after}>
        {(departments.length > 0 || props.department !== undefined) && (
          <FilterSelect<OrgKey>
            stacked
            label={t("explore.filters.department.label")}
            value={props.department}
            allLabel={t("explore.filters.department.all")}
            options={departments}
            parse={orgKey}
            onChange={props.onDepartment}
          />
        )}
        {report !== undefined && (reports.length > 0 || report.value !== undefined) && (
          <FilterSelect<ReportKey>
            stacked
            label={t("explore.kpis.coverage.filter.report")}
            value={report.value}
            allLabel={t("explore.kpis.coverage.filter.reportAll")}
            options={reports}
            parse={reportKey}
            onChange={report.onChange}
          />
        )}
        {props.flags.map((flag) => (
          <label key={flag.id} className="flex min-h-10 items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={flag.checked}
              onChange={(event) => flag.onChange(event.currentTarget.checked)}
            />
            {flag.label}
          </label>
        ))}
      </FilterMenu>
    </div>
  );
}
