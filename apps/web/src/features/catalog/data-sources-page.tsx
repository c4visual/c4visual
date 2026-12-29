/**
 * "Datenquellen" (`/r/$ref/e/data-sources`): the physical
 * tables of the ref as a full-width table in the Schnittstellen table's look, with the filter
 * „Quellsysteme | DWH“ (the segmented control of „Zeilen: …“, no label, „Quellsysteme“ first).
 * Quellsysteme: Tabelle · System / Schema · Bildet ab · Spalten · Geladen in · Befunde · DSL-Pfad;
 * DWH: Tabelle · System / Schema · Rolle · Bildet ab · Lädt aus · dbt-Modell · Befunde · DSL-Pfad.
 * The rows come from `@c4visual/views` (`deriveDataSources`, `filterDataSources`),
 * sorted by physical name in the page's language; the filters live in the URL (`tables-search.ts`).
 * The schema line, the dbt model and the DSL path are technical: Expert mode only.
 * Management mode names the tables in business words, sorted and found by them too
 * (`business-names.ts`); the downloads keep the physical names.
 * The header offers „Tabellenliste herunterladen (.xlsx)“ (the import template of the open ref,
 * whose sheet „Tabellen“ the schema import reads), for Experts „Aus Tabelle
 * übernehmen“, and the export of the shown table.
 */
import type { CompanyModel, ElementKey, LandscapeKey, SchemaKey } from "@c4visual/model";
import { isElementKey, semanticModel } from "@c4visual/model";
import {
  type DataSourceRow,
  type DataSourceSide,
  type DataSources,
  type DataSourcesFilter,
  dataSourceHoldsLabel,
  dataSourceRoleLabel,
  dataSourcesLabels,
  dataSourcesLine,
  deriveDataSources,
  filterDataSources,
  type ViewLabel,
} from "@c4visual/views";
import { Link } from "@tanstack/react-router";
import { DownloadIcon } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { currentLocale } from "../../i18n";
import { useContentLocale } from "../../i18n/use-locale";
import { areaOfKind, useAreas } from "../../lib/areas";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { TableExportMenu } from "../export/export-menu";
import { templateUrl } from "../import/templates";
import { CELL, FIRST, HEAD, LAST, labelTexts, MIDDLE } from "../kpis/kpi-table";
import { CatalogImportButton } from "../kpis/measures-page";
import { type ActiveFilter, FilterMenu } from "../landscape/filter-menu";
import { DataLink } from "../masterdata/fields-panel";
import { FilterSelect } from "../proposals/proposal-list-page";
import { useCompiled } from "../views/compiled";
import { dslPath, nameOf, type Translate, usePlainT } from "../views/text";
import { DotBreaks } from "../views/ui/breaks";
import { Chip, PanelMessage, Segmented } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { ArchitectureTabs } from "./architecture-tabs";
import { tableBusinessName, tableName } from "./business-names";
import { findingTexts } from "./table-texts";
import {
  type DataSourcesSearch,
  dataSourcesFilter,
  dataSourcesSearch,
  MAX_TEXT,
} from "./tables-search";

/** A link in a cell: the accent colour, underlined on hover (the design's cell links). */
export const CELL_LINK = "no-underline hover:underline";

/**
 * The column shares of each list (full width, fixed shares, headings wrapped between words),
 * in the columns' order; Expert mode adds the schema line and the technical columns.
 */
const SHARES: Record<DataSourceSide, Record<"expert" | "plain", readonly number[]>> = {
  // Tabelle, System / Schema, Bildet ab, Spalten, Geladen in, Befunde (, DSL-Pfad)
  source: { expert: [15, 18, 15, 8, 14, 11, 19], plain: [18, 21, 20, 9, 18, 14] },
  // Tabelle, System / Schema, Rolle, Bildet ab, Lädt aus (, dbt-Modell), Befunde (, DSL-Pfad)
  dwh: { expert: [13, 17, 9, 14, 16, 11, 9, 11], plain: [17, 20, 11, 18, 20, 14] },
};

export function DataSourcesPage(props: {
  readonly currentRef: string;
  readonly search: DataSourcesSearch;
  readonly onSearchChange: (search: DataSourcesSearch) => void;
}) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const { audience } = useAudience();
  const technical = audience === "expert";
  // Management reads tables in business words.
  const business = audience === "management";
  const headingId = useId();
  const { currentRef, search, onSearchChange } = props;
  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  const diagnostics = compiled.data?.diagnostics;
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  const sources = useMemo(
    () =>
      model === undefined
        ? undefined
        : deriveDataSources(model, diagnostics ?? [], semanticModel(model), collator.compare),
    [model, diagnostics, collator],
  );
  const filter = dataSourcesFilter(search);
  const side = filter.side ?? "source";
  const sideRows = useMemo(
    () => (sources === undefined ? [] : filterDataSources(sources, { side })),
    [sources, side],
  );
  const shown = useMemo(() => {
    if (sources === undefined) return [];
    const current = dataSourcesFilter(search);
    const found = filterDataSources(sources, current);
    if (!business || model === undefined) return found;
    return businessRows(sources, current, found, (row) =>
      tableBusinessName(pt, model, row.table),
    ).sort(
      (a, b) =>
        collator.compare(
          tableName(pt, model, a.table, true),
          tableName(pt, model, b.table, true),
        ) || (a.table < b.table ? -1 : a.table > b.table ? 1 : 0),
    );
  }, [sources, search, business, model, pt, collator]);
  const set = (change: Partial<DataSourcesSearch>) =>
    onSearchChange(dataSourcesSearch({ ...search, ...change }));
  // The side is the list shown, not a filter: „Filter zurücksetzen“ keeps it.
  const reset = () => onSearchChange(side === "dwh" ? { side } : {});
  const filtered = shown.length !== sideRows.length;

  let body: ReactNode = null;
  if (sources !== undefined && model !== undefined) {
    if (sources.rows.length === 0) {
      body = <PanelMessage>{t("explore.dataSources.empty")}</PanelMessage>;
    } else if (sideRows.length === 0) {
      body = (
        <PanelMessage>
          {t(
            side === "dwh"
              ? "explore.dataSources.emptySide.dwh"
              : "explore.dataSources.emptySide.source",
          )}
        </PanelMessage>
      );
    } else if (shown.length === 0) {
      body = (
        <PanelMessage action={<Button onClick={reset}>{t("explore.filters.reset")}</Button>}>
          <span role="status">{t("explore.dataSources.emptyFiltered")}</span>
        </PanelMessage>
      );
    } else {
      body = (
        <DataSourceTable
          sources={sources}
          rows={shown}
          side={side}
          model={model}
          currentRef={currentRef}
          technical={technical}
          business={business}
          label={t("explore.dataSources.title")}
          t={pt}
        />
      );
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={t("nav.architecture")}
        title={t("explore.dataSources.title")}
        subtitle={t("explore.dataSources.subtitle")}
        actions={
          <>
            <TableListButton currentRef={currentRef} />
            <CatalogImportButton />
            <TableExportMenu
              compiled={compiled.data}
              currentRef={currentRef}
              title={t("explore.dataSources.title")}
              fileName={t("explore.dataSources.fileName")}
              rows={
                sources === undefined
                  ? undefined
                  : labelTexts(pt, dataSourcesLabels(sources, side, shown, technical))
              }
              disabled={shown.length === 0}
            />
          </>
        }
      />
      <div className="flex flex-col gap-4">
        <ArchitectureTabs currentRef={currentRef} active="dataSources" />
        <StateMessage
          loading={compiled.isPending}
          error={compiled.error}
          step="model"
          currentRef={currentRef}
        />
        {sources !== undefined && model !== undefined && (
          <section
            aria-labelledby={headingId}
            className="min-w-0 rounded-xl border border-border bg-surface"
          >
            <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
              <h2 id={headingId} className="font-semibold text-base">
                {t("explore.dataSources.title")}
              </h2>
              <span className="text-[13px] text-text-3" data-count={shown.length}>
                {countText(pt, shown, side, filtered ? sideRows.length : undefined)}
              </span>
              <span className="flex-1" />
            </div>
            {sources.rows.length > 0 && (
              <DataSourceFilters
                sources={sources}
                model={model}
                search={search}
                side={side}
                collator={collator}
                onChange={set}
                onReset={reset}
              />
            )}
            {body}
          </section>
        )}
      </div>
    </>
  );
}

/** A label of the views in the page's language. */
export function labelText(t: Translate, label: ViewLabel): string {
  return "text" in label ? label.text : t(label.key, label.params);
}

/**
 * Management's search: the rows `filterDataSources` found, and those whose business name
 * holds every word of the filter's text (the other filters still apply), in the table's order.
 */
function businessRows(
  sources: DataSources,
  filter: DataSourcesFilter,
  found: readonly DataSourceRow[],
  name: (row: DataSourceRow) => string | undefined,
): DataSourceRow[] {
  const words = (filter.text ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  if (words.length === 0) return [...found];
  const hits = new Set(found);
  const { text: _text, ...rest } = filter;
  const others = filterDataSources(sources, rest);
  return others.filter((row) => {
    if (hits.has(row)) return true;
    const own = name(row)?.toLowerCase();
    return own !== undefined && words.every((word) => own.includes(word));
  });
}

/**
 * The count line of the shown rows (`dataSourcesLine`): „3 Tabellen in 2 Systemen · 9 Spalten“,
 * filtered „1 von 3 Tabellen in 1 System · 4 Spalten“.
 */
function countText(
  t: Translate,
  shown: readonly DataSourceRow[],
  side: DataSourceSide,
  total: number | undefined,
): string {
  return dataSourcesLine(shown, side)
    .map((group, index) =>
      group
        .map((label, at) =>
          index === 0 && at === 0 && total !== undefined
            ? t("explore.dataSources.countOf", { shown: shown.length, count: total })
            : labelText(t, label),
        )
        .join(" "),
    )
    .join(" · ");
}

/**
 * „Tabellenliste herunterladen (.xlsx)“: the import template of the open ref,
 * headers in the UI language, whose sheet „Tabellen“ lists the ref's tables with their columns
 * (ADR-0032 update 2026-11-29; the BI partner's handover). A plain same-origin link:
 * the server answers the file as an attachment, so every reader downloads it with the session
 * cookie, as the KPI catalogue's Kennzahlenhandbuch.
 */
function TableListButton(props: { readonly currentRef: string }) {
  const { t, i18n } = useTranslation();
  return (
    <Button asChild>
      <a href={templateUrl(props.currentRef, "xlsx", "tables", currentLocale(i18n))}>
        <DownloadIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        {t("explore.dataSources.download")}
      </a>
    </Button>
  );
}

function landscapeKey(value: string): LandscapeKey | undefined {
  return isElementKey(value, "element") ? value : undefined;
}

/**
 * The filter row: the search field, the Filter button with the system select and „Nur mit
 * Befunden“, then „Quellsysteme | DWH“. Active filters stay visible as removable chips.
 */
function DataSourceFilters(props: {
  readonly sources: DataSources;
  readonly model: CompanyModel;
  readonly search: DataSourcesSearch;
  readonly side: DataSourceSide;
  readonly collator: Intl.Collator;
  readonly onChange: (change: Partial<DataSourcesSearch>) => void;
  readonly onReset: () => void;
}) {
  const { t } = useTranslation();
  const searchId = useId();
  const { sources, model, search, side, collator, onChange } = props;
  // The field keeps what is typed; the URL follows it and, when it changes elsewhere, sets it.
  const [query, setQuery] = useState(search.q ?? "");
  useEffect(() => {
    setQuery((current) =>
      dataSourcesSearch({ q: current }).q === search.q ? current : (search.q ?? ""),
    );
  }, [search.q]);
  const systems = useMemo(
    () =>
      [
        ...new Set(
          sources.rows.flatMap((row) =>
            row.side === side && row.system !== undefined ? [row.system] : [],
          ),
        ),
      ]
        .map((key) => ({ value: key, label: nameOf(model, key) }))
        .sort((a, b) => collator.compare(a.label, b.label) || (a.value < b.value ? -1 : 1)),
    [sources, side, model, collator],
  );

  const active: ActiveFilter[] = [];
  if (search.system !== undefined) {
    const system = search.system;
    active.push({
      id: "system",
      label: t("explore.dataSources.filter.system.label"),
      value: nameOf(model, system),
      onRemove: () => onChange({ system: undefined }),
    });
  }
  if (search.findings === true)
    active.push({
      id: "findings",
      label: t("explore.dataSources.filter.findings"),
      onRemove: () => onChange({ findings: undefined }),
    });
  if (search.q !== undefined)
    active.push({
      id: "q",
      label: t("explore.dataSources.filter.search"),
      value: search.q,
      onRemove: () => onChange({ q: undefined }),
    });

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-border border-b px-4 py-3">
      <label htmlFor={searchId} className="sr-only">
        {t("explore.dataSources.filter.search")}
      </label>
      <input
        id={searchId}
        type="search"
        value={query}
        // The URL keeps no longer text (`DataSourcesSearch.q`): a longer one would empty the field.
        maxLength={MAX_TEXT}
        placeholder={t("explore.dataSources.filter.search")}
        onChange={(event) => {
          const q = event.currentTarget.value;
          setQuery(q);
          onChange({ q: q === "" ? undefined : q });
        }}
        className="min-h-10 w-full max-w-[280px] rounded-lg border border-border-input bg-surface px-3 text-sm text-text placeholder:text-text-muted"
      />
      <FilterMenu active={active} onReset={props.onReset}>
        {(systems.length > 0 || search.system !== undefined) && (
          <FilterSelect<LandscapeKey>
            stacked
            label={t("explore.dataSources.filter.system.label")}
            value={search.system}
            allLabel={t("explore.dataSources.filter.system.all")}
            options={systems}
            parse={landscapeKey}
            onChange={(system) => onChange({ system })}
          />
        )}
        <label className="flex min-h-10 items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={search.findings === true}
            onChange={(event) =>
              onChange({ findings: event.currentTarget.checked ? true : undefined })
            }
          />
          {t("explore.dataSources.filter.findings")}
        </label>
      </FilterMenu>
      <Segmented<DataSourceSide>
        label={t("explore.dataSources.side.label")}
        options={[
          { value: "source", label: t("explore.dataSources.side.source") },
          { value: "dwh", label: t("explore.dataSources.side.dwh") },
        ]}
        value={side}
        // Another list has other systems: the system filter falls away with the side.
        onChange={(next) =>
          onChange({ side: next === "dwh" ? "dwh" : undefined, system: undefined })
        }
      />
    </div>
  );
}

function DataSourceTable(props: {
  readonly sources: DataSources;
  readonly rows: readonly DataSourceRow[];
  readonly side: DataSourceSide;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly business: boolean;
  readonly label: string;
  readonly t: Translate;
}) {
  const { sources, rows, side, model, currentRef, technical, business, t } = props;
  const content = useContentLocale();
  const systems = useMemo(
    () => new Map(sources.rows.map((row) => [row.table, row.system] as const)),
    [sources],
  );
  const columns: { readonly name: string; readonly label: string; readonly shown: boolean }[] = [
    { name: "table", label: t("views.table.sources.column.table"), shown: true },
    {
      name: "system",
      label: t(
        technical ? "explore.dataSources.column.systemSchema" : "views.table.sources.column.system",
      ),
      shown: true,
    },
    { name: "role", label: t("views.table.sources.column.role"), shown: side === "dwh" },
    { name: "holds", label: t("views.table.sources.column.holds"), shown: true },
    { name: "columns", label: t("views.table.sources.column.columns"), shown: side === "source" },
    {
      name: "loadedInto",
      label: t("views.table.sources.column.loadedInto"),
      shown: side === "source",
    },
    { name: "loadsFrom", label: t("views.table.sources.column.loadsFrom"), shown: side === "dwh" },
    { name: "dbt", label: t("views.table.sources.column.dbt"), shown: side === "dwh" && technical },
    { name: "findings", label: t("views.table.sources.column.findings"), shown: true },
    { name: "path", label: t("views.table.column.path"), shown: technical },
  ];
  const visible = columns.filter((column) => column.shown);
  const shares = SHARES[side][technical ? "expert" : "plain"];
  const padding = (index: number) =>
    index === 0 ? FIRST : index === visible.length - 1 ? LAST : MIDDLE;
  const cell = (row: DataSourceRow, name: string): ReactNode => {
    switch (name) {
      case "table":
        return (
          <TableLink
            currentRef={currentRef}
            table={row.table}
            className="font-semibold text-text no-underline hover:underline"
          >
            {business ? (
              <span lang={content}>{tableName(t, model, row.table, true)}</span>
            ) : (
              row.name
            )}
          </TableLink>
        );
      case "system":
        return (
          <>
            <SystemLinks model={model} currentRef={currentRef} row={row} />
            {technical && (
              <div className="text-text-3">
                {row.database === undefined
                  ? row.schemaName
                  : `${row.database} · ${row.schemaName}`}
              </div>
            )}
          </>
        );
      case "role":
        return labelText(t, dataSourceRoleLabel(row));
      case "holds":
        return row.holds.length > 0 ? (
          row.holds.map((data, index) => (
            <Fragment key={data}>
              {index > 0 && ", "}
              <DataLink model={model} currentRef={currentRef} data={data} className={CELL_LINK} />
            </Fragment>
          ))
        ) : (
          <span className="text-text-muted">
            {labelText(t, dataSourceHoldsLabel(sources.refs, row))}
          </span>
        );
      case "columns":
        return row.columns;
      case "loadedInto":
        return (
          <TableLinks
            model={model}
            currentRef={currentRef}
            tables={row.loadedInto}
            systems={systems}
            business={business}
          />
        );
      case "loadsFrom":
        return (
          <TableLinks
            model={model}
            currentRef={currentRef}
            tables={row.loadsFrom}
            systems={systems}
            own={row.system ?? "none"}
            business={business}
          />
        );
      case "dbt":
        return row.dbt ?? "";
      case "findings":
        return (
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
        );
      case "path":
        return <DotBreaks text={dslPath(row.table)} />;
      default:
        return null;
    }
  };
  const cellClass: Record<string, string> = {
    columns: "tabular-nums",
    dbt: "font-mono text-xs leading-5",
    path: "font-mono text-xs leading-5",
  };
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table
        aria-label={props.label}
        className="w-full table-fixed border-collapse text-[13px]"
        data-side={side}
      >
        <colgroup>
          {visible.map((column, index) => (
            <col key={column.name} style={{ width: `${shares[index]}%` }} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-border border-b">
            {visible.map((column, index) => (
              <th key={column.name} scope="col" className={cn(HEAD, padding(index))}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.table}
              className="border-border border-b last:border-b-0"
              data-table={row.table}
            >
              {visible.map((column, index) => (
                <td
                  key={column.name}
                  className={cn(CELL, padding(index), cellClass[column.name])}
                  lang={column.name === "holds" ? content : undefined}
                >
                  {cell(row, column.name)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A link to a table's page (`/r/$ref/e/data-sources/$key`). */
export function TableLink(props: {
  readonly currentRef: string;
  readonly table: SchemaKey;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <Link
      to="/r/$ref/e/data-sources/$key"
      params={{ ref: props.currentRef, key: props.table }}
      className={props.className ?? CELL_LINK}
    >
      {props.children}
    </Link>
  );
}

/** An element by name, linked to its element page; a key the model lacks as text. */
export function ElementLink(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly element: ElementKey;
}) {
  const content = useContentLocale();
  const areas = useAreas(props.currentRef);
  const name = nameOf(props.model, props.element);
  const element = props.model.elements[props.element];
  // Without a page of its own (ADR-0055) it is a name.
  if (element === undefined || !areas.isOn(areaOfKind(element.kind)))
    return <span lang={content}>{name}</span>;
  return (
    <Link
      to="/r/$ref/e/$key"
      params={{ ref: props.currentRef, key: props.element }}
      lang={content}
      className={CELL_LINK}
    >
      {name}
    </Link>
  );
}

/**
 * System: the system the schema names, as „System › Container“ when it names a container (or a
 * module) of the system, each linked to its element page.
 */
export function SystemLinks(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly row: { readonly owner?: LandscapeKey; readonly system?: LandscapeKey };
}) {
  const { model, currentRef, row } = props;
  const owner = row.owner ?? row.system;
  if (owner === undefined) return null;
  if (row.system === undefined || row.system === owner) {
    return <ElementLink model={model} currentRef={currentRef} element={owner} />;
  }
  return (
    <>
      <ElementLink model={model} currentRef={currentRef} element={row.system} />
      {" › "}
      <ElementLink model={model} currentRef={currentRef} element={owner} />
    </>
  );
}

/**
 * Tables as links to their pages, comma-separated, in the given order. With `own`, a run of tables
 * of another system ends with that system in parentheses („RECHNUNGSPOS, RECHNUNGSKOPF (ERP)“).
 * With `business` (Management) a table reads its business name, which names its system
 * („Ausgangsrechnung · ERP“), so only a table without one gets the parentheses.
 */
export function TableLinks(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly tables: readonly SchemaKey[];
  readonly systems: ReadonlyMap<SchemaKey, LandscapeKey | undefined>;
  readonly own?: LandscapeKey | "none";
  readonly business?: boolean;
}) {
  const { model, currentRef, tables, systems } = props;
  const t = usePlainT();
  const content = useContentLocale();
  const businessName = (table: SchemaKey) =>
    props.business === true ? tableBusinessName(t, model, table) : undefined;
  return tables.map((table, index) => {
    const system = systems.get(table);
    const next = tables[index + 1];
    const own = businessName(table);
    const named =
      props.own !== undefined &&
      own === undefined &&
      system !== undefined &&
      system !== props.own &&
      (next === undefined || systems.get(next) !== system || businessName(next) !== undefined);
    return (
      <Fragment key={table}>
        {index > 0 && ", "}
        {model.elements[table] === undefined ? (
          dslPath(table)
        ) : (
          <TableLink currentRef={currentRef} table={table}>
            {own === undefined ? nameOf(model, table) : <span lang={content}>{own}</span>}
          </TableLink>
        )}
        {named && (
          <span className="text-text-muted" lang={content}>
            {` (${nameOf(model, system)})`}
          </span>
        )}
      </Fragment>
    );
  });
}
