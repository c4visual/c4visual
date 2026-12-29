/**
 * "Stammdaten", tab Datenmodell (`/r/$ref/masterdata/data-model`):
 * „Diagramm | Busmatrix“, the diagram the default (`data-model-diagram.tsx`), the bus
 * matrix at `?view=busMatrix`. The bus matrix is in the Datenhoheitsmatrix look (its panel and
 * table, the frozen header row and first column), rows the records (Bewegungsdaten with fields),
 * columns the dimensions they reach (Stammdaten by name, then Werk, Gesellschaft, Zeit), each cell
 * the roles as text („Auftraggeber, Warenempfänger“), in one tone; a role that
 * comes through the header's field says so on hover and for screen readers („über …“). The
 * coverage line („4 Kennzahlen · 3 mit Daten verknüpft · …“) is the panel header's count line.
 * The table fills the width, its columns share it, the headings are horizontal; the
 * longer list goes down, without a switch; a row heading is the name in bold and, in Expert mode,
 * its id (the fields and the source are on the record's page; the export keeps each record's
 * „Felder“ and „mit Bedeutung“). The page fills the window and the matrix scrolls in the room
 * left. Both come from `packages/views` (`deriveBusMatrix`, `deriveDataCoverage`) over
 * the derived business model (`semanticModel`), on the main thread from the compiled model
 * (no layout, so no worker). The tab shows in KeyUser and Expert mode; opened by its
 * address in Management mode, the page still shows (a mode is a preset, never a permission).
 */
import { type CompanyModel, type DataKey, semanticModel } from "@c4visual/model";
import {
  type BusMatrixColumn,
  type BusMatrixTable,
  type BusMatrixTableCell,
  busMatrixLabels,
  busMatrixRoleText,
  type DataCoverage,
  dataCoverageLine,
  deriveBusMatrix,
  deriveDataCoverage,
} from "@c4visual/views";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { useContentLocale } from "../../i18n/use-locale";
import { useAreas } from "../../lib/areas";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { TableExportMenu } from "../export/export-menu";
import { labelTexts } from "../kpis/kpi-table";
import { useCompiled } from "../views/compiled";
import { dslPath, type Translate, usePlainT } from "../views/text";
import { Panel, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { DataModelDiagram } from "./data-model-diagram";
import { DataModelViewSwitch } from "./data-model-links";
import type { DataModelSearch } from "./data-model-search";
import { DataLink } from "./fields-panel";
import { MasterDataTabs } from "./master-data-tabs";
import {
  firstColumnNeed,
  HeadingWords,
  HeadLabel,
  longerListDown,
  MATRIX_CELL,
  MatrixColumns,
  useMatrixColumns,
} from "./matrix-axes";
import { headingNeed } from "./matrix-headings";
import {
  MATRIX_CORNER,
  MATRIX_FILL_BODY,
  MATRIX_FILL_PANEL,
  MATRIX_HEAD_COLUMN,
  MATRIX_ROW_HEAD,
  MATRIX_TABLE,
  MATRIX_THEAD,
  markScrolled,
  matrixScroller,
  TechnicalId,
} from "./matrix-table";

/** The bus matrix and the coverage of a compiled model, names sorted in the page's language. */
function useDataModel(
  model: CompanyModel | undefined,
): { readonly matrix: BusMatrixTable; readonly coverage: DataCoverage } | undefined {
  const { i18n } = useTranslation();
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  return useMemo(() => {
    if (model === undefined) return undefined;
    const semantic = semanticModel(model);
    return {
      matrix: deriveBusMatrix(model, semantic, collator.compare),
      coverage: deriveDataCoverage(model, semantic, collator.compare),
    };
  }, [model, collator]);
}

/** The coverage line: „4 Kennzahlen · 3 mit Daten verknüpft · 3 mit Definition · 2 mit Zeitbezug“. */
export function coverageText(t: Translate, coverage: DataCoverage): string {
  return dataCoverageLine(coverage)
    .map((label) => ("text" in label ? label.text : t(label.key, label.params)))
    .join(" · ");
}

/** The lists of the Busmatrix that can go down: its records, or the dimensions. */
export const BUS_MATRIX_ROWS = ["records", "dimensions"] as const;
export type BusMatrixRows = (typeof BUS_MATRIX_ROWS)[number];

/**
 * The export's rows (current orientation: a row per record) with each record's „Felder“ and „mit
 * Bedeutung“ after its name: the counts that are not in the matrix itself but on the record's
 * page.
 */
export function withFieldCounts(
  t: Translate,
  rows: readonly (readonly string[])[],
  matrix: BusMatrixTable,
  coverage: DataCoverage,
): string[][] {
  const facts = new Map(coverage.facts.map((fact) => [fact.fact, fact]));
  return rows.map((cells, index) => {
    const [first = "", ...rest] = cells;
    if (index === 0) {
      return [
        first,
        t("views.table.coverage.column.fields"),
        t("views.table.coverage.column.described"),
        ...rest,
      ];
    }
    const fact = facts.get(matrix.rows[index - 1]?.fact ?? ("" as DataKey));
    return [
      first,
      fact === undefined ? "" : String(fact.fields),
      fact === undefined ? "" : String(fact.described),
      ...rest,
    ];
  });
}

export function DataModelPage(props: {
  readonly currentRef: string;
  readonly search: DataModelSearch;
}) {
  return props.search.view === "busMatrix" ? (
    <BusMatrixPage currentRef={props.currentRef} />
  ) : (
    <DataModelDiagram currentRef={props.currentRef} search={props.search} />
  );
}

/**
 * Which list of the Busmatrix goes down: always the longer one, the records when
 * both are as long; it has no switch (one of its lists stays short).
 */
export function busMatrixRows(matrix: BusMatrixTable): BusMatrixRows {
  return longerListDown(BUS_MATRIX_ROWS, [matrix.rows.length, matrix.columns.length]);
}

/** „Busmatrix“ (`?view=busMatrix`): the matrix fills the window. */
function BusMatrixPage(props: { readonly currentRef: string }) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const { currentRef } = props;
  const kpis = useAreas(currentRef).isOn("kpis");
  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  const data = useDataModel(model);

  return (
    <>
      <PageHeader
        eyebrow={t("nav.masterData")}
        title={t("explore.dataModel.title")}
        subtitle={t(kpis ? "explore.dataModel.subtitle" : "explore.dataModel.subtitleWithoutKpis")}
        actions={
          <>
            <DataModelViewSwitch currentRef={currentRef} value="busMatrix" />
            <TableExportMenu
              compiled={compiled.data}
              currentRef={currentRef}
              title={t("explore.dataModel.busMatrix")}
              fileName={t("explore.dataModel.fileName")}
              rows={
                data === undefined
                  ? undefined
                  : withFieldCounts(
                      pt,
                      labelTexts(pt, busMatrixLabels(data.matrix, data.matrix.rows, technical)),
                      data.matrix,
                      data.coverage,
                    )
              }
              disabled={data === undefined || data.matrix.rows.length === 0}
            />
          </>
        }
      />
      <div className="flex min-h-0 flex-col gap-4">
        <MasterDataTabs currentRef={currentRef} active="dataModel" />
        <StateMessage
          loading={compiled.isPending}
          error={compiled.error}
          step="model"
          currentRef={currentRef}
        />
        {data !== undefined && model !== undefined && (
          <Panel
            aria-label={t("explore.dataModel.busMatrix")}
            title={t("explore.dataModel.busMatrix")}
            className={MATRIX_FILL_PANEL}
            bodyClassName={MATRIX_FILL_BODY}
            // Its numbers are all about KPIs.
            {...(kpis && {
              hint: <span data-coverage-line="">{coverageText(pt, data.coverage)}</span>,
            })}
          >
            {data.matrix.rows.length === 0 ? (
              <PanelMessage>{t("explore.dataModel.empty")}</PanelMessage>
            ) : (
              <BusMatrix
                matrix={data.matrix}
                model={model}
                currentRef={currentRef}
                technical={technical}
                rows={busMatrixRows(data.matrix)}
                t={pt}
              />
            )}
          </Panel>
        )}
      </div>
    </>
  );
}

/** A column's header: the master data's name, else Werk, Gesellschaft or Zeit. */
function columnName(t: Translate, matrix: BusMatrixTable, column: BusMatrixColumn): string {
  if (column === "site" || column === "legalEntity" || column === "time") {
    return t(`views.table.busMatrix.column.${column}`);
  }
  return matrix.refs[column]?.name ?? dslPath(column);
}

/** A dimension's id for Expert mode: the master data's path, none for Werk, Gesellschaft, Zeit. */
function columnId(column: BusMatrixColumn): string | undefined {
  return column.startsWith("data:") ? dslPath(column) : undefined;
}

interface BusMatrixProps {
  readonly matrix: BusMatrixTable;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly t: Translate;
}

function BusMatrix(props: BusMatrixProps & { readonly rows: BusMatrixRows }) {
  const { t } = props;
  return (
    <div className={matrixScroller(true)} data-matrix-scroll="" onScroll={markScrolled}>
      {props.rows === "records" ? (
        <RecordRows {...props} label={t("explore.dataModel.busMatrix")} />
      ) : (
        <DimensionRows {...props} label={t("explore.dataModel.busMatrix")} />
      )}
    </div>
  );
}

/** The design's orientation: a row per record, a column per dimension. */
function RecordRows(props: BusMatrixProps & { readonly label: string }) {
  const { matrix, t } = props;
  const content = useContentLocale();
  const corner = t("views.table.busMatrix.column.fact");
  const sizes = useMatrixColumns({
    first: firstColumnNeed(
      corner,
      matrix.rows.map((row) => ({
        name: row.name,
        ...(props.technical ? { id: dslPath(row.fact) } : {}),
      })),
    ),
    columns: matrix.columns.map((column) => headingNeed([columnName(t, matrix, column)])),
  });
  return (
    <table ref={sizes.ref} className={MATRIX_TABLE} style={sizes.style} aria-label={props.label}>
      <MatrixColumns sizes={sizes} />
      <thead className={MATRIX_THEAD}>
        <tr className="text-text-muted">
          <th scope="col" className={MATRIX_CORNER}>
            {corner}
          </th>
          {matrix.columns.map((column) => (
            <th
              key={column}
              scope="col"
              title={columnName(t, matrix, column)}
              className={MATRIX_HEAD_COLUMN}
              data-column={column}
              lang={column.startsWith("data:") ? content : undefined}
            >
              <HeadLabel>
                <HeadingWords text={columnName(t, matrix, column)} />
              </HeadLabel>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {matrix.rows.map((row, index) => {
          const cells = new Map(row.cells.map((cell) => [cell.column, cell]));
          const line = index > 0 && "border-border border-t";
          return (
            <tr key={row.fact} className="bg-surface" data-record={row.fact}>
              <th scope="row" className={cn(MATRIX_ROW_HEAD, line)}>
                <span className="font-semibold text-text">
                  <DataLink
                    model={props.model}
                    currentRef={props.currentRef}
                    data={row.fact}
                    className="text-text no-underline hover:underline"
                  />
                </span>
                {props.technical && <TechnicalId id={dslPath(row.fact)} />}
              </th>
              {matrix.columns.map((column) => (
                <td
                  key={column}
                  className={cn(MATRIX_CELL, line)}
                  data-column={column}
                  lang={content}
                >
                  <Roles matrix={matrix} cell={cells.get(column)} t={t} />
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Swapped, when the dimensions are the longer list: a row per dimension, a column per record. */
function DimensionRows(props: BusMatrixProps & { readonly label: string }) {
  const { matrix, t } = props;
  const content = useContentLocale();
  const corner = t("explore.dataModel.column.dimension");
  const sizes = useMatrixColumns({
    first: firstColumnNeed(
      corner,
      matrix.columns.map((column) => {
        const id = props.technical ? columnId(column) : undefined;
        return { name: columnName(t, matrix, column), ...(id === undefined ? {} : { id }) };
      }),
    ),
    columns: matrix.rows.map((row) => headingNeed([row.name])),
  });
  return (
    <table ref={sizes.ref} className={MATRIX_TABLE} style={sizes.style} aria-label={props.label}>
      <MatrixColumns sizes={sizes} />
      <thead className={MATRIX_THEAD}>
        <tr className="text-text-muted">
          <th scope="col" className={MATRIX_CORNER}>
            {corner}
          </th>
          {matrix.rows.map((row) => (
            <th
              key={row.fact}
              scope="col"
              title={row.name}
              className={cn(MATRIX_HEAD_COLUMN, "font-normal")}
              data-record={row.fact}
            >
              <HeadLabel>
                <span className="font-semibold text-text">
                  <DataLink
                    model={props.model}
                    currentRef={props.currentRef}
                    data={row.fact}
                    className="text-text no-underline hover:underline"
                  >
                    <HeadingWords text={row.name} />
                  </DataLink>
                </span>
              </HeadLabel>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {matrix.columns.map((column, index) => {
          const line = index > 0 && "border-border border-t";
          const id = props.technical ? columnId(column) : undefined;
          return (
            <tr key={column} className="bg-surface" data-column={column}>
              <th
                scope="row"
                className={cn(MATRIX_ROW_HEAD, line)}
                lang={column.startsWith("data:") ? content : undefined}
              >
                <span className="font-semibold text-text">{columnName(t, matrix, column)}</span>
                {id !== undefined && <TechnicalId id={id} />}
              </th>
              {matrix.rows.map((row) => (
                <td
                  key={row.fact}
                  className={cn(MATRIX_CELL, line)}
                  data-record={row.fact}
                  lang={content}
                >
                  <Roles
                    matrix={matrix}
                    cell={row.cells.find((cell) => cell.column === column)}
                    t={t}
                  />
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * A cell: the record's roles in the dimension as text („Auftraggeber, Warenempfänger“), one
 * `data-role` each, in one tone. A role that comes through the header's field says so on hover and
 * for screen readers („über den Kopf …“).
 */
function Roles(props: {
  readonly matrix: BusMatrixTable;
  readonly cell: BusMatrixTableCell | undefined;
  readonly t: Translate;
}) {
  const { matrix, t } = props;
  if (props.cell === undefined || props.cell.roles.length === 0) return null;
  return (
    <span data-roles="">
      {props.cell.roles.map((role, index) => {
        const header =
          role.viaHeader === undefined
            ? undefined
            : (matrix.refs[role.viaHeader]?.name ?? dslPath(role.viaHeader));
        const via = header === undefined ? undefined : t("explore.dataModel.viaHeader", { header });
        return (
          <span key={role.path.join(" ")}>
            {index > 0 && ", "}
            <span data-role="" title={via}>
              {busMatrixRoleText(matrix.refs, role.path)}
              {via !== undefined && <span className="sr-only">{` (${via})`}</span>}
            </span>
          </span>
        );
      })}
    </span>
  );
}
