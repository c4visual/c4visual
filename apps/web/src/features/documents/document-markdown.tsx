import type { DocumentPicture } from "@c4visual/api-contract";
import { type Align, type Block, hasContent, type Inline, type ListItem } from "@c4visual/markdown";
import {
  type ComponentType,
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { cn } from "../../lib/utils";
import { type HeadingToReach, useArriveAtHeading } from "./arrive-at-heading";
import {
  alignLook,
  BULLET_LOOK,
  CELL_LOOK,
  CODE_BLOCK_LOOK,
  CODE_LOOK,
  HEAD_CELL_LOOK,
  HEADING_LOOK,
  HEADING_SIZE,
  LINK_LOOK,
  listSpace,
  NO_PICTURE_LOOK,
  ORDERED_LOOK,
  PICTURE_LOOK,
  QUOTE_LOOK,
  TABLE_FRAME_LOOK,
  TABLE_LOOK,
  TASK_BOX_LOOK,
  TASK_LINE_LOOK,
  TASK_LOOK,
  TEXT_LOOK,
} from "./document-look";
import { parseInWorker } from "./parse-markdown";

/** A link from one page of a knowledge source to another (`page:<key>`): `children` is its label. */
export type PageLink = ComponentType<{ readonly page: string; readonly children: ReactNode }>;

type StoredPicture = DocumentPicture & { readonly url: string };

/** What the parts of one text share. */
interface Shown {
  readonly dense: boolean;
  readonly pictures: ReadonlyMap<string, DocumentPicture>;
  readonly enlarge: (picture: StoredPicture, alt: string) => void;
  /** Without one a text has no pages to link to, as every document. */
  readonly PageLink?: PageLink | undefined;
}

const ShownContext = createContext<Shown>({
  dense: false,
  pictures: new Map(),
  enlarge: () => {},
});

/** The reader did not load: it says nothing about the text, and trying again may help. */
export interface NotLoaded {
  readonly retry: () => void;
  /** Another try is under way: the notice stays, and the focus with its button. */
  readonly trying: boolean;
}

/** The tree of a text: `undefined` while it is read, `null` when a page cannot draw it. */
export type TextTree = readonly Block[] | null | undefined | NotLoaded;

export const isNotLoaded = (tree: TextTree): tree is NotLoaded => tree != null && "retry" in tree;

/** The parts of a text that was read; `undefined` for every other one. */
export const blocksOf = (tree: TextTree): readonly Block[] | undefined =>
  tree == null || isNotLoaded(tree) ? undefined : tree;

export function useMarkdownTree(text: string, pageLinks = false): TextTree {
  const [read, setRead] = useState<{
    text: string;
    tree: Block[] | null | "not-loaded";
    attempt: number;
  }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void parseInWorker(text, controller.signal, pageLinks)
      .catch((): "not-loaded" => "not-loaded")
      .then((tree) => {
        if (!controller.signal.aborted) setRead({ text, tree, attempt });
      });
    return () => controller.abort();
  }, [text, attempt, pageLinks]);
  const tree = read?.text === text ? read.tree : undefined;
  const trying = read?.attempt !== attempt;
  return useMemo(
    () => (tree === "not-loaded" ? { trying, retry: () => setAttempt((last) => last + 1) } : tree),
    [tree, trying],
  );
}

/** Two texts shown together: whichever did not load, trying again on one side tries both. */
export function useMarkdownTrees(
  before: string,
  after: string,
  pageLinks = false,
): readonly [TextTree, TextTree] {
  const old = useMarkdownTree(before, pageLinks);
  const now = useMarkdownTree(after, pageLinks);
  return useMemo(() => {
    const failed = [old, now].filter(isNotLoaded);
    const both: NotLoaded = {
      trying: failed.some(({ trying }) => trying),
      retry: () => {
        for (const { retry } of failed) retry();
      },
    };
    return [isNotLoaded(old) ? both : old, isNotLoaded(now) ? both : now];
  }, [old, now]);
}

/**
 * The text of a document as React elements (ADR-0049 §5), never as HTML: only what `@c4visual/markdown` knows becomes an
 * element. Links lead to `http`, `https` and `mailto`. A picture is shown only from the app's own store, by the
 * address the server gave for its hash.
 */
export function DocumentMarkdown(props: {
  readonly text: string;
  readonly pictures: readonly DocumentPicture[];
  readonly headingLevel?: number;
  readonly dense?: boolean;
  readonly at?: HeadingToReach | undefined;
}) {
  const tree = useMarkdownTree(props.text);
  // A new text is a new view: a picture enlarged in the old one does not stay open.
  return <MarkdownView key={props.text} {...props} tree={tree} />;
}

/**
 * {@link DocumentMarkdown} of a text that was read already. `headingLevel` is the level of the text's first-level
 * headings, one below the heading of the page around it; `marked` the parts that stand out, by their place
 * (`differing-blocks.ts`). `dense`: the smaller type of a narrow column beside a diagram.
 */
export function MarkdownView({
  text,
  tree,
  pictures,
  headingLevel = 2,
  marked,
  dense = false,
  PageLink,
  at,
}: {
  readonly text: string;
  readonly tree: TextTree;
  readonly pictures: readonly DocumentPicture[];
  readonly headingLevel?: number;
  readonly marked?: ReadonlySet<string>;
  readonly dense?: boolean;
  readonly PageLink?: PageLink;
  /** The heading the way here leads to. */
  readonly at?: HeadingToReach | undefined;
}) {
  const { t } = useTranslation();
  if (tree === undefined) {
    return (
      <p role="status" className="text-text-muted text-sm">
        {t("documents.text.loading")}
      </p>
    );
  }
  if (tree === null || isNotLoaded(tree)) {
    return (
      <div className="space-y-3" data-document-text>
        {tree === null ? (
          <p className="text-sm text-text-muted">{t("documents.text.asWritten")}</p>
        ) : (
          <div role="alert" className="flex flex-col items-start gap-2 text-sm">
            <p>
              {t("documents.text.notLoaded")}{" "}
              <span className="print:hidden">{t("documents.text.notLoadedRetry")}</span>
            </p>
            <Button
              className="print:hidden"
              aria-disabled={tree.trying}
              onClick={() => !tree.trying && tree.retry()}
            >
              {t(tree.trying ? "documents.text.loading" : "edit.panel.retry")}
            </Button>
          </div>
        )}
        <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-6">{text}</pre>
      </div>
    );
  }
  return (
    <TextFrame text={text} pictures={pictures} dense={dense} PageLink={PageLink} at={at}>
      {marked === undefined ? (
        <Blocks blocks={tree} heading={headingLevel} />
      ) : (
        tree.map((block, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
          <Marked key={index} on={marked.has(String(index))}>
            <BlockView
              block={block}
              heading={headingLevel}
              marked={(part) => marked.has(`${index}.${part}`)}
            />
          </Marked>
        ))
      )}
    </TextFrame>
  );
}

/** What the parts of a text stand in: its type, its pictures, and the one that is enlarged. */
export function TextFrame({
  pictures,
  dense = false,
  PageLink,
  text = "",
  at,
  children,
}: {
  readonly pictures: readonly DocumentPicture[];
  readonly dense?: boolean;
  readonly PageLink?: PageLink | undefined;
  /** The text it draws, for `at`. */
  readonly text?: string;
  readonly at?: HeadingToReach | undefined;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const frame = useRef<HTMLDivElement>(null);
  useArriveAtHeading(frame, text, at);
  const [large, setLarge] = useState<{ picture: StoredPicture; alt: string }>();
  const shown: Shown = {
    dense,
    pictures: new Map(pictures.map((picture) => [picture.hash, picture])),
    enlarge: (picture, alt) => setLarge({ picture, alt }),
    PageLink,
  };
  return (
    <ShownContext value={shown}>
      <div
        ref={frame}
        className={cn(TEXT_LOOK, dense && "space-y-2.5 text-sm leading-6")}
        data-document-text
      >
        {children}
      </div>
      <Dialog open={large !== undefined} onOpenChange={(open) => !open && setLarge(undefined)}>
        {large !== undefined && (
          <DialogContent className="flex max-h-[calc(100dvh-108px)] w-fit max-w-[calc(100vw-32px)] flex-col">
            <div className="border-border border-b px-[18px] py-3.5">
              <DialogTitle>{t("documents.picture.title")}</DialogTitle>
              <DialogDescription>
                {large.alt || t("documents.picture.noDescription")}
              </DialogDescription>
            </div>
            {/* biome-ignore lint/a11y/useSemanticElements: a picture larger than the window scrolls, see TableView */}
            <div
              role="group"
              aria-label={large.alt || t("documents.picture.noDescription")}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
              tabIndex={0}
              className="min-h-0 flex-1 overflow-auto p-2"
            >
              <img
                src={large.picture.url}
                alt={large.alt}
                width={large.picture.width}
                height={large.picture.height}
                className="max-w-none"
              />
            </div>
            <div className="flex justify-end border-border border-t px-[18px] py-3">
              <Button onClick={() => setLarge(undefined)}>{t("documents.picture.close")}</Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </ShownContext>
  );
}

const MARK = "rounded-md bg-accent-tint";

/** What stands out in a comparison: by its colour, and by a word for those who do not see it. */
function Marked({ on, children }: { readonly on: boolean; readonly children: ReactNode }) {
  return (
    <div className={on ? `${MARK} px-3 py-1` : undefined}>
      {on && <MarkedNote />}
      {children}
    </div>
  );
}

function MarkedNote() {
  const { t } = useTranslation();
  return <span className="sr-only">{t("documents.compare.different")}</span>;
}

/** Whether an entry or a row of a block stands out, by its number, and a table's head. */
type IsMarked = (part: number | "head") => boolean;

export function Blocks({
  blocks,
  heading,
}: {
  readonly blocks: readonly Block[];
  readonly heading: number;
}) {
  // Keys by position: the parts of one text never change their order.
  return blocks.map((block, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: see above
    <BlockView key={index} block={block} heading={heading} />
  ));
}

const DENSE_HEADING_SIZE = ["text-lg", "text-base", "text-sm", "text-sm", "text-sm", "text-sm"];

// The frames of a heading, a list, its entries, a table and its rows: the comparison (`text-difference-view.tsx`) fills the
// same ones, so that it shows a text as this page does.

export function HeadingFrame(props: {
  /** The heading's own level in the text. */
  readonly level: number;
  /** The level of the text's first-level headings on the page. */
  readonly heading: number;
  readonly children: ReactNode;
}) {
  const { dense } = useContext(ShownContext);
  const Heading = `h${Math.min(6, props.level + props.heading - 1)}` as "h2";
  const sizes = dense ? DENSE_HEADING_SIZE : HEADING_SIZE;
  return (
    <Heading className={cn(HEADING_LOOK, dense && "pt-2", sizes[props.level - 1])}>
      {props.children}
    </Heading>
  );
}

export function ListFrame(props: {
  readonly list: Extract<Block, { kind: "list" }>;
  readonly children: ReactNode;
}) {
  const { ordered, start, tight } = props.list;
  const space = listSpace(tight);
  if (!ordered) return <ul className={cn(BULLET_LOOK, space)}>{props.children}</ul>;
  return (
    <ol start={start} className={cn(ORDERED_LOOK, space)}>
      {props.children}
    </ol>
  );
}

export function ItemFrame(props: {
  readonly item: ListItem;
  readonly list: Extract<Block, { kind: "list" }>;
  /** The entry's number, where the entries before it do not say it. */
  readonly number?: number;
  /** How the whole entry stands out, and how its text does, beside the box of a task. */
  readonly look?: string | undefined;
  readonly textLook?: string | undefined;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const { item, list, number, look, textLook, children } = props;
  const value = list.ordered && number !== undefined ? { value: number } : {};
  const space = cn(listSpace(list.tight), textLook);
  if (item.checked === undefined) {
    return (
      <li {...value} className={cn(space, look)}>
        {children}
      </li>
    );
  }
  return (
    // The box takes the bullet's place; a number stays, since "step 4" may be named elsewhere.
    <li {...value} className={cn(!list.ordered && TASK_LOOK, look) || undefined}>
      <div className={TASK_LINE_LOOK}>
        <input
          type="checkbox"
          disabled
          checked={item.checked}
          aria-label={t(item.checked ? "documents.text.done" : "documents.text.open")}
          className={TASK_BOX_LOOK}
        />
        <div className={cn("min-w-0 flex-1", space)}>{children}</div>
      </div>
    </li>
  );
}

export function TableFrame({ children }: { readonly children: ReactNode }) {
  const { t } = useTranslation();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a wide table scrolls, and by keyboard only when it can have the focus
    <div
      role="group"
      aria-label={t("documents.text.table")}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
      tabIndex={0}
      className={TABLE_FRAME_LOOK}
    >
      <table className={TABLE_LOOK}>{children}</table>
    </div>
  );
}

/** The columns of a table. A row can hold more cells than the head: they are shown, or a part of the text would be missing. */
export const columnsOf = (rows: readonly (readonly unknown[])[]): number =>
  rows.reduce((most, row) => Math.max(most, row.length), 0);

/** A row, filled up to `columns`; `head` for the one with the names of the columns. */
export function RowFrame(props: {
  readonly cells: readonly ReactNode[];
  readonly columns: number;
  readonly align: readonly Align[];
  readonly head?: boolean;
  /** How the row stands out. */
  readonly look?: string | undefined;
}) {
  const { cells, columns, align, head = false, look } = props;
  const missing = columns - cells.length;
  return (
    <tr className={head ? undefined : cn("break-inside-avoid", look)}>
      {cells.map((cell, column) => {
        const side = alignLook(align[column]);
        return head ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
          <th key={column} scope="col" className={cn(HEAD_CELL_LOOK, look ?? HEAD_TINT, side)}>
            {cell}
          </th>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
          <td key={column} className={cn(CELL_LOOK, side)}>
            {cell}
          </td>
        );
      })}
      {missing > 0 && (
        <td
          colSpan={missing}
          className={cn("border border-border", head ? HEAD_TINT : "px-3 py-1.5")}
        />
      )}
    </tr>
  );
}
const HEAD_TINT = "bg-surface-subtle";

function BlockView({
  block,
  heading,
  marked = () => false,
}: {
  readonly block: Block;
  readonly heading: number;
  readonly marked?: IsMarked;
}) {
  switch (block.kind) {
    case "heading":
      return (
        <HeadingFrame level={block.level} heading={heading}>
          <Inlines nodes={block.children} />
        </HeadingFrame>
      );
    case "paragraph":
      return (
        <p>
          <Inlines nodes={block.children} />
        </p>
      );
    case "list":
      return (
        <ListFrame list={block}>
          {block.items.map((item, index) => (
            <ItemFrame
              // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
              key={index}
              item={item}
              list={block}
              textLook={marked(index) ? `${MARK} px-2` : undefined}
            >
              {marked(index) && <MarkedNote />}
              <ItemBlocks item={item} tight={block.tight} heading={heading} />
            </ItemFrame>
          ))}
        </ListFrame>
      );
    case "table":
      return <TableView block={block} marked={marked} />;
    case "quote":
      return (
        <blockquote className={QUOTE_LOOK}>
          <Blocks blocks={block.blocks} heading={heading} />
        </blockquote>
      );
    case "code":
      return (
        <pre className={CODE_BLOCK_LOOK}>
          <code>{block.text}</code>
        </pre>
      );
    case "rule":
      return <hr className="border-border" />;
  }
}

/** What an entry of a list says. */
export function ItemBlocks(props: {
  readonly item: ListItem;
  readonly tight: boolean;
  readonly heading: number;
}) {
  // A tight item's paragraph is the item itself, without the space around a paragraph.
  return props.item.blocks.map((block, index) =>
    props.tight && block.kind === "paragraph" ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
      <span key={index} className="block">
        <Inlines nodes={block.children} />
      </span>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
      <BlockView key={index} block={block} heading={props.heading} />
    ),
  );
}

function TableView({
  block,
  marked,
}: {
  readonly block: Extract<Block, { kind: "table" }>;
  readonly marked: IsMarked;
}) {
  const { align, head, rows } = block;
  const columns = columnsOf([head, ...rows]);
  const cells = (row: typeof head, on: boolean) =>
    row.map((cell, column) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
      <Fragment key={column}>
        {column === 0 && on && <MarkedNote />}
        <Inlines nodes={cell} />
      </Fragment>
    ));
  const look = (on: boolean) => (on ? "bg-accent-tint" : undefined);
  return (
    <TableFrame>
      <thead>
        <RowFrame
          head
          cells={cells(head, marked("head"))}
          columns={columns}
          align={align}
          look={look(marked("head"))}
        />
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <RowFrame
            // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
            key={index}
            cells={cells(row, marked(index))}
            columns={columns}
            align={align}
            look={look(marked(index))}
          />
        ))}
      </tbody>
    </TableFrame>
  );
}

export function Inlines({
  nodes,
  inLink = false,
}: {
  readonly nodes: readonly Inline[];
  readonly inLink?: boolean;
}): ReactNode {
  return nodes.map((node, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
    <InlineView key={index} node={node} inLink={inLink} />
  ));
}

function InlineView({ node, inLink }: { readonly node: Inline; readonly inLink: boolean }) {
  switch (node.kind) {
    case "text":
      return node.text;
    case "strong":
      return (
        <strong className="font-semibold">
          <Inlines nodes={node.children} inLink={inLink} />
        </strong>
      );
    case "emphasis":
      return (
        <em>
          <Inlines nodes={node.children} inLink={inLink} />
        </em>
      );
    case "code":
      return <code className={CODE_LOOK}>{node.text}</code>;
    case "break":
      return <br />;
    case "link":
      return <LinkView node={node} />;
    case "picture":
      return <PictureView node={node} inLink={inLink} />;
  }
}

function LinkView({ node }: { readonly node: Extract<Inline, { kind: "link" }> }) {
  const { t } = useTranslation();
  const { PageLink } = useContext(ShownContext);
  if (node.href.startsWith("page:")) {
    const label = hasContent(node.children) ? (
      <Inlines nodes={node.children} inLink />
    ) : (
      t("knowledge.page.otherPage")
    );
    return PageLink ? <PageLink page={node.href.slice("page:".length)}>{label}</PageLink> : label;
  }
  const mail = node.href.startsWith("mailto:");
  return (
    <a
      href={node.href}
      // The address stays visible: a label can say something else than where it leads.
      title={node.href}
      rel="noopener noreferrer"
      {...(mail ? {} : { target: "_blank" })}
      className={LINK_LOOK}
    >
      {/* Without a label the address is the label. */}
      {hasContent(node.children) ? <Inlines nodes={node.children} inLink /> : node.href}
      {!mail && <span className="sr-only"> {t("documents.text.newTab")}</span>}
    </a>
  );
}

function PictureView({
  node,
  inLink,
}: {
  readonly node: Extract<Inline, { kind: "picture" }>;
  readonly inLink: boolean;
}) {
  const { t } = useTranslation();
  const { pictures, enlarge } = useContext(ShownContext);
  const picture = pictures.get(node.hash);
  if (picture?.state !== "stored" || picture.url === undefined) {
    const key = picture?.state === "removed" ? "removed" : "missing";
    return (
      <span className={NO_PICTURE_LOOK}>
        {t(`documents.picture.${key}`)}
        {node.alt !== "" && `: ${node.alt}`}
      </span>
    );
  }
  const image = (
    <img
      src={picture.url}
      // In a link the picture is the label, so it needs a name; the button around it has its own.
      alt={node.alt || (inLink ? t("documents.picture.noDescription") : "")}
      width={picture.width}
      height={picture.height}
      className={PICTURE_LOOK}
    />
  );
  // A button inside a link would be two things to press in one place.
  if (inLink) return image;
  const stored: StoredPicture = { ...picture, url: picture.url };
  return (
    <button
      type="button"
      onClick={() => enlarge(stored, node.alt)}
      aria-label={
        node.alt === ""
          ? t("documents.picture.enlargeUnnamed")
          : t("documents.picture.enlarge", { alt: node.alt })
      }
      className="my-1 inline-block max-w-full cursor-zoom-in rounded-md align-top"
    >
      {image}
    </button>
  );
}
