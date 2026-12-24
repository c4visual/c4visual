import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { MarkdownRenderer } from "vitepress";
import { englishSource } from "./markdown.ts";
import { englishOnlyPages } from "./structure.ts";

/** A section of a page as VitePress's local search indexes it: a heading and the text below it. */
export interface SearchSection {
  readonly anchor: string;
  /** The page's title, then the headings the section lies in, itself last. */
  readonly titles: string[];
  readonly text: string;
}

const HEADING = /<h([1-6])[^>]*>(.*?)<a [^>]*href="#([^"]*)"[^>]*>.*?<\/a><\/h\1>/g;

const textOf = (html: string) => html.replace(/<[^>]*>/g, "").trim();

/** The sections of a rendered page, split as VitePress splits the pages it renders itself. */
export function searchSections(html: string): SearchSection[] {
  const headings = [...html.matchAll(HEADING)];
  const parents: string[] = [];
  return headings.map((heading, i) => {
    const [whole, level, title = "", anchor = ""] = heading;
    const depth = Number(level) - 1;
    parents.length = Math.min(parents.length, depth);
    parents[depth] = textOf(title);
    const text = textOf(html.slice(heading.index + whole.length, headings[i + 1]?.index));
    return { anchor, titles: parents.filter(Boolean), text };
  });
}

/**
 * The search sections of a German-frame page (`de/reference/cli.md`): its English page's text.
 * VitePress indexes such a page empty, because its Markdown (docs/de/[part]/[page].md) is no file
 * of that name. `undefined` for every other page, which VitePress splits itself.
 */
export async function germanFrameSections(
  docs: string,
  file: string,
  renderer: () => Promise<MarkdownRenderer>,
): Promise<SearchSection[] | undefined> {
  const page = relative(docs, file).split(sep).join("/");
  const source = englishSource(page);
  if (source === undefined) return;
  const path = join(docs, source);
  const md = await renderer();
  return searchSections(
    md.render(readFileSync(path, "utf8"), { path, relativePath: page, cleanUrls: true }),
  );
}

/** Fails the build when the German search index in the built site `outDir` lacks an English-only page. */
export function checkGermanSearch(outDir: string): void {
  const chunks = join(outDir, "assets", "chunks");
  const index = readdirSync(chunks)
    .filter((name) => name.startsWith("@localSearchIndexde."))
    .map((name) => readFileSync(join(chunks, name), "utf8"))
    .join("\n");
  const missing = englishOnlyPages().filter(({ path }) => !index.includes(`/de/${path}#`));
  if (missing.length > 0)
    throw new Error(
      `The German search does not find: ${missing.map(({ path }) => `de/${path}`).join(", ")}`,
    );
}
