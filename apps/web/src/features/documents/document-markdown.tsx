import type { DocumentPicture } from "@c4visual/api-contract";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { cn } from "../../lib/utils";
import type { Align, Block, Inline, ListItem } from "./markdown-tree";
import { parseInWorker } from "./parse-markdown";

type StoredPicture = DocumentPicture & { readonly url: string };

/** What the parts of one text share. */
interface Shown {
  readonly dense: boolean;
  readonly pictures: ReadonlyMap<string, DocumentPicture>;
  readonly enlarge: (picture: StoredPicture, alt: string) => void;
}

const ShownContext = createContext<Shown>({
  dense: false,
  pictures: new Map(),
  enlarge: () => {},
});

/** A text and its tree: `undefined` while it is read, `null` when a page cannot draw it. */
export function useMarkdownTree(text: string): readonly Block[] | null | undefined {
  const [read, setRead] = useState<{ text: string; tree: Block[] | null }>();
  useEffect(() => {
    const controller = new AbortController();
    void parseInWorker(text, controller.signal)
      .catch(() => null)
      .then((tree) => {
        if (!controller.signal.aborted) setRead({ text, tree });
      });
    return () => controller.abort();
  }, [text]);
  return read?.text === text ? read.tree : undefined;
}

/**
 * The text of a document as React elements (ADR-0049 §5), never as HTML: only what `markdown-tree.ts` knows becomes an
 * element. Links lead to `http`, `https` and `mailto`. A picture is shown only from the app's own store, by the
 * address the server gave for its hash.
 */
export function DocumentMarkdown(props: {
  readonly text: string;
  readonly pictures: readonly DocumentPicture[];
  readonly headingLevel?: number;
  readonly dense?: boolean;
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
}: {
  readonly text: string;
  readonly tree: readonly Block[] | null | undefined;
  readonly pictures: readonly DocumentPicture[];
  readonly headingLevel?: number;
  readonly marked?: ReadonlySet<string>;
  readonly dense?: boolean;
}) {
  const { t } = useTranslation();
  const [large, setLarge] = useState<{ picture: StoredPicture; alt: string }>();
  if (tree === undefined) {
    return (
      <p role="status" className="text-text-muted text-sm">
        {t("documents.text.loading")}
      </p>
    );
  }
  if (tree === null) {
    return (
      <div className="space-y-3" data-document-text>
        <p className="text-sm text-text-muted">{t("documents.text.asWritten")}</p>
        <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-6">{text}</pre>
      </div>
    );
  }
  const shown: Shown = {
    dense,
    pictures: new Map(pictures.map((picture) => [picture.hash, picture])),
    enlarge: (picture, alt) => setLarge({ picture, alt }),
  };
  return (
    <ShownContext value={shown}>
      <div
        className={cn(
          "break-words",
          dense ? "space-y-2.5 text-sm leading-6" : "space-y-3 text-base leading-7",
        )}
        data-document-text
      >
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

function Blocks({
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
const HEADING_SIZE = ["text-2xl", "text-xl", "text-lg", "text-base", "text-base", "text-base"];

function HeadingView({
  block,
  heading,
}: {
  readonly block: Extract<Block, { kind: "heading" }>;
  readonly heading: number;
}) {
  const { dense } = useContext(ShownContext);
  const Heading = `h${Math.min(6, block.level + heading - 1)}` as "h2";
  const sizes = dense ? DENSE_HEADING_SIZE : HEADING_SIZE;
  return (
    <Heading
      className={cn(
        "break-after-avoid font-semibold leading-snug",
        dense ? "pt-2" : "pt-3",
        sizes[block.level - 1],
      )}
    >
      <Inlines nodes={block.children} />
    </Heading>
  );
}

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
      return <HeadingView block={block} heading={heading} />;
    case "paragraph":
      return (
        <p>
          <Inlines nodes={block.children} />
        </p>
      );
    case "list": {
      const items = block.items.map((item, index) => (
        <ItemView
          // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
          key={index}
          item={item}
          heading={heading}
          tight={block.tight}
          ordered={block.ordered}
          marked={marked(index)}
        />
      ));
      const space = block.tight ? "space-y-1" : "space-y-3";
      if (block.ordered) {
        return (
          <ol start={block.start} className={`list-decimal pl-7 ${space}`}>
            {items}
          </ol>
        );
      }
      return <ul className={`list-disc pl-7 ${space}`}>{items}</ul>;
    }
    case "table":
      return <TableView block={block} marked={marked} />;
    case "quote":
      return (
        <blockquote className="space-y-3 border-border border-l-4 pl-4 text-text-2">
          <Blocks blocks={block.blocks} heading={heading} />
        </blockquote>
      );
    case "code":
      return (
        <pre className="overflow-x-auto overflow-y-hidden whitespace-pre-wrap rounded-lg bg-surface-subtle p-3 font-mono text-sm leading-6">
          <code>{block.text}</code>
        </pre>
      );
    case "rule":
      return <hr className="border-border" />;
  }
}

function ItemView({
  item,
  heading,
  tight,
  ordered,
  marked,
}: {
  readonly item: ListItem;
  readonly heading: number;
  readonly tight: boolean;
  readonly ordered: boolean;
  readonly marked: boolean;
}) {
  const { t } = useTranslation();
  const note = marked && <MarkedNote />;
  // A tight item's paragraph is the item itself, without the space around a paragraph.
  const body = item.blocks.map((block, index) =>
    tight && block.kind === "paragraph" ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
      <span key={index} className="block">
        <Inlines nodes={block.children} />
      </span>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
      <BlockView key={index} block={block} heading={heading} />
    ),
  );
  const space = cn(tight ? "space-y-1" : "space-y-3", marked && `${MARK} px-2`);
  if (item.checked === undefined) {
    return (
      <li className={space}>
        {note}
        {body}
      </li>
    );
  }
  return (
    // The box takes the bullet's place; a number stays, since "step 4" may be named elsewhere.
    <li className={ordered ? undefined : "-ml-6 list-none"}>
      <div className="flex items-start gap-2.5">
        <input
          type="checkbox"
          disabled
          checked={item.checked}
          aria-label={t(item.checked ? "documents.text.done" : "documents.text.open")}
          className="mt-1.5 size-4 shrink-0"
        />
        <div className={cn("min-w-0 flex-1", space)}>
          {note}
          {body}
        </div>
      </div>
    </li>
  );
}

const ALIGN: Record<NonNullable<Align>, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

function TableView({
  block,
  marked,
}: {
  readonly block: Extract<Block, { kind: "table" }>;
  readonly marked: IsMarked;
}) {
  const { t } = useTranslation();
  const align = (column: number) => ALIGN[block.align[column] ?? "left"];
  // A row can hold more cells than the head: they are shown, or a part of the text would be missing.
  const columns = block.rows.reduce((most, row) => Math.max(most, row.length), block.head.length);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a wide table scrolls, and by keyboard only when it can have the focus
    <div
      role="group"
      aria-label={t("documents.text.table")}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
      tabIndex={0}
      className="relative overflow-x-auto overflow-y-hidden print:overflow-visible"
    >
      <table className="w-full border-collapse text-sm leading-6">
        <thead>
          <tr>
            {block.head.map((cell, column) => (
              <th
                // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
                key={column}
                scope="col"
                className={cn(
                  "border border-border px-3 py-1.5 align-top font-semibold",
                  marked("head") ? "bg-accent-tint" : "bg-surface-subtle",
                  align(column),
                )}
              >
                {column === 0 && marked("head") && <MarkedNote />}
                <Inlines nodes={cell} />
              </th>
            ))}
            {block.head.length < columns && (
              <td
                colSpan={columns - block.head.length}
                className="border border-border bg-surface-subtle"
              />
            )}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
            <tr key={index} className={cn("break-inside-avoid", marked(index) && "bg-accent-tint")}>
              {row.map((cell, column) => (
                <td
                  // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
                  key={column}
                  className={`border border-border px-3 py-1.5 align-top ${align(column)}`}
                >
                  {column === 0 && marked(index) && <MarkedNote />}
                  <Inlines nodes={cell} />
                </td>
              ))}
              {row.length < columns && (
                <td colSpan={columns - row.length} className="border border-border px-3 py-1.5" />
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Inlines({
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
      return (
        <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[0.9em]">
          {node.text}
        </code>
      );
    case "break":
      return <br />;
    case "link":
      return <LinkView node={node} />;
    case "picture":
      return <PictureView node={node} inLink={inLink} />;
  }
}

function hasContent(nodes: readonly Inline[]): boolean {
  return nodes.some((node) =>
    "children" in node
      ? hasContent(node.children)
      : node.kind === "picture" || ("text" in node && node.text.trim() !== ""),
  );
}

function LinkView({ node }: { readonly node: Extract<Inline, { kind: "link" }> }) {
  const { t } = useTranslation();
  const mail = node.href.startsWith("mailto:");
  return (
    <a
      href={node.href}
      // The address stays visible: a label can say something else than where it leads.
      title={node.href}
      rel="noopener noreferrer"
      {...(mail ? {} : { target: "_blank" })}
      className="text-accent underline underline-offset-2"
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
      <span className="my-1 inline-block rounded-md border border-border border-dashed px-3 py-2 text-sm text-text-muted">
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
      className="h-auto max-w-full rounded-md print:max-h-[220mm] print:w-auto print:object-contain"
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
