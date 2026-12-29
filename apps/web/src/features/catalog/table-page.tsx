/**
 * The page of one physical table (`/r/$ref/e/data-sources/$key`), laid out like a record page,
 * without tabs (the design's choice): the header (breadcrumb „Architektur · Datenquellen ·
 * DWH-Tabelle“ or „… · Quelltabelle“, the physical name with its key for Experts, the key columns
 * and the system), the table in a definition list (System, Datenbank / Schema, Rolle, Bildet ab,
 * Körnung, Lädt aus, Geladen in, Geladen über, Verknüpft mit, dbt-Modell, Kennzahlen, Hinweise)
 * beside the rail („Befunde“, the findings on the table and its columns; Experts „Quelle“
 * with „Im Editor öffnen“), then the full-width „Spalten“ table: Spalte · Datentyp · Schlüssel ·
 * Verweis auf · Bildet ab · Lädt aus · Hinweise · DSL-Pfad. What it shows is the derived business
 * model's physical layer through `@c4visual/views` (`deriveDataSources`, `deriveColumnList`,
 * `deriveLoadTable`) and the join paths (`joinPaths`); the page decides nothing of its own.
 * Database, schema, datatype, dbt model and DSL paths are technical: Expert mode only. The header's
 * button „Herkunft als Diagramm“ opens the lineage diagram of the first KPI (by key) in the table's
 * „Kennzahlen“, none for a table no KPI reads. Management mode names the table, its columns and the
 * tables and columns it names in business words (`business-names.ts`): „Rechnungsposition · DWH“,
 * „Nettowert“; a table or column that maps nothing keeps its physical name.
 */
import {
  type CompanyModel,
  type Diagnostic,
  type ElementKey,
  type InterfaceKey,
  joinPaths,
  type MeasureKey,
  type PhysicalTable,
  type SchemaKey,
  type SemanticModel,
  semanticModel,
  type Trigger,
} from "@c4visual/model";
import {
  type ColumnList,
  type ColumnListRow,
  columnLoadsFromLabel,
  columnText,
  type DataSourceRow,
  type DataSources,
  dataSourceHoldsLabel,
  dataSourceRoleLabel,
  deriveColumnList,
  deriveDataSources,
  deriveLoadTable,
  filterLoadTable,
  type LoadTable,
} from "@c4visual/views";
import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { useAreas } from "../../lib/areas";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { ELEMENT_CARD, ElementRail, ElementRow } from "../element/element-rail";
import { Fact, Lines } from "../kpis/kpi-page";
import { CELL, FIRST, HEAD, KpiLinks, LAST, MIDDLE } from "../kpis/kpi-table";
import { LineageLink } from "../kpis/lineage-link";
import { DataLink } from "../masterdata/fields-panel";
import { type Compiled, useCompiled } from "../views/compiled";
import { dslPath, enumLabel, findElement, nameOf, type Translate, usePlainT } from "../views/text";
import { DotBreaks } from "../views/ui/breaks";
import { Label, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { businessColumnText, columnName, tableBusinessName, tableName } from "./business-names";
import { CELL_LINK, ElementLink, labelText, SystemLinks, TableLink } from "./data-sources-page";

/**
 * The column shares of the „Spalten“ table: Spalte, Datentyp, Schlüssel, Verweis auf,
 * Bildet ab, Lädt aus, Hinweise, DSL-Pfad; without the Expert columns Datentyp and DSL-Pfad.
 */
const COLUMN_SHARES = { expert: [13, 12, 9, 14, 14, 16, 9, 13], plain: [16, 9, 17, 20, 22, 16] };

/** Everything the page shows of one table, derived once per model. */
interface TableView {
  readonly table: PhysicalTable;
  readonly row: DataSourceRow;
  readonly sources: DataSources;
  readonly columns: ColumnList;
  readonly loads: LoadTable;
  readonly semantic: SemanticModel;
}

export function TablePage(props: { readonly currentRef: string; readonly tableKey: string }) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const content = useContentLocale();
  const { audience } = useAudience();
  const technical = audience === "expert";
  // Management reads the table and its columns in business words.
  const business = audience === "management";
  const { currentRef } = props;
  const kpis = useAreas(currentRef).isOn("kpis");
  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  const diagnostics = compiled.data?.diagnostics;
  const view = useMemo((): TableView | undefined => {
    if (model === undefined) return undefined;
    const table = findElement(model, props.tableKey);
    if (table?.kind !== "table") return undefined;
    const semantic = semanticModel(model);
    const sources = deriveDataSources(model, diagnostics ?? [], semantic);
    const row = sources.rows.find((candidate) => candidate.table === table.key);
    const columns = deriveColumnList(model, table.key, diagnostics ?? [], semantic);
    if (row === undefined || columns === undefined) return undefined;
    return { table, row, sources, columns, loads: deriveLoadTable(model, semantic), semantic };
  }, [model, diagnostics, props.tableKey]);
  // „Herkunft als Diagramm“: the lineage of the first KPI the table feeds.
  const lineageFocus =
    view === undefined || !kpis ? undefined : tableMeasures(view.semantic, view.table.key)[0];
  const side = view?.row.side ?? "source";
  const kind = pt(`explore.dataSources.page.kind.${side}`);
  const facts: string[] = [];
  if (view !== undefined && model !== undefined) {
    const keys = view.columns.rows
      .filter((row) => row.key)
      .map((row) => columnName(model, row.column, business));
    if (keys.length > 0) {
      facts.push(t("explore.dataSources.page.keyLine", { columns: keys.join(", ") }));
    }
    if (view.row.system !== undefined) {
      facts.push(
        t("explore.dataSources.page.systemLine", {
          system: nameOf(model, view.row.system),
        }),
      );
    }
  }
  const title =
    view === undefined || model === undefined
      ? t("shell.pages.element")
      : tableName(pt, model, view.table.key, business);
  return (
    <>
      <PageHeader
        eyebrow={`${t("nav.architecture")} · ${t("explore.dataSources.title")}${
          view === undefined ? "" : ` · ${kind}`
        }`}
        documentTitle={title}
        title={
          <>
            {business ? <span lang={content}>{title}</span> : title}
            {technical && (
              <span className="ml-2 font-mono font-normal text-[15px] text-text-muted tracking-normal">
                <span className="sr-only">{" · "}</span>
                {props.tableKey}
              </span>
            )}
          </>
        }
        subtitle={
          facts.length > 0 ? (
            <span lang={content} data-table-facts="">
              {facts.join(" · ")}
            </span>
          ) : undefined
        }
        actions={
          lineageFocus === undefined ? undefined : (
            <LineageLink currentRef={currentRef} focus={lineageFocus} />
          )
        }
      />
      <div className="flex flex-col gap-4">
        <StateMessage
          loading={compiled.isPending}
          error={compiled.error}
          step="model"
          currentRef={currentRef}
        />
        {compiled.data !== undefined && view === undefined && (
          <div className="rounded-xl border border-border bg-surface">
            <PanelMessage>{t("explore.state.notFound")}</PanelMessage>
          </div>
        )}
        {compiled.data !== undefined && view !== undefined && (
          <>
            <ElementRow>
              <TableDetails
                view={view}
                kind={kind}
                model={compiled.data.model}
                currentRef={currentRef}
                technical={technical}
                business={business}
              />
              <TableRail compiled={compiled.data} table={view.table} currentRef={currentRef} />
            </ElementRow>
            <ColumnsPanel
              list={view.columns}
              model={compiled.data.model}
              currentRef={currentRef}
              technical={technical}
              business={business}
            />
          </>
        )}
      </div>
    </>
  );
}

/** A trigger in words, a schedule with its text („Zeitgesteuert: nächtlich“), as Schnittstellen. */
function triggerText(t: Translate, trigger: Trigger | undefined): string {
  if (trigger === undefined) return "";
  const label = enumLabel(t, "trigger", trigger.kind);
  return trigger.kind === "schedule"
    ? t("explore.interfaces.schedule", { trigger: label, schedule: trigger.schedule })
    : label;
}

/** One join of the table: the table it reaches, its own columns and the role's fields. */
interface JoinLine {
  readonly table: SchemaKey;
  readonly columns: readonly string[];
  readonly role: string;
}

/**
 * „Verknüpft mit“: the derivable joins whose fact table is this one (`joinPaths`), the
 * first step's own columns (in business words with `business`) and the role by its fields'
 * names, each once, in the joins' order.
 */
function joinLines(model: CompanyModel, table: SchemaKey, business: boolean): JoinLine[] {
  const lines: JoinLine[] = [];
  const seen = new Set<string>();
  for (const join of joinPaths(model).joins) {
    if (join.factTable !== table || !join.derivable || join.table === undefined) continue;
    const first = join.steps[0];
    if (first === undefined) continue;
    const columns = first.pairs.map((pair) => columnName(model, pair.from, business));
    const role = join.role.map((field) => nameOf(model, field)).join(" → ");
    const id = `${join.table} ${columns.join(",")} ${role}`;
    if (seen.has(id)) continue;
    seen.add(id);
    lines.push({ table: join.table, columns, role });
  }
  return lines;
}

/** The KPIs whose origin reaches this table (the physical model's `measures`), in key order. */
function tableMeasures(semantic: SemanticModel, table: SchemaKey): MeasureKey[] {
  return semantic.physical.measures
    .filter((origin) =>
      [...origin.sourceTables, ...origin.dwhTables].some((stored) => stored.table === table),
    )
    .map((origin) => origin.measure);
}

/** The table as a definition list. */
function TableDetails(props: {
  readonly view: TableView;
  readonly kind: string;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly business: boolean;
}) {
  const t = usePlainT();
  const { locale } = useLocale();
  const { view, model, currentRef, technical, business } = props;
  const kpis = useAreas(currentRef).isOn("kpis");
  const { row, table, sources } = view;
  const label = (name: string) => t(`explore.dataSources.page.fact.${name}`);
  const systems = useMemo(
    () => new Map(sources.rows.map((entry) => [entry.table, entry.system] as const)),
    [sources],
  );
  const into = filterLoadTable(view.loads, { table: table.key }).filter(
    (load) => load.into === table.key,
  );
  const interfaces = new Map<InterfaceKey, Trigger | undefined>();
  for (const load of into) {
    for (const entry of load.interfaces) interfaces.set(entry.interface, entry.trigger);
  }
  const uncovered = into.some((load) => load.uncovered.length > 0);
  const joins = joinLines(model, table.key, business);
  const measures = tableMeasures(view.semantic, table.key);
  const owner = row.owner === undefined ? undefined : model.elements[row.owner];
  const technology =
    owner !== undefined && "technology" in owner && typeof owner.technology === "string"
      ? owner.technology
      : undefined;
  // Two lines of one header name it once (it keys the header's links).
  const header = [
    ...new Set(
      row.holds.flatMap((data) => {
        const element = model.elements[data];
        return element?.kind === "transactionData" && element.partOf !== undefined
          ? [element.partOf]
          : [];
      }),
    ),
  ];
  const grains = [
    ...new Set(
      row.holds.flatMap((data) => {
        const element = model.elements[data];
        return element?.kind === "transactionData" && element.grain !== undefined
          ? [element.grain]
          : [];
      }),
    ),
  ];
  const roleNote =
    row.role === "fact" || (row.role === "dimension" && row.kind !== "date")
      ? t(`explore.dataSources.page.roleNote.${row.role}`)
      : undefined;
  return (
    <section
      lang={locale}
      aria-label={props.kind}
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-surface p-5 text-[13px] [--element-label-width:152px]",
        ELEMENT_CARD,
      )}
    >
      <Label>{props.kind}</Label>
      <dl className="m-0 grid grid-cols-[var(--element-label-width)_minmax(0,1fr)] gap-x-2.5 gap-y-[7px]">
        <Fact name="system" label={label("system")} t={t}>
          <SystemLinks model={model} currentRef={currentRef} row={row} />
          {technical && technology !== undefined && (
            <span className="text-text-muted"> · {technology}</span>
          )}
        </Fact>
        {technical && (
          <Fact name="databaseSchema" label={label("databaseSchema")} t={t}>
            {row.database !== undefined && `${row.database} · `}
            <Link
              to="/r/$ref/e/$key"
              params={{ ref: currentRef, key: row.schema }}
              className={CELL_LINK}
            >
              {row.schemaName}
            </Link>
          </Fact>
        )}
        <Fact name="role" label={label("role")} t={t}>
          {labelText(t, dataSourceRoleLabel(row))}
          {roleNote !== undefined && <span className="text-text-muted"> {roleNote}</span>}
        </Fact>
        <Fact name="holds" label={label("holds")} t={t}>
          {row.holds.length > 0 ? (
            <>
              {row.holds.map((data, index) => (
                <Fragment key={data}>
                  {index > 0 && ", "}
                  <DataLink
                    model={model}
                    currentRef={currentRef}
                    data={data}
                    className={CELL_LINK}
                  />
                </Fragment>
              ))}
              {header.length > 0 && (
                <>
                  <span className="text-text-muted">
                    {" "}
                    {t("explore.dataSources.page.withHeader")}
                  </span>{" "}
                  {header.map((data, index) => (
                    <Fragment key={data}>
                      {index > 0 && ", "}
                      <DataLink
                        model={model}
                        currentRef={currentRef}
                        data={data}
                        className={CELL_LINK}
                      />
                    </Fragment>
                  ))}
                </>
              )}
            </>
          ) : (
            labelText(t, dataSourceHoldsLabel(sources.refs, row))
          )}
        </Fact>
        {grains.length > 0 && (
          <Fact name="grain" label={label("grain")} workspace t={t}>
            {grains.join(" · ")}
          </Fact>
        )}
        {row.loadsFrom.length > 0 && (
          <Fact name="loadsFrom" label={label("loadsFrom")} t={t}>
            <TableList
              model={model}
              currentRef={currentRef}
              tables={row.loadsFrom}
              systems={systems}
              business={business}
            />
          </Fact>
        )}
        {row.loadedInto.length > 0 && (
          <Fact name="loadedInto" label={label("loadedInto")} t={t}>
            <TableList
              model={model}
              currentRef={currentRef}
              tables={row.loadedInto}
              systems={systems}
              business={business}
            />
          </Fact>
        )}
        {(interfaces.size > 0 || uncovered) && (
          <Fact name="loadedVia" label={label("loadedVia")} t={t}>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {[...interfaces].map(([key, trigger]) => (
                <li key={key}>
                  <ElementLink model={model} currentRef={currentRef} element={key} />
                  {trigger !== undefined && (
                    <span className="text-text-muted"> · {triggerText(t, trigger)}</span>
                  )}
                </li>
              ))}
              {uncovered && (
                <li className="text-text-muted">{t("explore.dataSources.page.noInterface")}</li>
              )}
            </ul>
          </Fact>
        )}
        {joins.length > 0 && (
          <Fact name="joins" label={label("joins")} t={t}>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {joins.map((join) => (
                <li key={`${join.table} ${join.columns.join(",")} ${join.role}`}>
                  <TableLink currentRef={currentRef} table={join.table}>
                    {tableName(t, model, join.table, business)}
                  </TableLink>{" "}
                  {t("explore.dataSources.page.joinVia", { columns: join.columns.join(", ") })}
                  {join.role !== "" && (
                    <span className="text-text-muted">
                      {" · "}
                      {t("explore.dataSources.page.joinRole", { role: join.role })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </Fact>
        )}
        {technical && row.dbt !== undefined && (
          <Fact name="dbt" label={label("dbt")} t={t}>
            <span className="font-mono text-xs">{row.dbt}</span>
          </Fact>
        )}
        {kpis && measures.length > 0 && (
          <Fact name="measures" label={label("measures")} t={t}>
            <KpiLinks model={model} currentRef={currentRef} elements={measures} />
          </Fact>
        )}
        {row.caveats.length > 0 && (
          <Fact name="caveats" label={label("caveats")} workspace t={t}>
            <Lines items={row.caveats} />
          </Fact>
        )}
      </dl>
    </section>
  );
}

/**
 * Tables one per line, each with its system („RECHNUNGSPOS · ERP“), as the design's „Lädt aus“;
 * with `business` (Management) by its business name, which names its system already
 * („Ausgangsrechnung · ERP“), so only a table without one adds the system.
 */
function TableList(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly tables: readonly SchemaKey[];
  readonly systems: ReadonlyMap<SchemaKey, ElementKey | undefined>;
  readonly business: boolean;
}) {
  const { model, currentRef, tables, systems, business } = props;
  const t = usePlainT();
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {tables.map((table) => {
        const system = systems.get(table);
        const own = business ? tableBusinessName(t, model, table) : undefined;
        return (
          <li key={table}>
            <TableLink currentRef={currentRef} table={table}>
              {own ?? nameOf(model, table)}
            </TableLink>
            {system !== undefined && own === undefined && (
              <>
                {" · "}
                <ElementLink model={model} currentRef={currentRef} element={system} />
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The findings about a table: on the table and on its columns (the list's Befunde). */
export function tableFindings(compiled: Compiled, table: PhysicalTable): Diagnostic[] {
  return compiled.diagnostics.filter((diagnostic) => {
    if (diagnostic.target === undefined) return false;
    if (diagnostic.target === table.key) return true;
    const target = compiled.model.elements[diagnostic.target];
    return target?.kind === "column" && target.parent === table.key;
  });
}

/** The rail: „Befunde“ on the table and its columns, for Experts „Quelle“. */
function TableRail(props: {
  readonly compiled: Compiled;
  readonly table: PhysicalTable;
  readonly currentRef: string;
}) {
  const { compiled, table } = props;
  const findings = useMemo(() => tableFindings(compiled, table), [compiled, table]);
  return (
    <ElementRail
      findings={findings}
      model={compiled.model}
      source={table.provenance}
      currentRef={props.currentRef}
    />
  );
}

/** The full-width „Spalten“ table, in the field tables' look. */
function ColumnsPanel(props: {
  readonly list: ColumnList;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly business: boolean;
}) {
  const t = usePlainT();
  const { list, model, currentRef, technical, business } = props;
  const title = t("explore.dataSources.page.columns");
  const names = [
    "column",
    ...(technical ? ["datatype"] : []),
    "key",
    "references",
    "maps",
    "loadsFrom",
    "caveats",
    ...(technical ? ["path"] : []),
  ];
  const shares = COLUMN_SHARES[technical ? "expert" : "plain"];
  const padding = (index: number) =>
    index === 0 ? FIRST : index === names.length - 1 ? LAST : MIDDLE;
  return (
    <section
      aria-label={title}
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface"
    >
      <div className="flex flex-wrap items-center gap-3 border-border border-b px-[18px] py-3.5">
        <h2 className="font-semibold text-base">{title}</h2>
        <span className="text-[13px] text-text-3">
          {t("explore.dataSources.page.columnCount", { count: list.rows.length })}
        </span>
      </div>
      {list.rows.length === 0 ? (
        <PanelMessage>{t("explore.dataSources.page.noColumns")}</PanelMessage>
      ) : (
        <div className="relative overflow-x-auto overflow-y-hidden">
          <table aria-label={title} className="w-full table-fixed border-collapse text-[13px]">
            <colgroup>
              {names.map((name, index) => (
                <col key={name} style={{ width: `${shares[index]}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr className="border-border border-b">
                {names.map((name, index) => (
                  <th key={name} scope="col" className={cn(HEAD, padding(index))}>
                    {t(
                      name === "path"
                        ? "views.table.column.path"
                        : `views.table.columns.column.${name}`,
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row) => (
                <tr
                  key={row.column}
                  className="border-border border-b last:border-b-0"
                  data-column={row.column}
                >
                  {names.map((name, index) => (
                    <td
                      key={name}
                      className={cn(
                        CELL,
                        padding(index),
                        name === "datatype" && "whitespace-nowrap",
                        name === "path" && "font-mono text-xs leading-5",
                      )}
                    >
                      <ColumnCell
                        name={name}
                        list={list}
                        row={row}
                        model={model}
                        currentRef={currentRef}
                        business={business}
                        t={t}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * A column by „TABELLE.SPALTE“, linked to its table's page; in Management mode (`business`) in
 * business words, „Rechnungsnummer · Ausgangsrechnung · ERP“.
 */
function ColumnLink(props: {
  readonly list: ColumnList;
  readonly currentRef: string;
  readonly column: SchemaKey;
  readonly business?: { readonly model: CompanyModel; readonly t: Translate };
}) {
  const content = useContentLocale();
  if (props.business !== undefined) {
    const { model, t } = props.business;
    const table = props.column.slice(0, props.column.lastIndexOf(".")) as SchemaKey;
    const words = <span lang={content}>{businessColumnText(t, model, props.column)}</span>;
    if (model.elements[table]?.kind !== "table") return words;
    return (
      <TableLink currentRef={props.currentRef} table={table}>
        {words}
      </TableLink>
    );
  }
  const text = columnText(props.list.refs, props.column);
  const table = props.column.slice(0, props.column.lastIndexOf(".")) as SchemaKey;
  if (props.list.refs[table] === undefined) return <DotBreaks text={text} />;
  return (
    <TableLink currentRef={props.currentRef} table={table}>
      <DotBreaks text={text} />
    </TableLink>
  );
}

function ColumnCell(props: {
  readonly name: string;
  readonly list: ColumnList;
  readonly row: ColumnListRow;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly business: boolean;
  readonly t: Translate;
}): ReactNode {
  const { name, list, row, model, currentRef, business, t } = props;
  const content = useContentLocale();
  const words = business ? { model, t } : undefined;
  switch (name) {
    case "column":
      return business ? (
        <span className="font-semibold" lang={content}>
          {columnName(model, row.column, true)}
        </span>
      ) : (
        <span className="font-semibold">{row.name}</span>
      );
    case "datatype":
      return row.datatype ?? "";
    case "key":
      return row.key ? t("views.table.fields.keyField") : "";
    case "references":
      return row.references === undefined ? null : (
        <ColumnLink
          list={list}
          currentRef={currentRef}
          column={row.references}
          {...(words === undefined ? {} : { business: words })}
        />
      );
    case "maps":
      if (row.field === undefined) return null;
      return (
        <>
          <ElementLink model={model} currentRef={currentRef} element={row.field} />
          {row.role ? (
            <span className="text-text-muted" lang={content}>
              {" "}
              {t("explore.dataSources.page.roleSuffix")}
            </span>
          ) : (
            row.object !== undefined && (
              <>
                {" · "}
                <DataLink
                  model={model}
                  currentRef={currentRef}
                  data={row.object}
                  className={CELL_LINK}
                />
              </>
            )
          )}
        </>
      );
    case "loadsFrom": {
      if (row.loadsFrom.length === 0) {
        const label = columnLoadsFromLabel(list, row);
        const text = labelText(t, label);
        return text === "" ? null : <span className="text-text-muted">{text}</span>;
      }
      return row.loadsFrom.map((source, index) => {
        const system = list.systems[source.slice(0, source.lastIndexOf("."))];
        return (
          <Fragment key={source}>
            {index > 0 && ", "}
            <ColumnLink
              list={list}
              currentRef={currentRef}
              column={source}
              {...(words === undefined ? {} : { business: words })}
            />
            {words === undefined && system !== undefined && system !== list.system && (
              <span className="text-text-muted" lang={content}>
                {` (${nameOf(model, system)})`}
              </span>
            )}
          </Fragment>
        );
      });
    }
    case "caveats":
      return row.caveats.join(" ");
    case "path":
      return <DotBreaks text={dslPath(row.column)} />;
    default:
      return null;
  }
}
