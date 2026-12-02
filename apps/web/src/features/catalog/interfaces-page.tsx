/**
 * "Schnittstellen" (`/r/$ref/e/interfaces`): the interface catalogue of the ref as a table
 * in the look of the diagnostics list. One row per interface: name, from, to, the carried data,
 * protocol, format, trigger, direction, owner or department and its findings; Experts also see
 * the DSL path and the source link. The filters live in the URL (`tables-search.ts`); the rows
 * come from `@c4visual/views` (`deriveInterfaceCatalog`, `filterInterfaceCatalog`), sorted by
 * name in the page's language. "CSV herunterladen" saves exactly the shown rows and columns.
 */
import type { CompanyModel, LandscapeKey, OrgKey } from "@c4visual/model";
import { isElementKey } from "@c4visual/model";
import {
  deriveInterfaceCatalog,
  filterInterfaceCatalog,
  type InterfaceCatalog,
  type InterfaceCatalogRow,
  interfaceDepartment,
} from "@c4visual/views";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { SourceLink } from "../editor/source-link";
import { TableExportMenu } from "../export/export-menu";
import { type ActiveFilter, FilterMenu } from "../landscape/filter-menu";
import { FilterSelect } from "../proposals/proposal-list-page";
import { useCompiled } from "../views/compiled";
import { dslPath, nameOf, qualifiedName, type Translate, usePlainT } from "../views/text";
import { DotBreaks } from "../views/ui/breaks";
import { Chip, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { ArchitectureTabs } from "./architecture-tabs";
import {
  dataTexts,
  directionText,
  findingTexts,
  formatText,
  interfaceCsvRows,
  ownerText,
  protocolText,
  triggerText,
} from "./table-texts";
import {
  type InterfacesSearch,
  interfacesFilter,
  interfacesSearch,
  MAX_TEXT,
} from "./tables-search";

const HEAD = "py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-top";
/** Column paddings: 12px between columns, the panel's 16px at both ends. */
const FIRST = "pr-1.5 pl-4";
const MIDDLE = "px-1.5";
const LAST = "pr-4 pl-1.5";

/** The CSV file's media type; the text itself starts with the byte order mark Excel needs. */
export const CSV_TYPE = "text/csv;charset=utf-8";

export function InterfacesPage(props: {
  readonly currentRef: string;
  readonly search: InterfacesSearch;
  readonly onSearchChange: (search: InterfacesSearch) => void;
}) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const headingId = useId();
  const { currentRef, search, onSearchChange } = props;
  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  const diagnostics = compiled.data?.diagnostics;
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  const catalog = useMemo(
    () =>
      model === undefined
        ? undefined
        : deriveInterfaceCatalog(model, diagnostics ?? [], collator.compare),
    [model, diagnostics, collator],
  );
  const shown = useMemo(
    () => (catalog === undefined ? [] : filterInterfaceCatalog(catalog, interfacesFilter(search))),
    [catalog, search],
  );
  const set = (change: Partial<InterfacesSearch>) =>
    onSearchChange(interfacesSearch({ ...search, ...change }));

  let body: ReactNode = null;
  if (catalog !== undefined && model !== undefined) {
    if (catalog.rows.length === 0) {
      body = <PanelMessage>{t("explore.interfaces.empty")}</PanelMessage>;
    } else if (shown.length === 0) {
      body = (
        <PanelMessage
          action={<Button onClick={() => onSearchChange({})}>{t("explore.filters.reset")}</Button>}
        >
          <span role="status">{t("explore.interfaces.emptyFiltered")}</span>
        </PanelMessage>
      );
    } else {
      body = (
        <InterfaceTable
          rows={shown}
          model={model}
          currentRef={currentRef}
          technical={technical}
          label={t("explore.interfaces.title")}
          t={pt}
        />
      );
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={t("nav.architecture")}
        title={t("explore.interfaces.title")}
        subtitle={t("explore.interfaces.subtitle")}
        actions={
          <TableExportMenu
            compiled={compiled.data}
            currentRef={currentRef}
            title={t("explore.interfaces.title")}
            fileName={t("explore.interfaces.fileName")}
            rows={model === undefined ? undefined : interfaceCsvRows(pt, model, shown, technical)}
            disabled={shown.length === 0}
          />
        }
      />
      <div className="flex flex-col gap-4">
        <ArchitectureTabs currentRef={currentRef} active="interfaces" />
        <StateMessage
          loading={compiled.isPending}
          error={compiled.error}
          step="model"
          currentRef={currentRef}
        />
        {catalog !== undefined && model !== undefined && (
          <section
            aria-labelledby={headingId}
            className="min-w-0 rounded-xl border border-border bg-surface"
          >
            <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
              <h2 id={headingId} className="font-semibold text-base">
                {t("explore.interfaces.title")}
              </h2>
              <span className="text-[13px] text-text-3" data-count={shown.length}>
                {countText(pt, shown, catalog.rows.length)}
              </span>
              <span className="flex-1" />
            </div>
            {catalog.rows.length > 0 && (
              <InterfaceFilters
                catalog={catalog}
                model={model}
                search={search}
                collator={collator}
                onChange={set}
                onReset={() => onSearchChange({})}
              />
            )}
            {body}
          </section>
        )}
      </div>
    </>
  );
}

/** "20 Schnittstellen · 2 manuell", filtered "3 von 20 Schnittstellen · 1 manuell". */
function countText(t: Translate, shown: readonly InterfaceCatalogRow[], total: number): string {
  const manual = shown.filter((row) => row.manual).length;
  const count =
    shown.length === total
      ? t("explore.interfaces.count", { count: total })
      : t("explore.interfaces.countOf", { shown: shown.length, count: total });
  return manual === 0
    ? count
    : `${count} · ${t("explore.interfaces.manualCount", { count: manual })}`;
}

function landscapeKey(value: string): LandscapeKey | undefined {
  return isElementKey(value, "element") ? value : undefined;
}

function orgKey(value: string): OrgKey | undefined {
  return isElementKey(value, "org") ? value : undefined;
}

/**
 * The search field stays visible; the compact popover holds the selects and switches.
 * Active filters stay visible as removable neutral chips, including a search loaded from the URL.
 */
function InterfaceFilters(props: {
  readonly catalog: InterfaceCatalog;
  readonly model: CompanyModel;
  readonly search: InterfacesSearch;
  readonly collator: Intl.Collator;
  readonly onChange: (change: Partial<InterfacesSearch>) => void;
  readonly onReset: () => void;
}) {
  const { t } = useTranslation();
  const searchId = useId();
  const { catalog, model, search, collator, onChange } = props;
  // The field keeps what is typed; the URL follows it and, when it changes elsewhere, sets it.
  const [query, setQuery] = useState(search.q ?? "");
  useEffect(() => {
    setQuery((current) =>
      interfacesSearch({ q: current }).q === search.q ? current : (search.q ?? ""),
    );
  }, [search.q]);

  const options = useMemo(() => {
    const named = <K extends string>(keys: Iterable<K>) =>
      [...new Set(keys)]
        .map((key) => ({ value: key, label: nameOf(model, key) }))
        .sort((a, b) => collator.compare(a.label, b.label) || (a.value < b.value ? -1 : 1));
    return {
      from: named(
        catalog.rows.flatMap((row) =>
          row.bidirectional ? [row.fromSystem, row.toSystem] : [row.fromSystem],
        ),
      ),
      to: named(
        catalog.rows.flatMap((row) =>
          row.bidirectional ? [row.fromSystem, row.toSystem] : [row.toSystem],
        ),
      ),
      departments: named(catalog.rows.flatMap((row) => interfaceDepartment(row) ?? [])),
    };
  }, [catalog, model, collator]);
  const active: ActiveFilter[] = [];
  for (const id of ["from", "to", "department"] as const) {
    const value = search[id];
    if (value === undefined) continue;
    active.push({
      id,
      label: t(
        id === "department"
          ? "explore.filters.department.label"
          : `explore.interfaces.filter.${id}.label`,
      ),
      value: nameOf(model, value),
      onRemove: () => onChange({ [id]: undefined }),
    });
  }
  for (const flag of ["manual", "findings", "local"] as const) {
    if (search[flag] === true)
      active.push({
        id: flag,
        label: t(`explore.interfaces.filter.${flag}`),
        onRemove: () => onChange({ [flag]: undefined }),
      });
  }
  if (search.q !== undefined)
    active.push({
      id: "q",
      label: t("explore.interfaces.filter.search"),
      value: search.q,
      onRemove: () => onChange({ q: undefined }),
    });

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-border border-b px-4 py-3">
      <label htmlFor={searchId} className="sr-only">
        {t("explore.interfaces.filter.search")}
      </label>
      <input
        id={searchId}
        type="search"
        value={query}
        // The URL keeps no longer text (`InterfacesSearch.q`): a longer one would empty the field.
        maxLength={MAX_TEXT}
        placeholder={t("explore.interfaces.filter.search")}
        onChange={(event) => {
          const q = event.currentTarget.value;
          setQuery(q);
          onChange({ q: q === "" ? undefined : q });
        }}
        className="min-h-10 w-full max-w-[280px] rounded-lg border border-border-input bg-surface px-3 text-sm text-text placeholder:text-text-muted"
      />
      <FilterMenu active={active} onReset={props.onReset}>
        <FilterSelect<LandscapeKey>
          stacked
          label={t("explore.interfaces.filter.from.label")}
          value={search.from}
          allLabel={t("explore.interfaces.filter.from.all")}
          options={options.from}
          parse={landscapeKey}
          onChange={(from) => onChange({ from })}
        />
        <FilterSelect<LandscapeKey>
          stacked
          label={t("explore.interfaces.filter.to.label")}
          value={search.to}
          allLabel={t("explore.interfaces.filter.to.all")}
          options={options.to}
          parse={landscapeKey}
          onChange={(to) => onChange({ to })}
        />
        {(options.departments.length > 0 || search.department !== undefined) && (
          <FilterSelect<OrgKey>
            stacked
            label={t("explore.filters.department.label")}
            value={search.department}
            allLabel={t("explore.filters.department.all")}
            options={options.departments}
            parse={orgKey}
            onChange={(department) => onChange({ department })}
          />
        )}
        {(["manual", "findings", "local"] as const).map((flag) => (
          <label key={flag} className="flex min-h-10 items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={search[flag] === true}
              onChange={(event) =>
                onChange({ [flag]: event.currentTarget.checked ? true : undefined })
              }
            />
            {t(`explore.interfaces.filter.${flag}`)}
          </label>
        ))}
      </FilterMenu>
    </div>
  );
}

function InterfaceTable(props: {
  readonly rows: readonly InterfaceCatalogRow[];
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly label: string;
  readonly t: Translate;
}) {
  const { rows, model, currentRef, technical, t } = props;
  const column = (name: string, padding: string) => (
    <th scope="col" className={cn(HEAD, padding)}>
      {t(`explore.interfaces.column.${name}`)}
    </th>
  );
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table
        aria-label={props.label}
        className={cn(
          "w-full border-collapse text-[13px]",
          // Without the Expert columns it fits a 1440px window that has a vertical scroll bar
          // (the Format cell wraps for that); with them it fits a 1920px window (the DSL path
          // and the source wrap after a dot or slash) and scrolls in the panel below.
          technical ? "min-w-[1400px]" : "min-w-[1080px]",
        )}
      >
        <thead>
          <tr className="border-border border-b">
            {column("name", FIRST)}
            {column("from", MIDDLE)}
            {column("to", MIDDLE)}
            {column("data", MIDDLE)}
            {column("kind", MIDDLE)}
            {column("format", MIDDLE)}
            {column("trigger", MIDDLE)}
            {column("direction", MIDDLE)}
            {column("owner", MIDDLE)}
            {column("findings", technical ? MIDDLE : LAST)}
            {technical && column("path", MIDDLE)}
            {technical && column("source", LAST)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.interface}
              className="border-border border-b last:border-b-0"
              data-interface={row.interface}
            >
              <td className={cn(CELL, FIRST)}>
                <Link
                  to="/r/$ref/e/$key"
                  params={{ ref: currentRef, key: row.interface }}
                  className="font-semibold text-text no-underline hover:underline"
                >
                  {row.name}
                </Link>
              </td>
              <td className={cn(CELL, MIDDLE)}>
                <EndLink model={model} currentRef={currentRef} element={row.from} />
              </td>
              <td className={cn(CELL, MIDDLE)}>
                <EndLink model={model} currentRef={currentRef} element={row.to} />
              </td>
              <td className={cn(CELL, MIDDLE, "text-text-3")}>
                {dataTexts(model, row).join(", ")}
              </td>
              <td className={cn(CELL, MIDDLE, "whitespace-nowrap")}>
                {row.manual ? (
                  <Chip className="whitespace-nowrap py-0.5">{protocolText(t, row)}</Chip>
                ) : (
                  protocolText(t, row)
                )}
              </td>
              {/* May wrap ("Excel (XLSX)"): the German table then fits beside a scroll bar. */}
              <td className={cn(CELL, MIDDLE)}>{formatText(t, row)}</td>
              {/* A schedule carries free text and may wrap; the other triggers stay on a line. */}
              <td
                className={cn(
                  CELL,
                  MIDDLE,
                  row.trigger?.kind !== "schedule" && "whitespace-nowrap",
                )}
              >
                {triggerText(t, row)}
              </td>
              <td className={cn(CELL, MIDDLE, "whitespace-nowrap")}>{directionText(t, row)}</td>
              <td className={cn(CELL, MIDDLE)}>
                <span
                  className={cn(
                    "inline-flex flex-wrap items-center gap-1.5",
                    row.owner === undefined && !row.local && "text-text-muted",
                  )}
                >
                  {ownerText(t, model, row)}
                  {row.local && (
                    <Chip tone="warning" className="whitespace-nowrap py-0.5">
                      {t("explore.interfaces.local")}
                    </Chip>
                  )}
                </span>
              </td>
              <td className={cn(CELL, technical ? MIDDLE : LAST)}>
                <span
                  className="inline-flex flex-wrap gap-1.5"
                  title={technical ? row.codes?.join(", ") : undefined}
                >
                  {findingTexts(t, row).map((finding) => (
                    <Chip
                      key={finding.severity}
                      tone={finding.severity}
                      className="whitespace-nowrap py-0.5"
                    >
                      {finding.text}
                    </Chip>
                  ))}
                </span>
              </td>
              {technical && (
                <td className={cn(CELL, MIDDLE, "font-mono text-xs leading-5")}>
                  <DotBreaks text={dslPath(row.interface)} />
                </td>
              )}
              {technical && (
                <td className={cn(CELL, LAST, "font-mono text-text-3 text-xs leading-5")}>
                  <SourceLink
                    source={row.declaredAt}
                    currentRef={currentRef}
                    className="leading-5"
                    wrap
                  />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** An endpoint by its qualified name ("ERP · Vertrieb"), linked to its element page if it exists. */
function EndLink(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly element: LandscapeKey;
}) {
  const label = qualifiedName(props.model, props.element);
  if (props.model.elements[props.element] === undefined) return <span>{label}</span>;
  return (
    <Link to="/r/$ref/e/$key" params={{ ref: props.currentRef, key: props.element }}>
      {label}
    </Link>
  );
}
