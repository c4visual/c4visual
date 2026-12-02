/**
 * "Prozesse × Systeme" (`/r/$ref/e/process-matrix`): which process touches which system,
 * as a matrix in the look of the Datenhoheitsmatrix. Rows are the processes, grouped by their
 * owning department; columns the systems their steps run on (catalog first, then local, by name;
 * modules count for their system and are named in the cell's tooltip), then "ohne IT" for the
 * steps on no system. A cell shows the number of steps and opens the journey with those steps
 * highlighted (`?system=`); the headers open the journey and the element page and carry the
 * totals ("in 3 Prozessen", "6 Schritte · 3 Systeme"). The first column and the header stay in
 * place while the matrix scrolls inside its panel. The page fills the window and
 * never scrolls, the footnote stays under the scroller, and „Zeilen: Prozesse | Systeme“ beside
 * the filter swaps the axes (the longer list goes down until the user chooses; remembered per
 * user, never in the URL). The table fills the width, its columns share it (each at
 * least as wide as its heading needs), the headings are horizontal and wrap to two lines
 * between words; a row heading is the name
 * in bold and, in Expert mode, its id, the totals on hover and for screen readers. The filter by department lives in the URL;
 * the matrix comes from `@c4visual/views` (`deriveProcessSystemMatrix`). "CSV herunterladen"
 * saves exactly the shown rows and columns.
 */
import type { CompanyModel, LandscapeKey, OrgKey } from "@c4visual/model";
import { isElementKey } from "@c4visual/model";
import {
  deriveProcessSystemMatrix,
  filterProcessSystemMatrix,
  type ProcessSystemMatrix,
  type ProcessSystemRow,
  processSystemTotals,
} from "@c4visual/views";
import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { TableExportMenu } from "../export/export-menu";
import {
  COUNT_CHIP,
  COUNT_LOOK,
  firstColumnNeed,
  HeadingWords,
  HeadLabel,
  longerListDown,
  MATRIX_CELL,
  MatrixColumns,
  RowsSwitch,
  useMatrixColumns,
  useMatrixRows,
} from "../masterdata/matrix-axes";
import { headingNeed } from "../masterdata/matrix-headings";
import {
  MATRIX_CORNER,
  MATRIX_FILL_PANEL,
  MATRIX_HEAD_COLUMN,
  MATRIX_ROW_HEAD,
  MATRIX_TABLE,
  MATRIX_THEAD,
  markScrolled,
  matrixScroller,
  TechnicalId,
} from "../masterdata/matrix-table";
import { type JourneySystem, NO_SYSTEM } from "../process-journey/journey-search";
import { FilterSelect } from "../proposals/proposal-list-page";
import { useCompiled } from "../views/compiled";
import { dslPath, nameOf, type Translate, usePlainT } from "../views/text";
import { Label, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { ArchitectureTabs } from "./architecture-tabs";
import { processMatrixCsvRows } from "./table-texts";
import { type ProcessMatrixSearch, processMatrixFilter } from "./tables-search";

/**
 * A department's label stays at the left while its group row scrolls across. The header row and
 * the first column are the Datenhoheitsmatrix's frozen panes (`MATRIX_HEAD`, `MATRIX_FROZEN`).
 */
const STICKY_FIRST = "sticky left-0 z-[1] bg-surface";

export function ProcessMatrixPage(props: {
  readonly currentRef: string;
  readonly search: ProcessMatrixSearch;
  readonly onSearchChange: (search: ProcessMatrixSearch) => void;
}) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const headingId = useId();
  const { currentRef, search, onSearchChange } = props;
  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  const stepSequences = compiled.data?.stepSequences;
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  const matrix = useMemo(
    () =>
      model === undefined
        ? undefined
        : deriveProcessSystemMatrix(
            model,
            stepSequences === undefined ? {} : { stepSequences },
            collator.compare,
          ),
    [model, stepSequences, collator],
  );
  const shown = useMemo(
    () =>
      matrix === undefined
        ? undefined
        : filterProcessSystemMatrix(matrix, processMatrixFilter(search)),
    [matrix, search],
  );
  const departments = useMemo(
    () =>
      matrix === undefined || model === undefined
        ? []
        : [...new Set(matrix.rows.map((row) => row.department))].map((key) => ({
            value: key,
            label: nameOf(model, key),
          })),
    [matrix, model],
  );
  // The longer list goes down unless the user chose: counted on the whole matrix, so
  // the department filter never turns it.
  const [rows, setRows] = useMatrixRows(
    "processMatrix",
    PROCESS_MATRIX_ROWS,
    matrix === undefined ? "processes" : processMatrixDefaultRows(matrix),
  );

  let body: ReactNode = null;
  if (matrix !== undefined && shown !== undefined && model !== undefined) {
    if (matrix.rows.length === 0) {
      body = <PanelMessage>{t("explore.processMatrix.empty")}</PanelMessage>;
    } else if (shown.rows.length === 0) {
      body = (
        <PanelMessage
          action={<Button onClick={() => onSearchChange({})}>{t("explore.filters.reset")}</Button>}
        >
          <span role="status">
            {t("explore.processMatrix.emptyDepartment", {
              department: search.department === undefined ? "" : nameOf(model, search.department),
            })}
          </span>
        </PanelMessage>
      );
    } else {
      body = (
        <MatrixTable
          matrix={shown}
          model={model}
          currentRef={currentRef}
          technical={technical}
          rows={rows}
          label={t("explore.processMatrix.title")}
          t={pt}
        />
      );
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={t("nav.architecture")}
        title={t("explore.processMatrix.title")}
        subtitle={t("explore.processMatrix.subtitle")}
        actions={
          <TableExportMenu
            compiled={compiled.data}
            currentRef={currentRef}
            title={t("explore.processMatrix.title")}
            fileName={t("explore.processMatrix.fileName")}
            rows={
              model === undefined || shown === undefined
                ? undefined
                : processMatrixCsvRows(pt, model, shown, technical)
            }
            disabled={shown === undefined || shown.rows.length === 0}
          />
        }
      />
      <div className="flex min-h-0 flex-col gap-4">
        <ArchitectureTabs currentRef={currentRef} active="processMatrix" />
        <StateMessage
          loading={compiled.isPending}
          error={compiled.error}
          step="model"
          currentRef={currentRef}
        />
        {matrix !== undefined && shown !== undefined && (
          <section
            aria-labelledby={headingId}
            className={cn(
              "min-w-0 overflow-hidden rounded-xl border border-border bg-surface",
              MATRIX_FILL_PANEL,
            )}
          >
            <div className="flex shrink-0 flex-wrap items-center gap-3 border-border border-b px-[18px] py-3.5">
              <h2 id={headingId} className="font-semibold text-base">
                {t("explore.processMatrix.title")}
              </h2>
              <span className="text-[13px] text-text-3">
                {t("explore.processMatrix.count", { count: shown.rows.length })}
                {" · "}
                {t("explore.processMatrix.systems", { count: shown.systems.length })}
              </span>
              <span className="flex-1" />
              {(departments.length > 0 || search.department !== undefined) && (
                <FilterSelect<OrgKey>
                  label={t("explore.filters.department.label")}
                  value={search.department}
                  allLabel={t("explore.filters.department.all")}
                  options={departments}
                  parse={(value) => (isElementKey(value, "org") ? value : undefined)}
                  onChange={(department) =>
                    onSearchChange(department === undefined ? {} : { department })
                  }
                />
              )}
              {shown.rows.length > 0 && (
                <RowsSwitch
                  options={PROCESS_MATRIX_ROWS.map((value) => ({
                    value,
                    label: t(`explore.processMatrix.rows.${value}`),
                  }))}
                  value={rows}
                  onChange={setRows}
                />
              )}
            </div>
            {body}
            {shown.rows.length > 0 && (
              <p className="shrink-0 border-border border-t px-[18px] py-2.5 text-[13px] text-text-3">
                {t("explore.processMatrix.hint")}
              </p>
            )}
          </section>
        )}
      </div>
    </>
  );
}

/** The lists of „Prozesse × Systeme“ that can go down: the processes, or the systems. */
export const PROCESS_MATRIX_ROWS = ["processes", "systems"] as const;
export type ProcessMatrixRows = (typeof PROCESS_MATRIX_ROWS)[number];

/** The longer list goes down: the processes, or the systems („ohne IT“ counts as one). */
export function processMatrixDefaultRows(matrix: ProcessSystemMatrix): ProcessMatrixRows {
  const withoutIt = matrix.rows.some((row) => row.withoutSystem.length > 0);
  return longerListDown(PROCESS_MATRIX_ROWS, [
    matrix.rows.length,
    matrix.systems.length + (withoutIt ? 1 : 0),
  ]);
}

interface TableProps {
  readonly matrix: ProcessSystemMatrix;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly t: Translate;
}

function MatrixTable(
  props: TableProps & { readonly rows: ProcessMatrixRows; readonly label: string },
) {
  return (
    <div className={matrixScroller(true)} data-matrix-scroll="" onScroll={markScrolled}>
      {props.rows === "processes" ? <ProcessRows {...props} /> : <SystemRows {...props} />}
    </div>
  );
}

/** What a process's heading says beside its name: „6 Schritte · 3 Systeme“. */
function processTotal(t: Translate, row: ProcessSystemRow): string {
  return t("explore.processMatrix.rowTotal", {
    steps: t("explore.processes.steps", { count: row.steps }),
    systems: t("explore.processMatrix.systems", { count: row.cells.length }),
  });
}

/** What a system's heading says beside its name: „in 3 Prozessen“, „· lokal“. */
function systemTotal(t: Translate, model: CompanyModel, system: LandscapeKey, total: number) {
  const local = model.elements[system]?.provenance.local === true;
  return [
    t("explore.processMatrix.columnTotal", { count: total }),
    ...(local ? [t("explore.processMatrix.local")] : []),
  ].join(" · ");
}

/** A heading's hover text: the name, the id in Expert mode, what it says beside the name. */
function headingTitle(name: string, id: string | undefined, about: string): string {
  return [name, id, about].filter((part) => part !== undefined).join(" · ");
}

/**
 * The design's orientation: a row per process, grouped by its department, a column per system
 * (its total on hover and for screen readers), then „ohne IT“. A row heading is the process's
 * name and, in Expert mode, its id; its totals are on hover and for screen readers.
 */
function ProcessRows(props: TableProps & { readonly label: string }) {
  const { matrix, model, currentRef, technical, t } = props;
  const totals = processSystemTotals(matrix);
  const withoutIt = matrix.rows.some((row) => row.withoutSystem.length > 0);
  const columns = matrix.systems.length + (withoutIt ? 1 : 0);
  // Consecutive rows of one department form a group under its label.
  const groups: { department: OrgKey; rows: ProcessSystemRow[] }[] = [];
  for (const row of matrix.rows) {
    const last = groups.at(-1);
    if (last?.department === row.department) last.rows.push(row);
    else groups.push({ department: row.department, rows: [row] });
  }
  const corner = t("explore.processMatrix.column.process");
  const sizes = useMatrixColumns({
    first: firstColumnNeed(corner, [
      ...matrix.rows.map((row) => ({
        name: nameOf(model, row.process),
        ...(technical ? { id: dslPath(row.process) } : {}),
      })),
      ...groups.map((group) => ({ name: nameOf(model, group.department) })),
    ]),
    columns: [
      ...matrix.systems.map((system) => headingNeed([nameOf(model, system)])),
      ...(withoutIt ? [headingNeed([t("explore.processMatrix.column.withoutIt")])] : []),
    ],
  });
  return (
    <table ref={sizes.ref} aria-label={props.label} className={MATRIX_TABLE} style={sizes.style}>
      <MatrixColumns sizes={sizes} />
      <thead className={MATRIX_THEAD}>
        <tr className="text-text-muted">
          <th scope="col" className={MATRIX_CORNER}>
            {corner}
          </th>
          {matrix.systems.map((system) => {
            const total = systemTotal(t, model, system, totals[system] ?? 0);
            return (
              <th
                key={system}
                scope="col"
                data-system={system}
                title={headingTitle(
                  nameOf(model, system),
                  technical ? dslPath(system) : undefined,
                  total,
                )}
                className={MATRIX_HEAD_COLUMN}
              >
                <HeadLabel>
                  <SystemName model={model} system={system} currentRef={currentRef} words />
                  <span className="sr-only"> · {total}</span>
                </HeadLabel>
              </th>
            );
          })}
          {withoutIt && (
            <th
              scope="col"
              data-system={NO_SYSTEM}
              title={t("explore.processMatrix.column.withoutIt")}
              className={MATRIX_HEAD_COLUMN}
            >
              <HeadLabel className="font-semibold text-text">
                <HeadingWords text={t("explore.processMatrix.column.withoutIt")} />
              </HeadLabel>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {groups.map((group) => (
          <Fragment key={group.department}>
            <tr data-department={group.department}>
              <th
                scope="rowgroup"
                colSpan={columns + 1}
                className="border-border border-b bg-surface-subtle px-2 py-1.5 text-left"
              >
                <span className={cn(STICKY_FIRST, "inline-block bg-transparent")}>
                  <Label>{nameOf(model, group.department)}</Label>
                </span>
              </th>
            </tr>
            {group.rows.map((row) => {
              const total = processTotal(t, row);
              return (
                <tr key={row.process} data-row={row.process} className="bg-surface">
                  <th
                    scope="row"
                    title={headingTitle(
                      nameOf(model, row.process),
                      technical ? dslPath(row.process) : undefined,
                      total,
                    )}
                    className={cn(MATRIX_ROW_HEAD, "border-border border-b")}
                  >
                    <ProcessName {...props} row={row} />
                    {technical && <TechnicalId id={dslPath(row.process)} />}
                    <span className="sr-only"> · {total}</span>
                  </th>
                  {matrix.systems.map((system) => (
                    <td
                      key={system}
                      data-system={system}
                      className={cn(MATRIX_CELL, "border-border border-b")}
                    >
                      <StepsCell {...props} row={row} system={system} />
                    </td>
                  ))}
                  {withoutIt && (
                    <td
                      data-system={NO_SYSTEM}
                      className={cn(MATRIX_CELL, "border-border border-b")}
                    >
                      <StepsCell {...props} row={row} system={NO_SYSTEM} />
                    </td>
                  )}
                </tr>
              );
            })}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Swapped: a row per system (its name and, in Expert mode, its id; its total and the local
 * marker on hover and for screen readers), then „ohne IT“; a column per process, its department
 * and totals on hover and for screen readers.
 */
function SystemRows(props: TableProps & { readonly label: string }) {
  const { matrix, model, currentRef, technical, t } = props;
  const totals = processSystemTotals(matrix);
  const withoutIt = matrix.rows.some((row) => row.withoutSystem.length > 0);
  const systems: readonly JourneySystem[] = withoutIt
    ? [...matrix.systems, NO_SYSTEM]
    : matrix.systems;
  const corner = t("explore.processMatrix.column.system");
  const sizes = useMatrixColumns({
    first: firstColumnNeed(
      corner,
      systems.map((system) =>
        system === NO_SYSTEM
          ? { name: t("explore.processMatrix.column.withoutIt") }
          : { name: nameOf(model, system), ...(technical ? { id: dslPath(system) } : {}) },
      ),
    ),
    columns: matrix.rows.map((row) => headingNeed([nameOf(model, row.process)])),
  });
  return (
    <table ref={sizes.ref} aria-label={props.label} className={MATRIX_TABLE} style={sizes.style}>
      <MatrixColumns sizes={sizes} />
      <thead className={MATRIX_THEAD}>
        <tr className="text-text-muted">
          <th scope="col" className={MATRIX_CORNER}>
            {corner}
          </th>
          {matrix.rows.map((row) => {
            const about = [nameOf(model, row.department), processTotal(t, row)].join(" · ");
            return (
              <th
                key={row.process}
                scope="col"
                data-row={row.process}
                title={headingTitle(
                  nameOf(model, row.process),
                  technical ? dslPath(row.process) : undefined,
                  about,
                )}
                className={cn(MATRIX_HEAD_COLUMN, "font-normal")}
              >
                <HeadLabel>
                  <ProcessName {...props} row={row} words />
                  <span className="sr-only"> · {about}</span>
                </HeadLabel>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {systems.map((system, index) => {
          const line = index > 0 && "border-border border-t";
          const total =
            system === NO_SYSTEM ? undefined : systemTotal(t, model, system, totals[system] ?? 0);
          return (
            <tr key={system} data-system={system} className="bg-surface">
              <th
                scope="row"
                title={
                  total === undefined
                    ? undefined
                    : headingTitle(
                        nameOf(model, system),
                        technical ? dslPath(system) : undefined,
                        total,
                      )
                }
                className={cn(MATRIX_ROW_HEAD, line)}
              >
                {system === NO_SYSTEM ? (
                  <span className="font-semibold text-text">
                    {t("explore.processMatrix.column.withoutIt")}
                  </span>
                ) : (
                  <>
                    <SystemName model={model} system={system} currentRef={currentRef} />
                    {technical && <TechnicalId id={dslPath(system)} />}
                    <span className="sr-only"> · {total}</span>
                  </>
                )}
              </th>
              {matrix.rows.map((row) => (
                <td key={row.process} data-row={row.process} className={cn(MATRIX_CELL, line)}>
                  <StepsCell {...props} row={row} system={system} />
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** A name as text, or in a column's heading as its words (`HeadingWords`). */
function nameText(name: string, words: boolean | undefined): ReactNode {
  return words === true ? <HeadingWords text={name} /> : name;
}

/** A system's name: its element page, plain text for a key the model lacks. */
function SystemName(props: {
  readonly model: CompanyModel;
  readonly system: LandscapeKey;
  readonly currentRef: string;
  readonly words?: boolean;
}) {
  const name = nameText(nameOf(props.model, props.system), props.words);
  if (props.model.elements[props.system] === undefined) {
    return <span className="font-semibold text-text">{name}</span>;
  }
  return (
    <Link
      to="/r/$ref/e/$key"
      params={{ ref: props.currentRef, key: props.system }}
      className="font-semibold text-text no-underline hover:underline"
    >
      {name}
    </Link>
  );
}

/** A process's name: its journey. */
function ProcessName(
  props: TableProps & { readonly row: ProcessSystemRow; readonly words?: boolean },
) {
  return (
    <Link
      to="/r/$ref/process/$id"
      params={{ ref: props.currentRef, id: dslPath(props.row.process) }}
      className="font-semibold text-text no-underline hover:underline"
    >
      {nameText(nameOf(props.model, props.row.process), props.words)}
    </Link>
  );
}

/**
 * The steps of one process on one system (or without one): their number, a link to the journey
 * with those steps marked; it names them and the modules that roll up.
 */
function StepsCell(
  props: TableProps & { readonly row: ProcessSystemRow; readonly system: JourneySystem },
) {
  const { row, model, currentRef, system, t } = props;
  const process = nameOf(model, row.process);
  const journey = (look: keyof typeof COUNT_LOOK, count: number, label: string) => (
    <Link
      to="/r/$ref/process/$id"
      params={{ ref: currentRef, id: dslPath(row.process) }}
      search={{ system }}
      className={cn(COUNT_CHIP, COUNT_LOOK[look], "no-underline hover:underline")}
      title={label}
      aria-label={label}
    >
      {count}
    </Link>
  );
  if (system === NO_SYSTEM) {
    if (row.withoutSystem.length === 0) return null;
    return journey(
      "neutral",
      row.withoutSystem.length,
      t("explore.processMatrix.withoutItCell", { process, count: row.withoutSystem.length }),
    );
  }
  const cell = row.cells.find((candidate) => candidate.system === system);
  if (cell === undefined) return null;
  const text = t("explore.processMatrix.cell", {
    process,
    system: nameOf(model, system),
    count: cell.steps.length,
  });
  const label =
    cell.parts.length === 0
      ? text
      : t("explore.processMatrix.cellParts", {
          cell: text,
          parts: cell.parts.map((part) => nameOf(model, part)).join(", "),
        });
  return journey("tint", cell.steps.length, label);
}
