/**
 * Two versions of a text as one to read (#570): what is new is underlined on the accent's tint, what is gone is struck
 * through, and a picture that took another one's place stands beside it. For every audience, so without the diff editor.
 * `text-difference.ts` says what changed.
 */

import type { Block, Inline } from "@c4visual/markdown";
import { createContext, Fragment, type ReactNode, useContext, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { Segmented } from "../views/ui/panel";
import { BothSides, type ReadSide, type Side } from "./compare-dialog";
import { CELL_LOOK, QUOTE_LOOK } from "./document-look";
import {
  Blocks,
  blocksOf,
  columnsOf,
  HeadingFrame,
  Inlines,
  ItemBlocks,
  ItemFrame,
  isNotLoaded,
  ListFrame,
  type PageLink,
  RowFrame,
  TableFrame,
  TextFrame,
  useMarkdownTrees,
} from "./document-markdown";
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
  const { before, after } = props;
  const [old, now] = useMarkdownTrees(before.text, after.text);
  return (
    <TreeDifference {...props} before={{ ...before, tree: old }} after={{ ...after, tree: now }} />
  );
}

/** {@link TextDifference} of texts that were read already. */
export function TreeDifference(props: {
  readonly before: ReadSide;
  readonly after: ReadSide;
  readonly headingLevel?: number;
  readonly PageLink?: PageLink;
  /** Whether two texts of which no part is left stand beside each other, and not one struck through above the other. */
  readonly sidesWhenApart?: boolean;
  /**
   * Where the legend stands, for a page with a switch of its own that shows the whole text, too: then there is no second switch here, and only the changed passages are shown. `null`
   * while that place is not there yet.
   */
  readonly legendIn?: HTMLElement | null;
  /** The language of the texts, when it is not the one of the app. */
  readonly lang?: string | undefined;
}) {
  const { t } = useTranslation();
  const [view, setView] = useState<"changes" | "whole">("changes");
  const { before, after, headingLevel = 3, PageLink, lang, legendIn } = props;
  const [old, now] = [before.tree, after.tree];
  const parts = useMemo(() => {
    const [former, present] = [blocksOf(old), blocksOf(now)];
    return former === undefined || present === undefined
      ? undefined
      : textDifference(former, present);
  }, [old, now]);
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
  const has = (state: PartState) => parts?.some((part) => part.state === state) === true;
  const areApart =
    props.sidesWhenApart === true &&
    has("removed") &&
    has("added") &&
    parts?.every(({ state }) => state === "removed" || state === "added") === true;
  if (parts === undefined || areApart) {
    return (
      <div className="space-y-4">
        {/* Not a word about the texts while nobody has read them. */}
        {!isNotLoaded(old) && !isNotLoaded(now) && (
          <p className="text-sm text-text-muted">{t("documents.difference.sideBySide")}</p>
        )}
        <BothSides left={before} right={after} PageLink={PageLink} lang={lang} />
      </div>
    );
  }
  if (!saysSomethingElse(parts)) {
    return <p className="text-sm text-text-3">{t("documents.difference.same")}</p>;
  }
  return (
    <ShownContext value={shown}>
      <div className="space-y-4" data-text-difference="">
        {legendIn === undefined ? (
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
            <Legend />
          </div>
        ) : (
          legendIn !== null && createPortal(<Legend />, legendIn)
        )}
        <div lang={lang}>
          <TextFrame pictures={pictures} PageLink={PageLink}>
            <BlockDifferences parts={parts} keepHeadings />
          </TextFrame>
        </div>
      </div>
    </ShownContext>
  );
}

/** What the marks mean; whoever does not see them hears the words at each part. */
function Legend() {
  const { t } = useTranslation();
  return (
    <span aria-hidden="true" className="flex gap-3 text-[13px]" data-difference-legend="">
      <span className={ADDED}>{t("documents.difference.legendAdded")}</span>
      <span className={REMOVED}>{t("documents.difference.legendRemoved")}</span>
    </span>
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
  const { locale } = useLocale();
  if (state !== "added" && state !== "removed") return null;
  return (
    <span className="sr-only" lang={locale}>
      {t(`documents.difference.${state}`)}{" "}
    </span>
  );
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
        {part.block.kind === "paragraph" && hasPicture(part.block.children) && (
          <PictureWord state={part.state} />
        )}
        <Blocks blocks={blocks} heading={heading} />
      </Mark>
    );
  }
  switch (part.kind) {
    case "line": {
      const { block, line } = part;
      if (block.kind === "paragraph")
        return <LineView line={line} frame={(text) => <p>{text}</p>} />;
      return (
        <LineView
          line={line}
          frame={(text) => (
            <HeadingFrame level={block.level} heading={heading}>
              {text}
            </HeadingFrame>
          )}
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

/** The words of a line in its `frame`, and below it the pictures that changed. */
function LineView(props: {
  readonly line: LineDifference;
  readonly frame: (text: ReactNode) => ReactNode;
}) {
  const { line, frame } = props;
  return (
    <>
      {line.pieces.length > 0 &&
        frame(
          line.pieces.map((piece, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one difference never change their order
            <PieceView key={index} {...piece} />
          )),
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
      {hasPicture(nodes) && <PictureWord state={state} />}
      <Inlines nodes={nodes} />
    </Mark>
  );
}

/** Neither a line below nor one through a picture shows on it, and a pale one is only another colour: this says what became of it. */
function PictureWord({ state }: { readonly state: "added" | "removed" }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  return (
    <span lang={locale} className="my-1 block">
      {/* A box of its own in the line: only then the line through a removed part does not go through this, too. */}
      <span className="inline-block rounded border border-border-control border-dashed px-2 text-[13px] text-text-2">
        {t(`documents.difference.picture.${state}`)}
      </span>
    </span>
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
  return (
    <ListFrame list={block}>
      {withGaps(
        items,
        placesToShow(items, short),
        ({ state, item, blocks, number }) => (
          <ItemFrame
            item={item}
            list={block}
            number={number}
            look={state === "added" ? ADDED_PART : state === "removed" ? REMOVED_PART : undefined}
          >
            <Spoken state={state} />
            {state === "rewritten" ? (
              <BlockDifferences parts={blocks} />
            ) : (
              <ItemBlocks item={item} tight={block.tight} heading={heading} />
            )}
          </ItemFrame>
        ),
        (count) => (
          <li className="list-none text-sm text-text-muted">
            {t("documents.difference.skipped", { count })}
          </li>
        ),
      )}
    </ListFrame>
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
  const columns = columnsOf([head.cells, ...rows.map(({ cells }) => cells)]);
  const cellsOf = (row: RowDifference): ReactNode[] =>
    row.state === "rewritten"
      ? row.cells.map((line, column) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the cells of one difference never change their order
          <LineView key={column} line={line} frame={(text) => <span>{text}</span>} />
        ))
      : row.cells.map((nodes, column) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          <Fragment key={column}>
            {column === 0 && <Spoken state={row.state} />}
            <Inlines nodes={nodes} />
          </Fragment>
        ));
  return (
    <TableFrame>
      <thead>
        <RowFrame head cells={cellsOf(head)} columns={columns} align={align} />
      </thead>
      <tbody>
        {withGaps(
          rows,
          placesToShow(rows, short),
          (row) => (
            <RowFrame
              cells={cellsOf(row)}
              columns={columns}
              align={align}
              look={
                row.state === "added"
                  ? "bg-accent-tint"
                  : row.state === "removed"
                    ? REMOVED
                    : undefined
              }
            />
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
    </TableFrame>
  );
}
