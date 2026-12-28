import { Readable } from "node:stream";
import { KNOWLEDGE_BATCH_LIMITS, KnowledgeLost, type MediaWikiRun } from "@c4visual/api-contract";
import { z } from "zod";
import { PageUnread } from "../web/site";
import { NotRead, type ReadingLimits, readFileApart, readingLimits } from "./read-file";
import type { HtmlParameters } from "./readers";

// Reads one page of a site in a process of its own, and checks what that hands out: it is as foreign as the page.

/** What the closed-off process hears about the page. */
export interface HtmlAbout {
  readonly address: string;
  readonly charset: string | null;
  /** Where the reading of the site began. */
  readonly start: string;
  readonly mediaWiki: MediaWikiRun | null;
  /** Links that lead to another page of this reading, with the address that page has; without it the address of a link says so itself. */
  readonly links?: Readonly<Record<string, string>>;
  /** The pictures the server has, by their address. */
  readonly pictures: Readonly<Record<string, string>>;
  /** What is said below each of them, by the same address. */
  readonly credits?: Readonly<Record<string, PictureCredit>>;
}

export interface PictureCredit {
  readonly text: string;
  readonly address: string;
}

const text = z.string().max(4000);
const Part = z.union([
  z.strictObject({ leadsTo: z.array(text).max(1000) }),
  z.strictObject({ refused: z.enum(["nesting", "parts", "size", "subset"]) }),
  z.strictObject({
    page: z.strictObject({
      title: z.string().min(1).max(KNOWLEDGE_BATCH_LIMITS.title),
      text: z.string().max(KNOWLEDGE_BATCH_LIMITS.text),
      pictures: z.array(text).max(50_000),
      lost: z.array(KnowledgeLost).max(50),
      head: z.object({
        licences: z.array(text).max(10),
        meta: z.record(z.string(), z.array(z.string())),
        mediaWiki: z
          .object({
            interface: text.optional(),
            pageName: text.optional(),
            pageId: z.int().positive().optional(),
            revision: z.int().positive().optional(),
            nameSpace: z.int().optional(),
            language: z.string().max(30).optional(),
          })
          .optional(),
      }),
    }),
  }),
]);

export type SitePage = Extract<z.infer<typeof Part>, { page: unknown }>["page"] & {
  readonly leadsTo: readonly string[];
};

/** A page is small beside a manual. */
const limitsOfPage = (): ReadingLimits => ({
  ...readingLimits(),
  memory: Math.min(readingLimits().memory, 384 * 1024 * 1024),
  time: 20_000,
  whole: 30_000,
  output: 32 * 1024 * 1024,
});

/** @throws PageUnread */
export async function readHtmlPage(
  html: Buffer,
  about: HtmlAbout,
  signal: AbortSignal,
  /** Tests bring the program from where they built it, and do not wait as long. */
  { program, limits }: { readonly program?: string; readonly limits?: Partial<ReadingLimits> } = {},
): Promise<SitePage> {
  const leadsTo: string[] = [];
  let page: Extract<z.infer<typeof Part>, { page: unknown }>["page"] | undefined;
  let refused: string | undefined;
  const before = Buffer.from(JSON.stringify(about));
  const parameters: HtmlParameters = {
    ...{ reader: "html", bytes: before.length + html.length, about: before.length },
  };
  try {
    await readFileApart({
      ...{ file: Readable.from([before, html]), signal },
      parameters,
      limits: { ...limitsOfPage(), ...limits },
      ...(program === undefined ? {} : { program }),
      async part(value) {
        const part = Part.safeParse(value);
        if (!part.success) throw new NotRead("error");
        if ("leadsTo" in part.data) for (const address of part.data.leadsTo) leadsTo.push(address);
        else if ("page" in part.data) page = part.data.page;
        else refused = part.data.refused;
      },
    });
  } catch (error) {
    if (!(error instanceof NotRead)) throw error;
    throw new PageUnread(
      error.reason === "file-too-large"
        ? "too-large"
        : error.reason === "file-too-slow"
          ? "too-slow"
          : "unreadable",
    );
  }
  if (refused === "size" || refused === "parts") throw new PageUnread("too-large");
  if (page === undefined) throw new PageUnread("unreadable");
  return { ...page, leadsTo };
}
