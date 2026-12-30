import { readFileSync } from "node:fs";
import type { MarkdownOptions, MarkdownRenderer } from "vitepress";

type Languages = NonNullable<MarkdownOptions["languages"]>;

/**
 * The languages of the code blocks in docs/, as written there (`sh`, not `shellscript`). All are loaded before the first page is rendered. One that is
 * missing is loaded by VitePress 1.6 in a worker while the page waits, and once the answer was not there: the build then fails with "Cannot read properties of
 * undefined (reading 'message')" (#877). scripts/docs.test.mjs names a language that a page uses and no list here has.
 */
const COLOURED = [
  "bash",
  "bat",
  "diff",
  "ini",
  "json",
  "markdown",
  "mermaid",
  "nginx",
  "powershell",
  "sh",
  "sql",
  "xml",
  "yaml",
];

/** Languages the highlighter does not know: plain text, with their name above the block. VitePress would ask the worker for them, too, each time. */
export const WITHOUT_COLOURS: readonly string[] = ["caddy", "ebnf"];

/** The `.c4v` language, from the grammar the DSL package generates. */
const c4v: Languages[number] = {
  ...JSON.parse(
    readFileSync(
      new URL("../../../packages/dsl/src/generated/c4visual.tmLanguage.json", import.meta.url),
      "utf8",
    ),
  ),
  name: "c4v",
};

/** VitePress's option `languages`. It hands the list on to shiki, which takes names as well; only VitePress's type does not say so. */
export const CODE_LANGUAGES = [...COLOURED, c4v] as Languages;

/** Renders the blocks of {@link WITHOUT_COLOURS} as the plain text they are. */
export function plainCodeLanguages(md: MarkdownRenderer): void {
  const { highlight } = md.options;
  if (!highlight) throw new Error("VitePress gave markdown-it no highlighter");
  md.options.highlight = (code, language, attrs) =>
    highlight(code, WITHOUT_COLOURS.includes(language) ? "txt" : language, attrs);
}
