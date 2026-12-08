/**
 * The pieces every chunk's Markdown is built from (`markdown.ts`, `physical-markdown.ts`): list
 * items, references by name and key, field paths, code spans, declared text on one line or as a
 * paragraph, and label placeholders. Pure.
 */

import type { getResources } from "@c4visual/i18n";
import type { ContextPackNames } from "./names";

export type Texts = ReturnType<typeof getResources<"ui">>["contextPack"];
type Enums = ReturnType<typeof getResources<"enums">>;

/** What a renderer needs: the labels, the enum labels and the chunk's names. */
export interface Render {
  readonly texts: Texts;
  readonly enums: Enums;
  readonly names: ContextPackNames;
  /**
   * How a key is set: a code span (`code`, the default), or `inline` for text without Markdown
   * (an SQL comment, where a code span's backticks would stand as written).
   */
  readonly span?: (text: string) => string;
}

/** `- **Label:** value`. */
export function item(label: string, value: string): string {
  return `- **${label}:** ${value}`;
}

/** One `- **Label:** text` line per text, in source order. */
export function textList(label: string, values: readonly string[] | undefined): string[] {
  return (values ?? []).map((value) => item(label, inline(value)));
}

/** A display name and its key: `Kundenstamm (`data:kunde`)`, or the key alone. */
export function ref(render: Render, key: string): string {
  const span = render.span ?? code;
  const name = Object.hasOwn(render.names, key) ? render.names[key] : undefined;
  return name === undefined ? span(key) : `${inline(name)} (${span(key)})`;
}

export function refs(render: Render, keys: readonly string[]): string {
  return keys.map((key) => ref(render, key)).join(", ");
}

/** A field path: the names joined by arrows, then the keys. */
export function path(render: Render, keys: readonly string[]): string {
  const span = render.span ?? code;
  const names = keys.map((key) =>
    Object.hasOwn(render.names, key) ? inline(render.names[key] as string) : span(key),
  );
  return `${names.join(" → ")} (${keys.map((key) => span(key)).join(" → ")})`;
}

/** A dimension: master data by name and key, an org dimension by its kind's label. */
export function dimensionText(render: Render, dimension: string): string {
  if (dimension === "site") return render.enums.elementKind.site;
  if (dimension === "legalEntity") return render.enums.elementKind.legalEntity;
  return ref(render, dimension);
}

/**
 * Inline code. Text with a backtick stands in a fence one backtick longer than its longest run of
 * backticks, with a space on both sides, so no run inside closes the span (CommonMark).
 */
export function code(text: string): string {
  const single = inline(text);
  const longest = longestBacktickRun(single);
  if (longest === 0) return `\`${single}\``;
  const fence = "`".repeat(longest + 1);
  return `${fence} ${single} ${fence}`;
}

/**
 * The length of the longest run of backticks in `text`, 0 without one: what a code span or a
 * fenced block around it has to exceed. Counted in a loop, in linear time (a spread of every run
 * overflows a call's arguments).
 */
export function longestBacktickRun(text: string): number {
  let longest = 0;
  let run = 0;
  for (let index = 0; index < text.length; index += 1) {
    run = text.charCodeAt(index) === 96 ? run + 1 : 0;
    if (run > longest) longest = run;
  }
  return longest;
}

/**
 * Declared text on one line: a run of white space with a line break becomes one space. Each run
 * is matched once (`\s+`), so a long run without a line break takes linear time, not quadratic.
 */
export function inline(text: string): string {
  return oneLine(text).trim();
}

/** `text` with each run of white space that holds a line break as one space, in linear time. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, (space) => (space.includes("\n") ? " " : space));
}

/** `text` without its trailing line breaks, in linear time (`/\n+$/` is quadratic on `\n`s). */
export function withoutTrailingNewlines(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 10) end -= 1;
  return text.slice(0, end);
}

/**
 * A line of a declared text block that would open a block of its own (CommonMark): an ATX
 * heading (`#`), a setext underline (only `=` or only `-`, which makes the line above a heading),
 * a code fence (`` ``` ``, `~~~`) or an HTML block (`<`), both of which run past the paragraph.
 */
const BLOCK_OPENER = /^(\s*)(#|=+$|-+$|```|~~~|<)/;

/**
 * A declared text block (a description) as its own paragraph, line by line: a line that would
 * open a heading, a code fence or an HTML block gets its first character backslash-escaped
 * (`BLOCK_OPENER`), so a description never opens a chunk of its own or swallows the next one.
 */
export function block(text: string | undefined): string[] {
  if (text === undefined || text.trim() === "") return [];
  return [
    ...text
      .replace(/\r\n?/g, "\n")
      .trim()
      .split("\n")
      .map((line) => line.trimEnd().replace(BLOCK_OPENER, "$1\\$2")),
    "",
  ];
}

/** `{{name}}` placeholders of a label, replaced. */
export function interpolate(template: string, params: Readonly<Record<string, string>>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? (params[name] as string) : whole,
  );
}
