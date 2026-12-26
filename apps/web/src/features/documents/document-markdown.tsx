import type { DocumentPicture } from "@c4visual/api-contract";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import type { Align, Block, Inline, ListItem } from "./markdown-tree";
import { parseInWorker } from "./parse-markdown";

type StoredPicture = DocumentPicture & { readonly url: string };

/** What the parts of one text share. */
interface Shown {
  readonly pictures: ReadonlyMap<string, DocumentPicture>;
  readonly enlarge: (picture: StoredPicture, alt: string) => void;
}

const ShownContext = createContext<Shown>({ pictures: new Map(), enlarge: () => {} });

/**
 * The text of a document as React elements (ADR-0049 §5), never as HTML: only what `markdown-tree.ts` knows becomes an
 * element. Links lead to `http`, `https` and `mailto`. A picture is shown only from the app's own store, by the
 * address the server gave for its hash. `headingLevel` is the level of the text's first-level headings, one below
 * the heading of the page around it.
 */
export function DocumentMarkdown({
  text,
  pictures,
  headingLevel = 2,
}: {
  readonly text: string;
  readonly pictures: readonly DocumentPicture[];
  readonly headingLevel?: number;
}) {
  const { t } = useTranslation();
  const [read, setRead] = useState<{ text: string; tree: Block[] | null }>();
  const [large, setLarge] = useState<{ picture: StoredPicture; alt: string }>();
  useEffect(() => {
    const controller = new AbortController();
    void parseInWorker(text, controller.signal)
      .catch(() => null)
      .then((tree) => {
        if (!controller.signal.aborted) setRead({ text, tree });
      });
    return () => controller.abort();
  }, [text]);

  if (read?.text !== text) {
    return (
      <p role="status" className="text-text-muted text-sm">
        {t("documents.text.loading")}
      </p>
    );
  }
  if (read.tree === null) {
    return (
      <div className="space-y-3" data-document-text>
        <p className="text-sm text-text-muted">{t("documents.text.asWritten")}</p>
        <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-6">{text}</pre>
      </div>
    );
  }
  const shown: Shown = {
    pictures: new Map(pictures.map((picture) => [picture.hash, picture])),
    enlarge: (picture, alt) => setLarge({ picture, alt }),
  };
  return (
    <ShownContext value={shown}>
      <div className="space-y-3 break-words text-base leading-7" data-document-text>
        <Blocks blocks={read.tree} heading={headingLevel} />
      </div>
      <Dialog open={large !== undefined} onOpenChange={(open) => !open && setLarge(undefined)}>
        {large !== undefined && (
          <DialogContent className="flex max-h-[calc(100dvh-32px)] w-fit max-w-[calc(100vw-32px)] flex-col">
            <div className="border-border border-b px-[18px] py-3.5">
              <DialogTitle>{t("documents.picture.title")}</DialogTitle>
              <DialogDescription>
                {large.alt || t("documents.picture.noDescription")}
              </DialogDescription>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-2">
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

const HEADING_SIZE = ["text-2xl", "text-xl", "text-lg", "text-base", "text-base", "text-base"];

function BlockView({ block, heading }: { readonly block: Block; readonly heading: number }) {
  switch (block.kind) {
    case "heading": {
      const Heading = `h${Math.min(6, block.level + heading - 1)}` as "h2";
      return (
        <Heading
          className={`break-after-avoid pt-3 font-semibold leading-snug ${HEADING_SIZE[block.level - 1]}`}
        >
          <Inlines nodes={block.children} />
        </Heading>
      );
    }
    case "paragraph":
      return (
        <p>
          <Inlines nodes={block.children} />
        </p>
      );
    case "list": {
      const tasks = block.items.some(({ checked }) => checked !== undefined);
      const items = block.items.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
        <ItemView key={index} item={item} heading={heading} tight={block.tight} />
      ));
      const space = block.tight ? "space-y-1" : "space-y-3";
      if (block.ordered) {
        return (
          <ol start={block.start} className={`list-decimal pl-7 ${space}`}>
            {items}
          </ol>
        );
      }
      return <ul className={`${tasks ? "list-none pl-1" : "list-disc pl-7"} ${space}`}>{items}</ul>;
    }
    case "table":
      return <TableView block={block} />;
    case "quote":
      return (
        <blockquote className="space-y-3 border-border border-l-4 pl-4 text-text-muted">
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
}: {
  readonly item: ListItem;
  readonly heading: number;
  readonly tight: boolean;
}) {
  const { t } = useTranslation();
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
  const space = tight ? "space-y-1" : "space-y-3";
  if (item.checked === undefined) return <li className={space}>{body}</li>;
  return (
    <li className="flex items-start gap-2.5">
      <input
        type="checkbox"
        disabled
        checked={item.checked}
        aria-label={t(item.checked ? "documents.text.done" : "documents.text.open")}
        className="mt-1.5 size-4 shrink-0"
      />
      <div className={`min-w-0 flex-1 ${space}`}>{body}</div>
    </li>
  );
}

const ALIGN: Record<NonNullable<Align>, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

function TableView({ block }: { readonly block: Extract<Block, { kind: "table" }> }) {
  const { t } = useTranslation();
  const align = (column: number) => ALIGN[block.align[column] ?? "left"];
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
                className={`border border-border bg-surface-subtle px-3 py-1.5 align-top font-semibold ${align(column)}`}
              >
                <Inlines nodes={cell} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
            <tr key={index} className="break-inside-avoid">
              {block.head.map((_, column) => (
                <td
                  // biome-ignore lint/suspicious/noArrayIndexKey: see Blocks
                  key={column}
                  className={`border border-border px-3 py-1.5 align-top ${align(column)}`}
                >
                  <Inlines nodes={row[column] ?? []} />
                </td>
              ))}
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
      <Inlines nodes={node.children} inLink />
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
      alt={node.alt}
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
