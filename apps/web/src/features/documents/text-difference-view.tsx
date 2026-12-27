/**
 * Two versions of a text as one to read (#570): what is new is underlined on the accent's tint, what is gone is struck
 * through, and a picture that took another one's place stands beside it. For every audience, so without the diff editor.
 * `text-difference.ts` says what changed.
 */
import { createContext, Fragment, type ReactNode, useContext, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { Segmented } from "../views/ui/panel";
import { type Side, TextSides } from "./compare-dialog";
import {
  alignLook,
  BULLET_LOOK,
  CELL_LOOK,
  HEAD_CELL_LOOK,
  HEADING_LOOK,
  HEADING_SIZE,
  listSpace,
  ORDERED_LOOK,
  QUOTE_LOOK,
  TABLE_FRAME_LOOK,
  TABLE_LOOK,
  TASK_BOX_LOOK,
} from "./document-look";
import { Blocks, Inlines, TextFrame, useMarkdownTree } from "./document-markdown";
import type { Block, Inline } from "./markdown-tree";
import {
  type BlockDifference,
  type ItemDifference,
  type LineDifference,
  type PartState,
  type PicturePair,
  type RowDifference,
  saysSomethingElse,
  textDifference,
} from "./text-difference";

const ADDED = "bg-accent-tint underline decoration-accent decoration-1 underline-offset-4";
const REMOVED = "text-text-muted line-through [&_img]:opacity-50";
/** A whole part: a bar beside it, so that a long new paragraph is not underlined from end to end. */
const ADDED_PART = "rounded-r-md border-accent border-l-[3px] bg-accent-tint px-3 py-1";
const REMOVED_PART =
  "border-border-control border-l-[3px] px-3 py-1 text-text-muted line-through [&_img]:opacity-50";

/** What the parts of one difference share: the heading level, and whether unchanged parts are left out. */
const ShownContext = createContext({ heading: 3, short: true });

export function TextDifference(props: {
  readonly before: Side;
  readonly after: Side;
  /** The level of the texts' first-level headings. */
  readonly headingLevel?: number;
}) {
  const { t } = useTranslation();
  const [view, setView] = useState<"changes" | "whole">("changes");
  const { before, after, headingLevel = 3 } = props;
  const old = useMarkdownTree(before.text);
  const now = useMarkdownTree(after.text);
  const parts = useMemo(
    () => (old == null || now == null ? undefined : textDifference(old, now)),
    [old, now],
  );
  const pictures = useMemo(
    () => [...before.pictures, ...after.pictures],
    [before.pictures, after.pictures],
  );
  const shown = useMemo(
    () => ({ heading: headingLevel, short: view === "changes" }),
    [headingLevel, view],
  );
  if (old === undefined || now === undefined) {
    return (
      <p role="status" className="text-sm text-text-muted">
        {t("documents.text.loading")}
      </p>
    );
  }
  if (parts === undefined) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-text-muted">{t("documents.difference.sideBySide")}</p>
        <TextSides left={before} right={after} />
      </div>
    );
  }
  if (!saysSomethingElse(parts)) {
    return <p className="text-sm text-text-3">{t("documents.difference.same")}</p>;
  }
  return (
    <ShownContext value={shown}>
      <div className="space-y-4" data-text-difference="">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
          <Segmented
            label={t("documents.difference.view")}
            options={[
              { value: "changes", label: t("documents.difference.changes") },
              { value: "whole", label: t("documents.difference.whole") },
            ]}
            value={view}
            onChange={setView}
          />
          <span aria-hidden="true" className="flex gap-3">
            <span className={ADDED}>{t("documents.difference.legendAdded")}</span>
            <span className={REMOVED}>{t("documents.difference.legendRemoved")}</span>
          </span>
        </div>
        <TextFrame pictures={pictures}>
          <BlockDifferences parts={parts} keepHeadings />
        </TextFrame>
      </div>
    </ShownContext>
  );
}

const isChanged = ({ state }: { readonly state: string }) => state !== "same";

/** The places to show: all, or each change with its neighbours (and the heading it stands under). */
function placesToShow<T extends { readonly state: string }>(
  parts: readonly T[],
  short: boolean,
  isHeading: (part: T) => boolean = () => false,
): ReadonlySet<number> {
  const places = new Set<number>();
  for (const [index, part] of parts.entries()) {
    if (!short) places.add(index);
    else if (isChanged(part)) {
      for (const near of [index - 1, index, index + 1]) if (near < parts.length) places.add(near);
      const heading = parts.slice(0, index).findLastIndex(isHeading);
      if (heading !== -1) places.add(heading);
    }
  }
  return places;
}

/** The parts with a gap for each run that is left out. */
function withGaps<T>(
  parts: readonly T[],
  places: ReadonlySet<number>,
  part: (part: T, index: number) => ReactNode,
  gap: (count: number) => ReactNode,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  for (let index = 0; index < parts.length; index++) {
    if (places.has(index)) {
      nodes.push(<Fragment key={index}>{part(parts[index] as T, index)}</Fragment>);
      continue;
    }
    let end = index;
    while (end < parts.length && !places.has(end)) end++;
    nodes.push(<Fragment key={index}>{gap(end - index)}</Fragment>);
    index = end - 1;
  }
  return nodes;
}

/** The word for those who do not see the marks. */
function Spoken({ state }: { readonly state: PartState | "rewritten" }) {
  const { t } = useTranslation();
  if (state !== "added" && state !== "removed") return null;
  return <span className="sr-only">{t(`documents.difference.${state}`)} </span>;
}

function BlockDifferences(props: {
  readonly parts: readonly BlockDifference[];
  readonly keepHeadings?: boolean;
}) {
  const { t } = useTranslation();
  const { heading, short } = useContext(ShownContext);
  const { parts, keepHeadings = false } = props;
  const places = placesToShow(
    parts,
    short,
    (part) => keepHeadings && "block" in part && part.block.kind === "heading",
  );
  return withGaps(
    parts,
    places,
    (part) => <PartView part={part} heading={heading} />,
    (count) => (
      <p className="text-sm text-text-muted">{t("documents.difference.skipped", { count })}</p>
    ),
  );
}

function PartView({ part, heading }: { readonly part: BlockDifference; readonly heading: number }) {
  if (part.state !== "rewritten") {
    const blocks: readonly Block[] = [part.block];
    if (part.state === "same") return <Blocks blocks={blocks} heading={heading} />;
    const Mark = part.state === "added" ? "ins" : "del";
    return (
      <Mark
        className={cn("block no-underline", part.state === "added" ? ADDED_PART : REMOVED_PART)}
      >
        <Spoken state={part.state} />
        <Blocks blocks={blocks} heading={heading} />
      </Mark>
    );
  }
  switch (part.kind) {
    case "line": {
      const { block, line } = part;
      if (block.kind === "paragraph") return <LineView line={line} as="p" />;
      const level = Math.min(6, block.level + heading - 1);
      return (
        <LineView
          line={line}
          as={`h${level}` as "h2"}
          className={cn(HEADING_LOOK, HEADING_SIZE[block.level - 1])}
        />
      );
    }
    case "quote":
      return (
        <blockquote className={QUOTE_LOOK}>
          <BlockDifferences parts={part.blocks} />
        </blockquote>
      );
    case "list":
      return <ListView block={part.block} items={part.items} />;
    case "table":
      return <TableView part={part} />;
  }
}

function LineView(props: {
  readonly line: LineDifference;
  readonly as: "p" | "h2" | "span";
  readonly className?: string;
}) {
  const { line, as: Tag, className } = props;
  return (
    <>
      {line.pieces.length > 0 && (
        <Tag className={className}>
          {line.pieces.map((piece, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one difference never change their order
            <PieceView key={index} {...piece} />
          ))}
        </Tag>
      )}
      {line.pictures.map((pair, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <PictureChange key={index} pair={pair} />
      ))}
    </>
  );
}

function PieceView({
  state,
  nodes,
}: {
  readonly state: PartState;
  readonly nodes: readonly Inline[];
}) {
  const { t } = useTranslation();
  if (state === "same") return <Inlines nodes={nodes} />;
  const Mark = state === "added" ? "ins" : "del";
  return (
    // Apart from its neighbour: a "2" struck beside a new "3" must not read as 23.
    <Mark className={cn("mx-0.5 rounded-sm", state === "added" ? ADDED : REMOVED)}>
      <Spoken state={state} />
      {/* Neither a line below nor one through a picture shows on it. */}
      {hasPicture(nodes) && (
        <span className="my-1 block w-fit rounded border border-border-control border-dashed px-2 text-[13px] text-text-2">
          {t(`documents.difference.picture.${state}`)}
        </span>
      )}
      <Inlines nodes={nodes} />
    </Mark>
  );
}

const hasPicture = (nodes: readonly Inline[]): boolean =>
  nodes.some((node) => ("children" in node ? hasPicture(node.children) : node.kind === "picture"));

/** The old and the new picture beside each other, below each other on a phone. */
function PictureChange({ pair }: { readonly pair: PicturePair }) {
  const { t } = useTranslation();
  const { before, after } = pair;
  if (before.hash === after.hash) {
    return (
      <div className="space-y-1.5" data-picture-change="description">
        <Inlines nodes={[after]} />
        <p className="text-sm text-text-2">
          {t("documents.difference.description", { before: before.alt, after: after.alt })}
        </p>
      </div>
    );
  }
  return (
    <div className="my-2 grid gap-3 sm:grid-cols-2" data-picture-change="picture">
      {(["before", "after"] as const).map((side) => (
        <figure
          key={side}
          className={cn(
            "m-0 min-w-0 rounded-lg border p-2.5",
            side === "after" ? "border-accent bg-accent-tint" : "border-border",
          )}
        >
          <figcaption className="mb-1.5 font-semibold text-[13px]">
            {t(`documents.difference.picture.${side}`)}
          </figcaption>
          <Inlines nodes={[pair[side]]} />
        </figure>
      ))}
    </div>
  );
}

function ListView(props: {
  readonly block: Extract<Block, { kind: "list" }>;
  readonly items: readonly ItemDifference[];
}) {
  const { t } = useTranslation();
  const { heading, short } = useContext(ShownContext);
  const { block, items } = props;
  const List = block.ordered ? "ol" : "ul";
  return (
    <List className={cn(block.ordered ? ORDERED_LOOK : BULLET_LOOK, listSpace(block.tight))}>
      {withGaps(
        items,
        placesToShow(items, short),
        ({ state, item, blocks, number }) => (
          <li
            {...(block.ordered ? { value: number } : {})}
            className={cn(
              state === "added" && ADDED_PART,
              state === "removed" && REMOVED_PART,
              item.checked !== undefined && "list-none",
            )}
          >
            <Spoken state={state} />
            {item.checked !== undefined && (
              <input
                type="checkbox"
                disabled
                checked={item.checked}
                aria-label={t(item.checked ? "documents.text.done" : "documents.text.open")}
                className={cn(TASK_BOX_LOOK, "mr-2.5 align-[-2px]")}
              />
            )}
            {state === "rewritten" ? (
              <BlockDifferences parts={blocks} />
            ) : (
              <Blocks blocks={item.blocks} heading={heading} />
            )}
          </li>
        ),
        (count) => (
          <li className="list-none text-sm text-text-muted">
            {t("documents.difference.skipped", { count })}
          </li>
        ),
      )}
    </List>
  );
}

function TableView({
  part,
}: {
  readonly part: Extract<BlockDifference, { readonly kind: "table" }>;
}) {
  const { t } = useTranslation();
  const { short } = useContext(ShownContext);
  const { head, rows, align } = part;
  const columns = Math.max(head.cells.length, ...rows.map(({ cells }) => cells.length));
  const cellsOf = (row: RowDifference, cell: (content: ReactNode, column: number) => ReactNode) =>
    row.state === "rewritten"
      ? row.cells.map((line, column) => cell(<LineView line={line} as="span" />, column))
      : row.cells.map((nodes, column) =>
          cell(
            <>
              {column === 0 && <Spoken state={row.state} />}
              <Inlines nodes={nodes} />
            </>,
            column,
          ),
        );
  return (
    // biome-ignore lint/a11y/useSemanticElements: a wide table scrolls, and by keyboard only when it can have the focus
    <div
      role="group"
      aria-label={t("documents.text.table")}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
      tabIndex={0}
      className={TABLE_FRAME_LOOK}
    >
      <table className={TABLE_LOOK}>
        <thead>
          <tr>
            {cellsOf(head, (content, column) => (
              <th
                key={column}
                scope="col"
                className={cn(HEAD_CELL_LOOK, "bg-surface-subtle", alignLook(align[column]))}
              >
                {content}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {withGaps(
            rows,
            placesToShow(rows, short),
            (row) => (
              <tr
                className={cn(
                  row.state === "added" && "bg-accent-tint",
                  row.state === "removed" && REMOVED,
                )}
              >
                {cellsOf(row, (content, column) => (
                  <td key={column} className={cn(CELL_LOOK, alignLook(align[column]))}>
                    {content}
                  </td>
                ))}
              </tr>
            ),
            (count) => (
              <tr>
                <td colSpan={columns} className={cn(CELL_LOOK, "text-text-muted")}>
                  {t("documents.difference.skippedRows", { count })}
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}
