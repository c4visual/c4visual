/**
 * What the three matrices share (the Datenhoheitsmatrix, the
 * Busmatrix and „Prozesse × Systeme“): which list goes down (`useMatrixRows`: the longer list by
 * default, the user's choice once made), the switch „Zeilen: … | …“ beside the matrix's filter
 * (`RowsSwitch`, not on the Busmatrix) and the columns that share the table's width
 * (`useMatrixColumns`, `MatrixColumns`: each at least as wide as its heading needs,
 * `matrix-headings.ts`, the first column as wide as its names need) with horizontal headings of
 * at most two lines that break only between words (`HeadLabel`, `HeadingWords`), whose
 * full text stays in the DOM and in the cell's `title`. Before a table scrolls sideways its
 * padding, its first column and its headings' two-line fit give up room (`planMatrixColumns`).
 */
import { monoWidth, textWidth } from "@c4visual/views";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { type CSSProperties, Fragment, type ReactNode, useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { ANONYMOUS_USER } from "../../preferences/audience";
import { loadMatrixRows, type MatrixId, saveMatrixRows } from "../../preferences/matrix-rows";
import { Segmented } from "../views/ui/panel";
import {
  type ColumnNeed,
  HEAD_PADDING,
  headingWords,
  type MatrixColumnNeeds,
  type MatrixShrink,
  planMatrixColumns,
} from "./matrix-headings";

/**
 * The list that goes down by default: the longer one, the first (`axes[0]`, the matrix's former
 * rows) when both are as long.
 */
export function longerListDown<A extends string>(
  axes: readonly [A, A],
  lengths: readonly [number, number],
): A {
  return lengths[1] > lengths[0] ? axes[1] : axes[0];
}

/** The current user's id for a per-user preference: the visitor and no session as `anonymous`. */
export function usePreferenceUser(): string {
  const session = useSession();
  return session.data === undefined || session.data.visitor === true
    ? ANONYMOUS_USER
    : session.data.user.id;
}

/**
 * Which of `axes` goes down in `matrix`: the current user's choice (this page's, else the one
 * stored in this browser), else `fallback` (`longerListDown`). The setter stores the choice.
 */
export function useMatrixRows<A extends string>(
  matrix: MatrixId,
  axes: readonly [A, A],
  fallback: A,
): readonly [A, (axis: A) => void] {
  const userId = usePreferenceUser();
  const [chosen, setChosen] = useState<Readonly<Record<string, A>>>({});
  const rows = chosen[userId] ?? loadMatrixRows(matrix, userId, axes) ?? fallback;
  const choose = useCallback(
    (axis: A) => {
      saveMatrixRows(matrix, userId, axis);
      setChosen((current) => ({ ...current, [userId]: axis }));
    },
    [matrix, userId],
  );
  return [rows, choose];
}

/** „Zeilen: Daten | Systeme“: the switch beside the matrix's filter that swaps its axes. */
export function RowsSwitch<A extends string>(props: {
  readonly options: readonly { readonly value: A; readonly label: string }[];
  readonly value: A;
  readonly onChange: (axis: A) => void;
}) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center gap-2" data-rows-switch="">
      <span aria-hidden="true" className="text-[13px] text-text-3">
        {t("views.matrix.rows.lead")}
      </span>
      <Segmented
        label={t("views.matrix.rows.label")}
        options={props.options}
        value={props.value}
        onChange={props.onChange}
      />
    </span>
  );
}

/** The first column's bounds: its names on one line where they fit, wrapped beyond the most. */
const FIRST_COLUMN_MIN = 160;
const FIRST_COLUMN_MAX = 320;
/** A row heading's padding (`px-2`, as a column heading's). */
const FIRST_COLUMN_PADDING = HEAD_PADDING;

/** A row heading's text for `firstColumnWidth`: its name and, in Expert mode, its id. */
export interface RowHeadingText {
  readonly name: string;
  readonly id?: string;
  /** Room beside the name: a chevron, an indent, a finding chip. */
  readonly extra?: number;
}

/**
 * The first column's width: as wide as its widest name (13px, semibold) or id (12px, mono) and
 * the corner's label need, between 160 and 320px; a longer name wraps.
 */
export function firstColumnWidth(corner: string, rows: readonly RowHeadingText[]): number {
  const widest = Math.max(
    textWidth(corner, 13, "regular"),
    ...rows.map((row) =>
      Math.max(
        textWidth(row.name, 13, "semibold") + (row.extra ?? 0),
        row.id === undefined ? 0 : monoWidth(row.id, 12),
      ),
    ),
  );
  return Math.min(
    FIRST_COLUMN_MAX,
    Math.max(FIRST_COLUMN_MIN, Math.ceil(widest) + FIRST_COLUMN_PADDING),
  );
}

/**
 * What the first column's text needs: `wide` its width as `firstColumnWidth` gives it,
 * without the padding; `narrow` its longest name (with what stands beside it) or the corner's
 * label on one line, the ids left to truncate (`TechnicalId`, the full id on hover).
 */
export function firstColumnNeed(corner: string, rows: readonly RowHeadingText[]): ColumnNeed {
  const wide = firstColumnWidth(corner, rows) - FIRST_COLUMN_PADDING;
  const names = Math.max(
    textWidth(corner, 13, "regular"),
    ...rows.map((row) => textWidth(row.name, 13, "semibold") + (row.extra ?? 0)),
  );
  return { wide, narrow: Math.min(wide, Math.ceil(names)) };
}

/** A table's columns as `useMatrixColumns` sizes them. */
export interface MatrixColumnSizes {
  /** The table's ref: its scroller's room is read on mount and on resize. */
  readonly ref: (table: HTMLTableElement | null) => void;
  /**
   * The table's style: as wide as the columns' minimums when they are wider than the room, and
   * the heading cells' padding (`--c4v-matrix-pad`, a side's; `MATRIX_PAD_X`).
   */
  readonly style: CSSProperties;
  readonly first: number;
  readonly text?: number;
  /** The shared columns' widths in px. */
  readonly widths: readonly number[];
  /** How far the columns shrank to fit (`planMatrixColumns`), on the `colgroup` as `data-shrink`. */
  readonly shrink: MatrixShrink;
}

/**
 * The horizontal padding of a matrix's heading cells (column and row headings, the corner): the
 * table's `--c4v-matrix-pad` (`useMatrixColumns`), `px-2` while there is room.
 */
export const MATRIX_PAD_X = "px-[var(--c4v-matrix-pad,8px)]";

/**
 * The table's columns (`table-fixed`, filling the width) for their `needs` in the scroller's room
 * (`planMatrixColumns`): the first column, a text column after it (the
 * Datenhoheitsmatrix's „gepflegt von“), the others at least as wide as their headings need
 * and as equal as these allow; before the table scrolls sideways the padding, the first
 * column and the two-line fit shrink, in that order. The room is the scroller's content width,
 * read when the table mounts and whenever the scroller resizes (the window, the menu folding),
 * never per render; unknown (as in jsdom) the columns take their widest minimums.
 */
export function useMatrixColumns(needs: MatrixColumnNeeds): MatrixColumnSizes {
  const [room, setRoom] = useState(0);
  const observer = useRef<ResizeObserver | undefined>(undefined);
  const ref = useCallback((table: HTMLTableElement | null) => {
    observer.current?.disconnect();
    observer.current = undefined;
    const scroller = table?.parentElement;
    if (scroller === null || scroller === undefined) return;
    const measure = () => {
      const style = getComputedStyle(scroller);
      const padding =
        (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
      setRoom(Math.max(0, Math.floor(scroller.clientWidth - padding)));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver(measure);
    observer.current.observe(scroller);
  }, []);
  const plan = planMatrixColumns(room, needs);
  return {
    ref,
    style: {
      minWidth: plan.minimum,
      ["--c4v-matrix-pad" as string]: `${plan.padding / 2}px`,
    } as CSSProperties,
    first: plan.first,
    ...(plan.text === undefined ? {} : { text: plan.text }),
    widths: plan.widths,
    shrink: plan.shrink,
  };
}

/** The `colgroup` of a table sized by `useMatrixColumns`. */
export function MatrixColumns(props: { readonly sizes: MatrixColumnSizes }) {
  const { sizes } = props;
  return (
    <colgroup data-shrink={sizes.shrink}>
      <col style={{ width: sizes.first }} data-first-column="" />
      {sizes.text !== undefined && <col style={{ width: sizes.text }} data-text-column="" />}
      {sizes.widths.map((width, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the columns are positions, nothing else
        <col key={index} style={{ width }} />
      ))}
    </colgroup>
  );
}

/**
 * A column's heading: horizontal, centred, at most two lines. Lines break only between its words
 * (`HeadingWords`), never with an automatic hyphen (`hyphens-manual`), and a name that needs a
 * third line ends in „…“ after its last whole word; the full text stays in the DOM, for screen
 * readers, and in its cell's `title`. A chevron (`FoldButton` with `inline`) stands before the
 * name on its first line.
 */
export function HeadLabel(props: { readonly children: ReactNode; readonly className?: string }) {
  return (
    <span className={cn("line-clamp-2 hyphens-manual", props.className)} data-head-label="">
      {props.children}
    </span>
  );
}

/**
 * A heading's text as its words (`headingWords`), each an inline block: a line breaks only
 * between them, and the ellipsis of a line clamp hides whole words. A word takes its link's
 * underline (a text decoration skips inline blocks).
 */
export function HeadingWords(props: { readonly text: string }) {
  return (
    <>
      {headingWords(props.text).map((word, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the words are positions in one text
        <Fragment key={index}>
          <span className="inline-block [text-decoration:inherit]" data-heading-word="">
            {word.text}
          </span>
          {word.space ? " " : ""}
        </Fragment>
      ))}
    </>
  );
}

/**
 * The chevron of a foldable object (the landscape's collapse pattern): `aria-expanded` says
 * the state, the name what a press does. `inline`: in a column's heading, before the name on its
 * first line and centred on it (`CHEVRON_ROOM`: its 16px and the gap).
 */
export function FoldButton(props: {
  readonly name: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly inline?: boolean;
}) {
  const { t } = useTranslation();
  const label = t(props.expanded ? "views.matrix.fold.collapse" : "views.matrix.fold.expand", {
    name: props.name,
  });
  const Icon = props.expanded ? ChevronDownIcon : ChevronRightIcon;
  return (
    <button
      type="button"
      className={cn(
        "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 align-[-3px] text-text-muted hover:text-text",
        props.inline === true && "mr-1.5",
      )}
      data-inline={props.inline === true ? "" : undefined}
      aria-expanded={props.expanded}
      aria-label={label}
      title={label}
      data-fold=""
      onClick={props.onToggle}
    >
      <Icon className="size-4" aria-hidden="true" />
    </button>
  );
}

/** A body cell of a matrix column: its symbol, count or roles centred. */
export const MATRIX_CELL = "px-1 py-2 text-center align-middle";

/** A count in a cell: the Datenhoheitsmatrix's cell shape („Prozesse × Systeme“). */
export const COUNT_CHIP =
  "inline-flex h-6 min-w-7 items-center justify-center rounded px-1.5 font-bold text-xs";

/** Its looks: tinted (a system), neutral („ohne IT“). */
export const COUNT_LOOK = {
  tint: "bg-accent-tint text-accent",
  neutral: "bg-track text-text-2",
} as const;
