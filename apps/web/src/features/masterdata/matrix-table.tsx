/**
 * The Datenhoheitsmatrix (docs/product/views.md §3; Stammdaten design): master-data objects and
 * their groups × systems, cells L / C / C~ / C! (German F / K / K~ / K!) with a legend, the
 * maintaining departments (M) in their own column. Rows (or columns) of the focused object are
 * highlighted.
 *
 * One entry per object, its groups folded into the strongest marker per system
 * (`foldMasterDataMatrix` in `packages/views`, never recomputed here); a chevron in the object's
 * heading expands it into its groups (a second heading line when the objects are the columns),
 * „Alle aufklappen / Alle zuklappen“ beside the filter, a search that matches a group expands its
 * object, and the expanded set is a per-user preference (`useMatrixFold`). The table fills the
 * width, its columns share it (each at least as wide as its heading needs), the headings
 * are horizontal and wrap to two lines between words, an object's chevron before its name on the
 * first line; header row and first column stay fixed while the one scroll area scrolls.
 * Before it scrolls sideways, the padding, the first column and the two-line fit shrink.
 */
import { SEVERITY_CHIP } from "@c4visual/diagram-ui";
import type { DataKey, MatrixCellKind } from "@c4visual/model";
import { MATRIX_CELL_KINDS, type ViewMatrix, type ViewMatrixRow } from "@c4visual/views";
import { Link } from "@tanstack/react-router";
import { type UIEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { loadExpandedObjects, saveExpandedObjects } from "../../preferences/matrix-expanded";
import { dslPath, type Translate, usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";
import {
  FoldButton,
  firstColumnNeed,
  HeadingWords,
  HeadLabel,
  longerListDown,
  MATRIX_CELL,
  MATRIX_PAD_X,
  MatrixColumns,
  type RowHeadingText,
  RowsSwitch,
  useMatrixColumns,
  usePreferenceUser,
} from "./matrix-axes";
import {
  CHEVRON_ROOM,
  type ColumnNeed,
  type ColumnSpanNeed,
  headingNeed,
  type MatrixColumnNeeds,
} from "./matrix-headings";
import type { MasterDataMatrixSearch } from "./matrix-search";

/**
 * Cell looks of the Stammdaten design: filled, tinted, dashed (manual), warning (missing). The
 * missing cell (K!) is a warning finding: it takes the shared warning chip colours
 * (`SEVERITY_CHIP`) with the design's stronger 1.5px orange line, which wins in `cn`.
 */
const CELL_LOOK: Readonly<Record<MatrixCellKind, string>> = {
  leading: "bg-accent-fill text-on-accent",
  consumer: "bg-accent-tint text-accent",
  consumerManual: "border border-accent border-dashed bg-surface text-accent",
  consumerMissing: `${SEVERITY_CHIP.warning} border-[1.5px] border-warning-line`,
};

function CellSymbol({
  kind,
  t,
  size,
}: {
  readonly kind: MatrixCellKind;
  readonly t: Translate;
  readonly size: "cell" | "legend";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center rounded font-bold text-xs",
        size === "cell" ? "h-6 w-7" : "h-[22px] w-6",
        CELL_LOOK[kind],
      )}
      aria-hidden="true"
    >
      {t(`views.matrix.cell.${kind}.symbol`)}
    </span>
  );
}

/**
 * The height bound of a matrix that scrolls inside its panel with frozen panes on a page that
 * scrolls (the Stammdaten object view, where the matrix stands under the map): at most as high
 * as the window leaves it (the canvas's rule, `canvasHeight`: the window minus its margin, here
 * also minus the panel's header row; never below 420px), so the frozen header has an edge to
 * stick to. The matrix pages themselves fill the window instead (`MATRIX_FILL_PANEL`).
 */
export const MATRIX_MAX_HEIGHT = "max-h-[max(420px,calc(100dvh_-_7rem))]";

/**
 * The scroller: the panel's body. `relative`: the cells' `sr-only` texts are absolutely placed,
 * and without a positioned scroller they widened the page. `overscroll-contain`: at its end the
 * wheel stops there and never hands over to the page. While it is scrolled sideways
 * it carries `data-scrolled` (`markScrolled`), which the frozen column reads. On a page that
 * fills the window (`fill`) it takes the room its panel leaves (`min-h-0`); elsewhere it is
 * bounded by `MATRIX_MAX_HEIGHT`.
 */
export function matrixScroller(fill: boolean): string {
  return cn(
    "group/matrix relative overflow-auto overscroll-contain px-[18px] pb-[18px]",
    fill ? "min-h-0" : MATRIX_MAX_HEIGHT,
  );
}

/**
 * The panel of a matrix on a page that fills the window (the shell's
 * `FILL_WINDOW_SECTIONS`): a column that shrinks to the room under the page header and the tabs,
 * with its header row (and a footnote) kept and the body (`MATRIX_FILL_BODY`) scrolling; a small
 * matrix keeps its own height.
 */
export const MATRIX_FILL_PANEL = "flex min-h-0 flex-col";
export const MATRIX_FILL_BODY = "flex min-h-0 flex-col";

/** Marks the scroller while it is scrolled sideways; on the element itself, so nothing renders. */
export function markScrolled(event: UIEvent<HTMLDivElement>): void {
  const scroller = event.currentTarget;
  scroller.toggleAttribute("data-scrolled", scroller.scrollLeft > 0);
}

/**
 * The table's borders are the cells' (`border-separate`): a frozen cell takes its line along,
 * which a collapsed row border does not. The header carries the line under it, every row but the
 * first the line above it: the same lines as the design's. It fills the width (`w-full`), its
 * columns share it (`table-fixed`, `useMatrixColumns`), each at least as wide as its heading needs
 * (`headingNeed`, at least 96px): only when they do not fit, after the padding, the first
 * column and the two-line fit shrank, does it scroll sideways.
 */
export const MATRIX_TABLE = "w-full table-fixed border-separate border-spacing-0 text-[13px]";

/**
 * The header, frozen at the top as a whole (one or two heading lines), above the body's frozen
 * first column (`z-[1]`).
 */
export const MATRIX_THEAD = "sticky top-0 z-[2]";

/**
 * A header cell: the text at the foot of the header row; the scroller's room above is its own.
 * Its horizontal padding shrinks before the table scrolls sideways (`MATRIX_PAD_X`).
 */
export const MATRIX_HEAD = `border-border border-b bg-surface ${MATRIX_PAD_X} pt-[18px] pb-2.5 align-bottom font-medium`;

/** A column's heading: horizontal and centred (`HeadLabel` wraps it to two lines). */
export const MATRIX_HEAD_COLUMN = `${MATRIX_HEAD} text-center`;

/** A heading of the second line (an expanded object's groups): no room above it. */
export const MATRIX_HEAD_SECOND = `border-border border-b bg-surface ${MATRIX_PAD_X} pt-1.5 pb-2.5 align-bottom text-center font-normal`;

/**
 * The first column, frozen where it stands at rest: at the scroller's content edge, 18px from the
 * panel's (a sticky offset counts from the content box). Its `::before` covers those 18px with
 * the surface, a pixel into the cell, so that scrolled cells do not show through beside it. While
 * cells are scrolled under it, it draws the table's line at its right edge.
 */
export const MATRIX_FROZEN =
  "sticky left-0 before:absolute before:-inset-y-px before:-left-[18px] before:w-[19px] before:bg-surface before:content-[''] group-data-[scrolled]/matrix:shadow-[inset_-1px_0_0_var(--c4v-border)]";

/** The frozen corner: above the header's other cells, which scroll under it. */
export const MATRIX_CORNER = cn(MATRIX_HEAD, MATRIX_FROZEN, "z-[1] text-left");

/** A row's heading in the frozen first column; its fill is the row's (`bg-inherit`). */
export const MATRIX_ROW_HEAD = cn(
  MATRIX_PAD_X,
  "py-2 text-left align-middle font-normal",
  MATRIX_FROZEN,
  "z-[1] bg-inherit",
);

/**
 * The small grey id of a row heading, in Expert mode only: on one line, cut with „…“ when
 * the first column is narrower, the full id on hover.
 */
export function TechnicalId(props: { readonly id: string }) {
  return (
    <span className="block truncate font-mono text-text-muted text-xs" title={props.id}>
      {props.id}
    </span>
  );
}

/** The cell kinds with their symbol and meaning, for the panel header. */
export function MatrixLegend() {
  const t = usePlainT();
  return (
    <>
      {MATRIX_CELL_KINDS.map((kind) => (
        <span key={kind} className="inline-flex items-center gap-1.5" data-legend={kind}>
          <CellSymbol kind={kind} t={t} size="legend" />
          {t(`views.matrix.cell.${kind}.label`)}
        </span>
      ))}
    </>
  );
}

/** The lists of the Datenhoheitsmatrix that can go down: its data, or the systems. */
export const DATA_OWNERSHIP_ROWS = ["data", "systems"] as const;
export type DataOwnershipRows = (typeof DATA_OWNERSHIP_ROWS)[number];

/**
 * The longer list goes down: the objects (as they show at rest, collapsed), or the systems
 * when there are more of them. Expanding an object never turns the matrix.
 */
export function dataOwnershipDefaultRows(matrix: ViewMatrix): DataOwnershipRows {
  const objects = new Set(matrix.rows.map((row) => row.object)).size;
  return longerListDown(DATA_OWNERSHIP_ROWS, [objects, matrix.systems.length]);
}

/** „Zeilen: Daten | Systeme“, beside the matrix's Filter button. */
export function DataOwnershipRowsSwitch(props: {
  readonly value: DataOwnershipRows;
  readonly onChange: (rows: DataOwnershipRows) => void;
}) {
  const { t } = useTranslation();
  return (
    <RowsSwitch
      options={DATA_OWNERSHIP_ROWS.map((value) => ({
        value,
        label: t(`views.matrix.rows.${value}`),
      }))}
      value={props.value}
      onChange={props.onChange}
    />
  );
}

/** The objects expanded in the Datenhoheitsmatrix and what changes them. */
export interface MatrixFold {
  readonly expanded: ReadonlySet<DataKey>;
  readonly toggle: (object: DataKey) => void;
  readonly expandAll: () => void;
  readonly collapseAll: () => void;
}

/**
 * The expanded objects: the user's choice (this page's, else the one stored in this
 * browser, `preferences/matrix-expanded.ts`) and the objects the search `text` expands
 * (`searchExpanded`: a group matches, its object not). Collapsing an object the search expands
 * holds until the text changes. `foldable`: the objects with groups („Alle aufklappen“).
 */
export function useMatrixFold(
  foldable: readonly DataKey[],
  searchExpanded: readonly DataKey[],
  text: string,
): MatrixFold {
  const userId = usePreferenceUser();
  const [chosen, setChosen] = useState<Readonly<Record<string, readonly DataKey[]>>>({});
  const [collapsedHere, setCollapsedHere] = useState<{
    readonly text: string;
    readonly objects: readonly DataKey[];
  }>({ text, objects: [] });
  const preferred = chosen[userId] ?? loadExpandedObjects(userId);
  const here = collapsedHere.text === text ? collapsedHere.objects : [];
  const expanded = new Set(
    [...preferred, ...searchExpanded].filter((object) => !here.includes(object)),
  );
  const store = (objects: readonly DataKey[]) => {
    saveExpandedObjects(userId, objects);
    setChosen((current) => ({ ...current, [userId]: objects }));
  };
  return {
    expanded,
    toggle: (object) => {
      if (expanded.has(object)) {
        store(preferred.filter((key) => key !== object));
        setCollapsedHere({ text, objects: [...here, object] });
      } else {
        store([...preferred.filter((key) => key !== object), object]);
        setCollapsedHere({ text, objects: here.filter((key) => key !== object) });
      }
    },
    expandAll: () => {
      store(foldable);
      setCollapsedHere({ text, objects: [] });
    },
    collapseAll: () => {
      store([]);
      setCollapsedHere({ text, objects: searchExpanded });
    },
  };
}

const TEXT_BUTTON =
  "cursor-pointer whitespace-nowrap border-0 bg-transparent p-0 text-[13px] text-accent underline hover:text-accent-hover disabled:cursor-default disabled:text-text-muted disabled:no-underline";

/**
 * „Alle aufklappen“ / „Alle zuklappen“ beside the matrix's Filter button (the landscape's text
 * buttons): shown while an object has groups; each is disabled when it would change nothing.
 */
export function FoldAllButtons(props: {
  readonly fold: MatrixFold;
  readonly foldable: readonly DataKey[];
}) {
  const { t } = useTranslation();
  if (props.foldable.length === 0) return null;
  const open = props.foldable.filter((object) => props.fold.expanded.has(object)).length;
  return (
    <span className="flex shrink-0 items-center gap-3" data-fold-all="">
      <button
        type="button"
        className={TEXT_BUTTON}
        disabled={open === props.foldable.length}
        onClick={props.fold.expandAll}
      >
        {t("views.matrix.fold.expandAll")}
      </button>
      <button
        type="button"
        className={TEXT_BUTTON}
        disabled={open === 0}
        onClick={props.fold.collapseAll}
      >
        {t("views.matrix.fold.collapseAll")}
      </button>
    </span>
  );
}

export function MatrixTable(props: {
  /** The folded matrix (`foldMasterDataMatrix`): one row per object unless it is expanded. */
  readonly matrix: ViewMatrix;
  readonly currentRef: string;
  /** Which list goes down: the data (the design's rows) or the systems. */
  readonly rows: DataOwnershipRows;
  /** On a page that fills the window, else bounded by `MATRIX_MAX_HEIGHT`. */
  readonly fill: boolean;
  /** Expert mode: a small grey id under each row's name. */
  readonly technical: boolean;
  readonly onToggle: (object: DataKey) => void;
  /** The object whose rows are highlighted (its object view). */
  readonly focus?: string;
  /** The matrix's filters, kept by a row's link to its object. */
  readonly linkSearch?: MasterDataMatrixSearch;
}) {
  const { matrix } = props;
  // Display names in every mode, as on the Stammdaten design (an Expert design).
  const name = (key: string) => matrix.refs[key]?.name ?? dslPath(key);
  return (
    <div className={matrixScroller(props.fill)} data-matrix-scroll="" onScroll={markScrolled}>
      {props.rows === "data" ? (
        <DataRowsTable {...props} name={name} />
      ) : (
        <SystemRowsTable {...props} name={name} />
      )}
    </div>
  );
}

interface TableProps {
  readonly matrix: ViewMatrix;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly onToggle: (object: DataKey) => void;
  readonly focus?: string;
  readonly linkSearch?: MasterDataMatrixSearch;
  readonly name: (key: string) => string;
}

/** The room of a finding chip beside a name („Warnung“), for the first column's width. */
const CHIP_ROOM = 72;
/** „gepflegt von“: room for two or three departments on a line, more wrap. */
const MAINTAINED_WIDTH = 220;
/** A group's indent under its object's name (`pl-4`). */
const GROUP_INDENT = 16;

/** The design's orientation: a row per object (its groups under it when expanded), a column per system. */
function DataRowsTable(props: TableProps) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { matrix, name } = props;
  const corner = t("views.matrix.column.data");
  const foldable = matrix.rows.some((row) => row.fold !== undefined);
  const sizes = useMatrixColumns({
    first: firstColumnNeed(
      corner,
      matrix.rows.map(
        (row): RowHeadingText => ({
          name: name(row.data),
          ...(props.technical ? { id: dslPath(row.data) } : {}),
          extra:
            (foldable ? CHEVRON_ROOM : 0) +
            (row.level === "group" ? GROUP_INDENT : 0) +
            (row.severity === undefined ? 0 : CHIP_ROOM),
        }),
      ),
    ),
    text: MAINTAINED_WIDTH,
    columns: matrix.systems.map((system) => headingNeed([name(system)])),
  });
  return (
    <table ref={sizes.ref} className={MATRIX_TABLE} style={sizes.style}>
      <MatrixColumns sizes={sizes} />
      <thead className={MATRIX_THEAD}>
        <tr className="text-text-muted">
          {/* The corner: frozen both ways, above the header row and the first column. */}
          <th scope="col" className={MATRIX_CORNER}>
            {corner}
          </th>
          <th
            scope="col"
            className={MATRIX_HEAD_COLUMN}
            title={t("views.matrix.column.maintainedBy")}
          >
            <HeadLabel>
              <HeadingWords text={t("views.matrix.column.maintainedBy")} />
            </HeadLabel>
          </th>
          {matrix.systems.map((system) => (
            <th
              key={system}
              scope="col"
              title={name(system)}
              data-column={system}
              className={MATRIX_HEAD_COLUMN}
            >
              <HeadLabel>
                <HeadingWords text={name(system)} />
              </HeadLabel>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {matrix.rows.map((row, index) => (
          <MatrixRow
            key={row.data}
            {...props}
            row={row}
            first={index === 0}
            indent={foldable}
            highlighted={row.object === props.focus}
            t={pt}
          />
        ))}
      </tbody>
    </table>
  );
}

/**
 * An object's or a group's name, a link to the object's page, with its finding chip: a row's
 * heading, or a column's when swapped (`words`: as `HeadingWords`). An object with groups has its
 * chevron before the name.
 */
function DataName(props: {
  readonly row: ViewMatrixRow;
  readonly currentRef: string;
  readonly name: (key: string) => string;
  readonly linkSearch: MasterDataMatrixSearch | undefined;
  readonly words?: boolean;
}) {
  const { row } = props;
  const text = props.name(row.data);
  return (
    <>
      {row.level === "group" && <span className="sr-only">{props.name(row.object)} · </span>}
      <Link
        to="/r/$ref/masterdata/$id"
        params={{ ref: props.currentRef, id: dslPath(row.object) }}
        search={props.linkSearch ?? {}}
        className="font-semibold text-text no-underline hover:underline"
      >
        {props.words === true ? <HeadingWords text={text} /> : text}
      </Link>
    </>
  );
}

/** The chip of a row's highest finding (its object's groups' too when collapsed). */
function FindingChip(props: { readonly row: ViewMatrixRow; readonly t: Translate }) {
  if (props.row.severity === undefined) return null;
  return (
    <Chip tone={props.row.severity} className="ml-2 py-0.5">
      {props.t(`diagnostics.severity.${props.row.severity}`)}
    </Chip>
  );
}

/** One system's role in one row: its symbol, the meaning on hover and for screen readers. */
function RoleCell(props: {
  readonly row: ViewMatrixRow;
  readonly system: string;
  readonly t: Translate;
}) {
  const { t } = props;
  const entry = props.row.cells.find((cell) => cell.system === props.system);
  if (entry === undefined) return null;
  return (
    <span title={t(`views.matrix.cell.${entry.kind}.label`)}>
      <CellSymbol kind={entry.kind} t={t} size="cell" />
      <span className="sr-only">{t(`views.matrix.cell.${entry.kind}.label`)}</span>
    </span>
  );
}

/** A column of the swapped table: an object or group, or an expanded object's own consumers. */
interface DataColumn {
  readonly row: ViewMatrixRow;
  /** An expanded object's column of its own (object-level) consumers: „ganzes Objekt“. */
  readonly whole: boolean;
}

/** A heading of the swapped table's first line: an object, over its groups when expanded. */
interface ObjectHeading {
  readonly row: ViewMatrixRow;
  /** The columns under it: 1, or an expanded object's groups (and its own column). */
  readonly span: number;
}

/**
 * What the swapped table's columns need: each its heading (an object's name after its
 * chevron, a group's name, „ganzes Objekt“); the columns under an expanded object's heading
 * together its name after its chevron (`spans`).
 */
function columnNeeds(
  columns: readonly DataColumn[],
  headings: readonly ObjectHeading[],
  name: (key: string) => string,
  wholeObject: string,
): Pick<MatrixColumnNeeds, "columns" | "spans"> {
  const needs = columns.map(
    ({ row, whole }): ColumnNeed =>
      whole
        ? headingNeed([wholeObject])
        : headingNeed(
            [name(row.data)],
            row.level === "object" && row.fold !== undefined ? CHEVRON_ROOM : 0,
          ),
  );
  const spans: ColumnSpanNeed[] = [];
  for (const { row, span } of headings) {
    if (row.fold !== "expanded" || span === 0) continue;
    const start = columns.findIndex((column) => column.row.object === row.object);
    spans.push({ ...headingNeed([name(row.object)], CHEVRON_ROOM), start, span });
  }
  return { columns: needs, spans };
}

/**
 * Swapped: a row per system, a column per object; an expanded object heads its groups on a
 * second heading line, with a column „ganzes Objekt“ first when consumers read the object
 * as a whole. A heading names the maintaining departments on hover and for screen readers (the
 * design's column „gepflegt von“ has no room here); the focused object's columns are highlighted.
 */
function SystemRowsTable(props: TableProps) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { matrix, name } = props;
  const columns: DataColumn[] = [];
  const headings: ObjectHeading[] = [];
  for (const row of matrix.rows) {
    if (row.level === "group") {
      columns.push({ row, whole: false });
      const heading = headings.at(-1);
      if (heading !== undefined)
        headings[headings.length - 1] = { ...heading, span: heading.span + 1 };
      continue;
    }
    const own = row.fold !== "expanded" || row.cells.length > 0;
    if (own) columns.push({ row, whole: row.fold === "expanded" });
    headings.push({ row, span: own ? 1 : 0 });
  }
  const twoLines = headings.some((heading) => heading.row.fold === "expanded");
  const maintained = (row: ViewMatrixRow) =>
    row.maintainedBy.length === 0
      ? undefined
      : pt("views.matrix.maintainedByLine", { names: row.maintainedBy.map(name).join(", ") });
  const title = (row: ViewMatrixRow) =>
    [
      row.level === "group" ? `${name(row.object)} · ${name(row.data)}` : name(row.object),
      maintained(row),
    ]
      .filter((part) => part !== undefined)
      .join(" · ");
  const highlight = (row: ViewMatrixRow) => (row.object === props.focus ? "bg-info-card" : "");
  const corner = t("views.matrix.column.system");
  const sizes = useMatrixColumns({
    first: firstColumnNeed(
      corner,
      matrix.systems.map(
        (system): RowHeadingText => ({
          name: name(system),
          ...(props.technical ? { id: dslPath(system) } : {}),
        }),
      ),
    ),
    ...columnNeeds(columns, headings, name, t("views.matrix.wholeObject")),
  });
  return (
    <table ref={sizes.ref} className={MATRIX_TABLE} style={sizes.style}>
      <MatrixColumns sizes={sizes} />
      <thead className={MATRIX_THEAD}>
        <tr className="text-text-muted">
          <th scope="col" rowSpan={twoLines ? 2 : undefined} className={MATRIX_CORNER}>
            {corner}
          </th>
          {headings.map(({ row, span }) => {
            const by = maintained(row);
            const expanded = row.fold === "expanded";
            const label = title(row);
            return (
              <th
                key={row.data}
                scope={expanded ? "colgroup" : "col"}
                colSpan={expanded ? span : undefined}
                rowSpan={twoLines && !expanded ? 2 : undefined}
                title={label}
                aria-label={row.fold === undefined ? undefined : label}
                data-column={expanded ? undefined : row.data}
                data-object={row.object}
                className={cn(MATRIX_HEAD_COLUMN, "font-normal", highlight(row))}
              >
                {/* The chevron before the name, on its first line. */}
                <HeadLabel>
                  {row.fold !== undefined && (
                    <FoldButton
                      name={name(row.object)}
                      expanded={expanded}
                      onToggle={() => props.onToggle(row.object)}
                      inline
                    />
                  )}
                  <DataName
                    row={row}
                    currentRef={props.currentRef}
                    name={name}
                    linkSearch={props.linkSearch}
                    words
                  />
                  {by !== undefined && <span className="sr-only"> · {by}</span>}
                </HeadLabel>
                {row.severity !== undefined && (
                  <span className="mt-1 block">
                    <FindingChip row={row} t={pt} />
                  </span>
                )}
              </th>
            );
          })}
        </tr>
        {twoLines && (
          <tr className="text-text-muted">
            {columns
              .filter((column) => column.whole || column.row.level === "group")
              .map(({ row, whole }) => {
                const label = whole ? t("views.matrix.wholeObject") : name(row.data);
                return (
                  <th
                    key={row.data}
                    scope="col"
                    title={whole ? `${name(row.object)} · ${label}` : title(row)}
                    data-column={row.data}
                    className={cn(MATRIX_HEAD_SECOND, highlight(row))}
                  >
                    <HeadLabel>
                      <span className="sr-only">{name(row.object)} · </span>
                      <HeadingWords text={label} />
                    </HeadLabel>
                    {!whole && row.severity !== undefined && (
                      <span className="mt-1 block">
                        <FindingChip row={row} t={pt} />
                      </span>
                    )}
                  </th>
                );
              })}
          </tr>
        )}
      </thead>
      <tbody>
        {matrix.systems.map((system, index) => {
          const line = index > 0 && "border-border border-t";
          return (
            <tr key={system} className="bg-surface" data-system={system}>
              <th scope="row" className={cn(MATRIX_ROW_HEAD, line)}>
                <span className="font-semibold text-text">{name(system)}</span>
                {props.technical && <TechnicalId id={dslPath(system)} />}
              </th>
              {columns.map(({ row }) => (
                <td
                  key={row.data}
                  className={cn(MATRIX_CELL, line, highlight(row))}
                  data-column={row.data}
                >
                  <RoleCell row={row} system={system} t={pt} />
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function MatrixRow(
  props: TableProps & {
    readonly row: ViewMatrixRow;
    /** The first row: the header's line is above it, so it draws none. */
    readonly first: boolean;
    /** Some object has a chevron: the names without one keep its room, groups stand under it. */
    readonly indent: boolean;
    readonly highlighted: boolean;
    readonly t: Translate;
  },
) {
  const { row, t, name } = props;
  const line = !props.first && "border-border border-t";
  return (
    // The row's fill is the frozen cell's too (`bg-inherit`), so a highlighted row stays whole.
    <tr className={props.highlighted ? "bg-info-card" : "bg-surface"} data-row={row.data}>
      <th scope="row" className={cn(MATRIX_ROW_HEAD, line)}>
        <span className="flex items-start gap-1.5">
          {row.fold !== undefined ? (
            <FoldButton
              name={name(row.object)}
              expanded={row.fold === "expanded"}
              onToggle={() => props.onToggle(row.object)}
            />
          ) : (
            props.indent && <span aria-hidden="true" className="w-4 shrink-0" />
          )}
          <span className={cn("min-w-0", row.level === "group" && "pl-4")}>
            <DataName
              row={row}
              currentRef={props.currentRef}
              name={name}
              linkSearch={props.linkSearch}
            />
            <FindingChip row={row} t={t} />
            {props.technical && <TechnicalId id={dslPath(row.data)} />}
          </span>
        </span>
      </th>
      <td className={cn("px-2 py-2 text-center align-middle text-text-3", line)}>
        {row.maintainedBy.map(name).join(", ")}
      </td>
      {props.matrix.systems.map((system) => (
        <td key={system} className={cn(MATRIX_CELL, line)} data-column={system}>
          <RoleCell row={row} system={system} t={t} />
        </td>
      ))}
    </tr>
  );
}
