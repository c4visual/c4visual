import { KNOWLEDGE_BATCH_LIMITS } from "@c4visual/api-contract";
import { safeHref } from "@c4visual/markdown";
import { type LinkTarget, linkTarget } from "../link-target";
import type { Block, Cell, Inline } from "./tree";

// The addresses in a page: what may stand in a text, and what becomes of each in the end.

/** An address that may stand in a text, read against `base`. */
export function absolute(href: string | undefined, base: string): string | undefined {
  const text = href?.trim();
  if (!text || text.length > KNOWLEDGE_BATCH_LIMITS.reference * 4) return undefined;
  if (!URL.canParse(text, base)) return undefined;
  const url = new URL(text, base);
  if (safeHref(url.href) === undefined) return undefined;
  // A name and password in an address are nobody's business.
  url.username = "";
  url.password = "";
  return url.href.length > KNOWLEDGE_BATCH_LIMITS.reference ? undefined : url.href;
}

/** A link with a user name and a password in it: how its text may show them. Its address stays as {@link absolute} has it, since pages are known by theirs. */
export function signInOf(href: string, base: string): LinkTarget | undefined {
  const text = href.trim();
  const address = absolute(text, base);
  if (address === undefined) return undefined;
  // Up to the host, as it is written there and as a browser reads it: what comes behind may be too long for a link of Markdown.
  const signIns = [text, new URL(text, base).href].flatMap((whole) => {
    const start = /^[^/?#]*\/\/[^/?#]*/.exec(whole)?.[0];
    return start === undefined ? [] : (linkTarget(start)?.signIns ?? []);
  });
  return signIns.length === 0 ? undefined : { address, hadSignIn: true, signIns };
}

/** Without the place on the page it leads to. */
export const pageOf = (address: string) => address.split("#", 1)[0] as string;

/** An address as it stands between the brackets of a link: no sign in it that Markdown reads as the end, an escape, a name of a character or the end of a cell. */
const written = (address: string) =>
  address
    .replace(
      /[()<>\\|\s]/g,
      (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
    )
    .replace(/&(?=[a-z#])/gi, "&amp;");

export interface Places {
  /** What a link to this address is written as: the address itself, or `page:<key>` of another page of the source. Default: the address. */
  readonly link?: ((address: string) => string) | undefined;
  /** The pictures that are there, by their address: the hash the server gave them. Any other one is left out. */
  readonly pictures?: ReadonlyMap<string, string> | undefined;
  /** Under which rights a picture stands and where that can be read, by its address: a link right below it. */
  readonly credits?: ReadonlyMap<string, PictureCredit> | undefined;
}

export interface PictureCredit {
  readonly text: string;
  /** `http` or `https`. */
  readonly address: string;
}

export function addressesIn(blocks: readonly Block[]): { links: string[]; pictures: string[] } {
  const links = new Set<string>();
  const pictures = new Set<string>();
  walk(blocks, (inline) => {
    if (inline.kind === "picture") pictures.add(inline.address);
    if ("link" in inline && inline.link?.startsWith("http")) links.add(pageOf(inline.link));
  });
  return { links: [...links], pictures: [...pictures] };
}

function walk(blocks: readonly Block[], see: (inline: Inline) => void): void {
  const seen = new Set<Cell>();
  const visit = (all: readonly Block[]) => {
    for (const block of all) {
      if ("inlines" in block) block.inlines.forEach(see);
      else if (block.kind === "quote") visit(block.blocks);
      else if (block.kind === "list") block.items.forEach(visit);
      else if (block.kind === "table")
        for (const cell of block.rows.flat()) {
          if (seen.has(cell)) continue;
          seen.add(cell);
          visit(cell);
        }
    }
  };
  visit(blocks);
}

/** The blocks with their real addresses. Done in the tree, not in the text: what a picture leaves behind must not become a mark of Markdown. */
export function placed(blocks: readonly Block[], { link, pictures, credits }: Places): Block[] {
  const target = (address: string) =>
    written(address.startsWith("http") ? (link?.(address) ?? address) : address);
  const inlines = (all: readonly Inline[]): Inline[] =>
    all.flatMap((inline): Inline[] => {
      if (inline.kind === "picture") {
        const hash = pictures?.get(inline.address);
        if (hash === undefined) return [];
        const { link: around, ...picture } = inline;
        return [
          {
            ...picture,
            address: `picture:${hash}`,
            ...(around === undefined ? {} : { link: target(around) }),
          },
        ];
      }
      if (inline.kind !== "text" || inline.link === undefined) return [inline];
      const { link: address, ...text } = inline;
      return [{ ...text, link: target(address) }];
    });
  /** Each picture with its credit: on the next line, or right behind it where the line has a text, which would fall apart otherwise. */
  const credited = (all: readonly Inline[]): Inline[] => {
    if (credits === undefined || !all.some(({ kind }) => kind === "picture")) return inlines(all);
    return linesOf(all).flatMap((line, at) => {
      const isAlone = line.every((one) => one.kind === "picture" || isEmpty([one]));
      const parts = line.flatMap((inline): Inline[][] => {
        const placedOnes = inlines([inline]);
        if (inline.kind !== "picture") return isAlone ? [] : [placedOnes];
        const credit = credits.get(inline.address);
        if (placedOnes.length === 0 || credit === undefined) return [placedOnes];
        const text = { kind: "text", text: credit.text, bold: false, italic: false } as const;
        const between: Inline = isAlone ? { kind: "break" } : { ...text, text: " " };
        return [[...placedOnes, between, { ...text, link: written(credit.address) }]];
      });
      const seen = parts.filter((part) => part.length > 0);
      const shown = isAlone
        ? seen.flatMap((part, before): Inline[] =>
            before === 0 ? part : [{ kind: "break" }, ...part],
          )
        : seen.flat();
      return at === 0 ? shown : [{ kind: "break" } as const, ...shown];
    });
  };
  // A cell that stands in several places is one cell afterwards, too.
  const cells = new Map<Cell, Cell>();
  const visit = (all: readonly Block[]): Block[] =>
    all.flatMap((block): Block[] => {
      switch (block.kind) {
        case "paragraph": {
          const left = credited(block.inlines);
          return isEmpty(left) ? [] : [{ ...block, inlines: left }];
        }
        case "heading": {
          // A heading is one line of text. Its pictures follow it, and what is said of them stands below them.
          const shown =
            credits === undefined ? [] : block.inlines.filter(({ kind }) => kind === "picture");
          const left = inlines(block.inlines.filter((inline) => !shown.includes(inline)));
          const below = credited(shown);
          return [
            ...(isEmpty(left) ? [] : [{ ...block, inlines: left }]),
            ...(isEmpty(below) ? [] : [{ kind: "paragraph" as const, inlines: below }]),
          ];
        }
        case "quote": {
          const left = visit(block.blocks);
          return left.length === 0 ? [] : [{ ...block, blocks: left }];
        }
        case "list": {
          const items = block.items.map(visit);
          return items.every((item) => item.length === 0) ? [] : [{ ...block, items }];
        }
        case "table":
          return [
            {
              ...block,
              rows: block.rows.map((row) =>
                row.map((cell) => {
                  const known = cells.get(cell) ?? visit(cell);
                  cells.set(cell, known);
                  return known;
                }),
              ),
            },
          ];
        default:
          return [block];
      }
    });
  return visit(blocks);
}

function linesOf(all: readonly Inline[]): Inline[][] {
  const lines: Inline[][] = [[]];
  for (const inline of all) {
    if (inline.kind === "break") lines.push([]);
    else lines.at(-1)?.push(inline);
  }
  return lines;
}

/** Nothing of the line is to be seen. */
export const isEmpty = (inlines: readonly Inline[]) =>
  inlines.every(
    (inline) => inline.kind === "break" || ("text" in inline && inline.text.trim() === ""),
  );
