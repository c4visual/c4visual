// Text that a primitive inserts, written without the file's indentation and line breaks: the
// primitive renders it with the indentation of its place and the file's line break.

/** One line of a snippet, `depth` indentation units deeper than the place it goes to. */
export interface SnippetLine {
  readonly depth: number;
  readonly text: string;
}

/** Text to insert: one line (a string without line breaks) or several lines. */
export type Snippet = string | readonly SnippetLine[];

/** The lines of a snippet. Throws for a string with a line break (use lines instead). */
export function snippetLines(snippet: Snippet): readonly SnippetLine[] {
  if (typeof snippet !== "string") return snippet;
  if (/[\r\n]/.test(snippet)) throw new Error("a one-line snippet must not contain line breaks");
  return [{ depth: 0, text: snippet }];
}

/** `true` for a snippet of more than one line. */
export function isMultiline(snippet: Snippet): boolean {
  return snippetLines(snippet).length > 1;
}

/**
 * `prefix` in front of the snippet's first line, e.g. `prefixed("description ", textLiteral(v))`
 * for a statement whose value may be a text block.
 */
export function prefixed(prefix: string, snippet: Snippet): readonly SnippetLine[] {
  const [first, ...rest] = snippetLines(snippet);
  return [{ depth: first?.depth ?? 0, text: prefix + (first?.text ?? "") }, ...rest];
}

/**
 * The snippet's lines nested one level deeper, between an opening and a closing line, e.g.
 * `blockSnippet('role x "X" {', ["count 3"])`.
 */
export function blockSnippet(open: string, body: readonly Snippet[], close = "}"): SnippetLine[] {
  return [
    { depth: 0, text: open },
    ...body.flatMap((part) =>
      snippetLines(part).map((line) => ({ depth: line.depth + 1, text: line.text })),
    ),
    { depth: 0, text: close },
  ];
}

/**
 * Renders the lines: each one starts with `indent` plus `depth` times `unit`, empty lines stay
 * empty (no trailing whitespace), and lines are joined with `eol`. The first line gets no
 * indentation if `firstIndented` is `false` (it continues a line).
 */
export function renderSnippet(
  snippet: Snippet,
  layout: { readonly indent: string; readonly unit: string; readonly eol: string },
  firstIndented = true,
): string {
  return snippetLines(snippet)
    .map((line, index) => {
      if (line.text === "") return "";
      if (index === 0 && !firstIndented) return line.text;
      return layout.indent + layout.unit.repeat(line.depth) + line.text;
    })
    .join(layout.eol);
}
