/**
 * „Tabellen“ on a system's page: the system's schemas
 * with their tables (what each maps, the number of columns) and where they load into, a section of
 * the element page's definition list; „In Datenquellen zeigen“ is the page header's button
 * (`SystemDataSourcesButton`). The rows are the Datenquellen list's (`deriveDataSources`) whose
 * system at system level is this one; nothing is derived here. A schema's row is named by the
 * system or container its `system` names; the database and the schema's physical name are technical
 * (Expert mode only).
 */
import {
  type CompanyModel,
  compareElementKeys,
  type LandscapeKey,
  type SchemaKey,
  semanticModel,
} from "@c4visual/model";
import { type DataSourceRow, dataSourceHoldsLabel, deriveDataSources } from "@c4visual/views";
import { Fragment, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useContentLocale } from "../../i18n/use-locale";
import { DataSourcesButton } from "../element/element-links";
import { DataLink } from "../masterdata/fields-panel";
import { nameOf, type Translate } from "../views/text";
import { Label } from "../views/ui/panel";
import { CELL_LINK, ElementLink, labelText, TableLink } from "./data-sources-page";

/** One schema of the system: its first table's row (schema, owner) and its tables. */
interface SchemaTables {
  readonly first: DataSourceRow;
  readonly rows: DataSourceRow[];
}

/** The derived sources per model and language: the header button and the section share one run. */
const SOURCES_CACHE = new WeakMap<
  CompanyModel,
  Map<string, ReturnType<typeof deriveDataSources>>
>();

function sourcesOf(model: CompanyModel, language: string, collator: Intl.Collator) {
  let byLanguage = SOURCES_CACHE.get(model);
  if (byLanguage === undefined) {
    byLanguage = new Map();
    SOURCES_CACHE.set(model, byLanguage);
  }
  let sources = byLanguage.get(language);
  if (sources === undefined) {
    sources = deriveDataSources(model, [], semanticModel(model), collator.compare);
    byLanguage.set(language, sources);
  }
  return sources;
}

/** The Datenquellen rows whose system at system level is `system`, derived once per model. */
function useSystemSources(model: CompanyModel, system: LandscapeKey) {
  const { i18n } = useTranslation();
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  const sources = useMemo(
    () => sourcesOf(model, i18n.language, collator),
    [model, i18n.language, collator],
  );
  const own = useMemo(() => sources.rows.filter((row) => row.system === system), [sources, system]);
  return { sources, own, collator };
}

/**
 * „In Datenquellen zeigen“: the Datenquellen list filtered to the system, on the DWH
 * side when all its tables lie there; nothing when no table of the ref lies in it.
 */
export function SystemDataSourcesButton(props: {
  readonly model: CompanyModel;
  readonly system: LandscapeKey;
  readonly currentRef: string;
}) {
  const { own } = useSystemSources(props.model, props.system);
  if (own.length === 0) return null;
  const side = own.every((row) => row.side === "dwh") ? "dwh" : undefined;
  return <DataSourcesButton currentRef={props.currentRef} system={props.system} side={side} />;
}

/** The section for `system`; nothing when no table of the ref lies in it. */
export function SystemTables(props: {
  readonly model: CompanyModel;
  readonly system: LandscapeKey;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly t: Translate;
}) {
  const content = useContentLocale();
  const { model, system, currentRef, technical, t } = props;
  const { sources, own, collator } = useSystemSources(model, system);
  if (own.length === 0) return null;
  const bySchema = new Map<SchemaKey, SchemaTables>();
  for (const row of own) {
    const entry = bySchema.get(row.schema);
    if (entry === undefined) bySchema.set(row.schema, { first: row, rows: [row] });
    else entry.rows.push(row);
  }
  const ownerName = (row: DataSourceRow) => nameOf(model, row.owner ?? system);
  // By the system or container the schema names, then by the schema's physical name and key.
  const schemas = [...bySchema.values()].sort(
    (a, b) =>
      collator.compare(ownerName(a.first), ownerName(b.first)) ||
      collator.compare(a.first.schemaName, b.first.schemaName) ||
      compareElementKeys(a.first.schema, b.first.schema),
  );
  const systems = new Map(sources.rows.map((row) => [row.table, row.system] as const));
  const loadedInto = [...new Set(own.flatMap((row) => row.loadedInto))].sort(
    (a, b) => collator.compare(nameOf(model, a), nameOf(model, b)) || compareElementKeys(a, b),
  );
  return (
    <section className="flex flex-col gap-2" aria-label={t("explore.element.fact.tables")}>
      <Label>{t("explore.element.fact.tables")}</Label>
      <dl className="m-0 grid grid-cols-[var(--element-label-width)_minmax(0,1fr)] gap-x-2.5 gap-y-[7px]">
        {schemas.map(({ first, rows }) => {
          return (
            <div key={first.schema} className="contents" data-schema={first.schema}>
              <dt className="text-text-muted" lang={content}>
                {ownerName(first)}
              </dt>
              <dd className="m-0 min-w-0 hyphens-auto [overflow-wrap:anywhere]">
                {technical && (
                  <span className="text-text-muted">
                    {first.database === undefined
                      ? first.schemaName
                      : `${first.database} · ${first.schemaName}`}
                  </span>
                )}
                <ul className="m-0 flex list-none flex-col gap-1 p-0">
                  {rows.map((row) => {
                    const holds = labelText(t, dataSourceHoldsLabel(sources.refs, row));
                    return (
                      <li key={row.table} data-table={row.table}>
                        <TableLink currentRef={currentRef} table={row.table}>
                          {row.name}
                        </TableLink>
                        {holds !== "" && (
                          <>
                            {" · "}
                            <Holds row={row} model={model} currentRef={currentRef} label={holds} />
                          </>
                        )}{" "}
                        <span className="text-text-muted">
                          {`· ${t("explore.dataSources.page.columnCount", { count: row.columns })}`}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </dd>
            </div>
          );
        })}
        {loadedInto.length > 0 && (
          <div className="contents" data-fact="loadedInto">
            <dt className="text-text-muted">{t("explore.element.fact.loadsInto")}</dt>
            <dd className="m-0 min-w-0 hyphens-auto [overflow-wrap:anywhere]">
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {loadedInto.map((table) => {
                  const into = systems.get(table);
                  return (
                    <li key={table}>
                      <TableLink currentRef={currentRef} table={table}>
                        {nameOf(model, table)}
                      </TableLink>
                      {into !== undefined && (
                        <>
                          {" · "}
                          <ElementLink model={model} currentRef={currentRef} element={into} />
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}

/** What a table maps: its data as links, else its org dimension or „Kalender“ in muted words. */
function Holds(props: {
  readonly row: DataSourceRow;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly label: string;
}) {
  const { row, model, currentRef } = props;
  if (row.holds.length === 0) return <span className="text-text-muted">{props.label}</span>;
  return row.holds.map((data, index) => (
    <Fragment key={data}>
      {index > 0 && ", "}
      <DataLink model={model} currentRef={currentRef} data={data} className={CELL_LINK} />
    </Fragment>
  ));
}
