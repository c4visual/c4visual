// The edit primitives: the only places that compute text edits from the syntax tree. Each one
// changes as little text as it can, keeps comments and the author's layout, and takes the
// indentation and line break from the file (ADR-0007, root invariant 4). None of them formats.

import { type AstNode, type CstNode, GrammarUtils } from "langium";
import { childrenOf } from "./declarations.js";
import { isMultiline, renderSnippet, type Snippet, snippetLines } from "./snippet.js";
import {
  type CommentSpan,
  cstOf,
  type SourceText,
  type Span,
  sourceTextOf,
  spanOf,
} from "./source-text.js";
import type { TextEdit } from "./text-edit.js";

/**
 * Where `insertStatement` puts the new text inside a block: right after or before a child of the
 * block (before its own-line comments), or as its first or last child.
 */
export type InsertAnchor =
  | { readonly after: AstNode }
  | { readonly before: AstNode }
  | "start"
  | "end";

/**
 * The anchoring rule for a new statement: after the last statement that passes `sameKind` (the
 * statements of one keyword stay together), else after the block's last statement, else as the
 * block's first child, so statements come before nested declarations.
 */
export function statementAnchor(
  block: AstNode,
  sameKind?: (statement: AstNode) => boolean,
): InsertAnchor {
  const statements = (block as { readonly statements?: unknown }).statements;
  const all = Array.isArray(statements) ? (statements as AstNode[]) : [];
  const anchor = (sameKind === undefined ? [] : all.filter(sameKind)).at(-1) ?? all.at(-1);
  return anchor === undefined ? "start" : { after: anchor };
}

/** Options of `insertStatement`. */
export interface InsertOptions {
  /** Open a one-line block for the new text (nested-declaration planners). */
  readonly multilineBlock?: boolean;
  /** The text between a one-line snippet and its neighbour on a shared line (default " "). */
  readonly separator?: string;
}

/**
 * Inserts a statement (or a nested declaration) into `block` at `anchor` (default:
 * `statementAnchor(block)`). On its own line in a multi-line block, with the indentation of the
 * anchor or another child on its own line, else the block's indentation plus the file's unit; a
 * one-line snippet in a one-line block stays on that line (`{ owner it tags "x" }`); a brace-less
 * declaration gets a block (`expandDeclaration`). Trailing comments stay with their line, own-line
 * comments above a child stay above it. `multilineBlock` opts nested-declaration planners into
 * opening a one-line block: its children and closing brace get separate lines, without changing
 * existing child text or the anchoring rule. Ordinary statement insertion stays inline.
 * `separator` is the text between a one-line snippet and its neighbour on a shared line (default
 * one space; a one-line column's two spaces, as the example writes it).
 */
export function insertStatement(
  block: AstNode,
  snippet: Snippet,
  anchor: InsertAnchor = statementAnchor(block),
  options: InsertOptions = {},
): TextEdit[] {
  const braces = bracesOf(block);
  if (braces === undefined) return expandDeclaration(block, snippet);
  const source = sourceTextOf(block);
  const children = childrenOf(block);
  const reference =
    anchor === "start"
      ? children[0]
      : anchor === "end"
        ? children.at(-1)
        : "after" in anchor
          ? anchor.after
          : anchor.before;
  if (reference !== undefined && reference.$container !== block) {
    throw new Error(`the anchor ${reference.$type} is not a child of ${block.$type}`);
  }
  const blockIndent = source.indentationAt(spanOf(block).start);
  const layout = {
    indent: childIndentation(source, children, reference) ?? blockIndent + source.unit,
    unit: source.unit,
    eol: source.eol,
  };
  const rendered = renderSnippet(snippet, layout);
  const text = snippetLines(snippet)
    .map((line) => line.text)
    .join("");
  const separator = options.separator ?? " ";

  if (
    options.multilineBlock &&
    source.lineAt(braces.open.offset) === source.lineAt(braces.close.offset)
  ) {
    const index =
      anchor === "start"
        ? 0
        : anchor === "end"
          ? children.length
          : children.indexOf(reference as AstNode) + ("after" in anchor ? 1 : 0);
    return openedBlockInsertion(
      source,
      braces,
      children,
      index,
      rendered,
      layout.indent,
      blockIndent,
    );
  }

  if (reference === undefined) {
    // An empty block: before its closing brace.
    const close = braces.close.offset;
    if (source.startsLine(close)) {
      return [insert(source, source.lineStart(source.lineAt(close)), rendered + source.eol)];
    }
    const at = source.skipSpacesBack(close);
    const oneLine = source.lineAt(braces.open.offset) === source.lineAt(close);
    const newText =
      oneLine && !isMultiline(snippet)
        ? ` ${text} `
        : source.eol + rendered + source.eol + blockIndent;
    return [replace(source, at, close, newText)];
  }

  const span = spanOf(reference);
  if (anchor === "end" || (typeof anchor === "object" && "after" in anchor)) {
    const line = source.lineAt(span.end);
    if (source.restOfLine(span.end) !== "code") {
      const at = source.nextLineStart(line);
      return at === source.lineEnd(line)
        ? [insert(source, at, source.eol + rendered)]
        : [insert(source, at, rendered + source.eol)];
    }
    if (!isMultiline(snippet)) return [insert(source, span.end, `${separator}${text}`)];
    const next = source.skipSpaces(span.end);
    const nextIndent = next === braces.close.offset ? blockIndent : layout.indent;
    return [replace(source, span.end, next, source.eol + rendered + source.eol + nextIndent)];
  }

  const start = source.startsLine(span.start)
    ? source.leadingCommentsStart(span.start)
    : span.start;
  if (source.startsLine(start)) {
    return [insert(source, source.lineStart(source.lineAt(start)), rendered + source.eol)];
  }
  if (!isMultiline(snippet)) return [insert(source, start, `${text}${separator}`)];
  const previous = source.skipSpacesBack(start);
  return [replace(source, previous, start, source.eol + rendered + source.eol + layout.indent)];
}

/** Open only the gaps of a one-line block; existing child text is never rewritten. */
function openedBlockInsertion(
  source: SourceText,
  braces: { readonly open: CstNode; readonly close: CstNode },
  children: readonly AstNode[],
  insertionIndex: number,
  rendered: string,
  childIndent: string,
  blockIndent: string,
): TextEdit[] {
  if (children.length === 0) {
    const comments = source.text.slice(braces.open.end, braces.close.offset).trim();
    return [
      replace(
        source,
        braces.open.end,
        braces.close.offset,
        source.eol +
          (comments === "" ? "" : childIndent + comments + source.eol) +
          rendered +
          source.eol +
          blockIndent,
      ),
    ];
  }
  const spans = children.map(spanOf);
  return Array.from({ length: children.length + 1 }, (_, index) => {
    const start = spans[index - 1]?.end ?? braces.open.end;
    const end = spans[index]?.start ?? braces.close.offset;
    const gap = source.text.slice(start, end);
    const inserted = index === insertionIndex ? rendered + source.eol : "";
    // Opening comments remain in front of the first child; other inline comments stay
    // with the preceding child. Only horizontal separators are changed.
    const newText =
      index === 0
        ? source.eol + inserted + childIndent + (gap.trim() === "" ? "" : `${gap.trim()} `)
        : (gap.trim() === "" ? "" : gap.trimEnd()) +
          source.eol +
          inserted +
          (index === children.length ? blockIndent : childIndent);
    return replace(source, start, end, newText);
  });
}

/**
 * Gives a brace-less declaration (`role x "X"`, `step Task_A`) a block with the snippet inside:
 * ` {` after the declaration, the snippet one unit deeper than the declaration's line, `}` at its
 * indentation. Throws if the declaration has a block already (use `insertStatement`).
 */
export function expandDeclaration(declaration: AstNode, snippet: Snippet): TextEdit[] {
  if (bracesOf(declaration) !== undefined) {
    throw new Error(`${declaration.$type} has a block already`);
  }
  const source = sourceTextOf(declaration);
  const span = spanOf(declaration);
  const indent = source.indentationAt(span.start);
  const body = renderSnippet(snippet, {
    indent: indent + source.unit,
    unit: source.unit,
    eol: source.eol,
  });
  return [insert(source, span.end, ` {${source.eol}${body}${source.eol}${indent}}`)];
}

/**
 * Replaces the value of a property (`value`, `target`, `name`, `displayName`, …; `index` for one
 * item of a list) with the snippet. Further lines of a multi-line snippet (a text block) are
 * indented from the line the value starts on. No edit if the text is the same. Throws if the
 * node has no such property in the text (insert a statement instead).
 */
export function replaceValue(
  node: AstNode,
  property: string,
  snippet: Snippet,
  index = 0,
): TextEdit[] {
  const value = propertyNodes(node, property)[index];
  if (value === undefined) throw new Error(`${node.$type} has no ${property} ${index} in the text`);
  const source = sourceTextOf(node);
  const layout = { indent: source.indentationAt(value.offset), unit: source.unit, eol: source.eol };
  const newText = renderSnippet(snippet, layout, false);
  if (newText === value.text) return [];
  return [replace(source, value.offset, value.end, newText)];
}

/** Options of `removeNode`. */
export interface RemoveOptions {
  /** Also remove the own-line comments directly above the node (its doc comment). */
  readonly leadingComments?: boolean;
  /**
   * When whole lines go, also take one adjacent blank line, so the removal leaves no two blank
   * lines in a row and no blank line right after a `{` line or before a `}` line (or at the
   * start or end of the file). The blank line above goes if the line below is blank, a `}` line
   * or missing; else the blank line below goes if the line above is a `{` line or missing.
   */
  readonly blankLines?: "collapse";
  /**
   * `removeNodes` in a one-line block (`{ key  datatype "X" }`): the separators between the
   * children that stay stay as written (a removed child takes the spaces after it, a run up to
   * the closing brace the spaces before it), and a block left without children loses its braces
   * with the spaces before `{` (`column a "A" { key }` → `column a "A"`), unless a comment stays
   * in it. Without effect for nodes of another block.
   */
  readonly oneLineBlock?: "compact";
}

/**
 * Removes a statement or declaration. If it has its lines to itself, the whole lines go,
 * including a trailing comment on its last line; own-line comments above it stay (unless
 * `leadingComments`). Otherwise (a one-line block, several statements on a line) only the node
 * and the spaces that separate it go. At the end of a file without a final line break, the line
 * break before it goes instead.
 */
export function removeNode(node: AstNode, options: RemoveOptions = {}): TextEdit[] {
  const source = sourceTextOf(node);
  const { start, end } = removal(source, spanOf(node), options);
  return [replace(source, start, end, "")];
}

/**
 * Removes several statements or declarations of one file, as `removeNode` does for each, and is
 * the one way to remove more than one node: the removed ranges are merged before they become
 * edits, so the edits never overlap or touch. Nodes separated only by spaces and tabs
 * (`manual reads a` on one line) go as one run, so a line that only they fill goes as a whole.
 * Runs whose removed text overlaps or touches (lines next to each other, the blank line between
 * two that both take it with `blankLines: "collapse"`, the line break before the last line of a
 * file without a final line break) are removed as one run from the first to the last, so the
 * rules of `removeNode` apply to the whole run. A node listed twice, or inside another listed
 * node, is removed once.
 */
export function removeNodes(nodes: readonly AstNode[], options: RemoveOptions = {}): TextEdit[] {
  const [first] = nodes;
  if (first === undefined) return [];
  if (options.oneLineBlock === "compact") {
    const compact = compactRemoval(nodes);
    if (compact !== undefined) return compact;
  }
  const source = sourceTextOf(first);
  const spans = nodes.map(spanOf).sort((a, b) => a.start - b.start || a.end - b.end);
  const runs: { readonly span: Span; readonly removed: Span }[] = [];
  for (const span of spans) {
    let run = span;
    let removed = removal(source, run, options);
    for (let last = runs.at(-1); last !== undefined; last = runs.at(-1)) {
      const joins =
        run.start <= source.skipSpaces(last.span.end) || removed.start <= last.removed.end;
      if (!joins) break;
      runs.pop();
      run = { start: last.span.start, end: Math.max(last.span.end, run.end) };
      removed = removal(source, run, options);
    }
    runs.push({ span: run, removed });
  }
  return runs.map(({ removed }) => replace(source, removed.start, removed.end, ""));
}

/**
 * `removeNodes` with `oneLineBlock: "compact"` when every node is a child of one one-line block;
 * `undefined` otherwise (the ordinary removal applies).
 */
function compactRemoval(nodes: readonly AstNode[]): TextEdit[] | undefined {
  const block = nodes[0]?.$container;
  if (block === undefined || nodes.some((node) => node.$container !== block)) return undefined;
  const braces = bracesOf(block);
  if (braces === undefined) return undefined;
  const source = sourceTextOf(block);
  if (source.lineAt(braces.open.offset) !== source.lineAt(braces.close.offset)) return undefined;
  const gone = new Set<AstNode>(nodes);
  const children = childrenOf(block)
    .map((child) => ({ child, span: spanOf(child) }))
    .sort((a, b) => a.span.start - b.span.start);
  if (children.every(({ child }) => gone.has(child))) {
    if (source.commentsIn(braces.open.end, braces.close.offset).length > 0) return undefined;
    return [replace(source, source.skipSpacesBack(braces.open.offset), braces.close.end, "")];
  }
  // The run of removed children up to the closing brace takes the spaces before it.
  let trailing = children.length;
  while (trailing > 0 && gone.has((children[trailing - 1] as { child: AstNode }).child)) {
    trailing -= 1;
  }
  const edits = children
    .slice(0, trailing)
    .filter(({ child }) => gone.has(child))
    .map(({ span }) => replace(source, span.start, source.skipSpaces(span.end), ""));
  const runStart = children[trailing]?.span;
  const runEnd = children.at(-1)?.span;
  if (runStart !== undefined && runEnd !== undefined) {
    edits.push(replace(source, source.skipSpacesBack(runStart.start), runEnd.end, ""));
  }
  return edits;
}

/** The text that removing `span` (one node or a run of them) removes, see `removeNode`. */
function removal(source: SourceText, span: Span, options: RemoveOptions): Span {
  const start =
    options.leadingComments === true && source.startsLine(span.start)
      ? source.leadingCommentsStart(span.start)
      : span.start;
  if (source.startsLine(start) && source.restOfLine(span.end) !== "code") {
    const first = source.lineAt(start);
    const last = source.lineAt(span.end);
    const end = source.nextLineStart(last);
    if (end === source.lineEnd(last) && first > 0) return { start: source.lineEnd(first - 1), end };
    if (options.blankLines === "collapse") return collapsedLines(source, first, last);
    return { start: source.lineStart(first), end };
  }
  if (source.startsLine(start)) return { start, end: source.skipSpaces(span.end) };
  const before = source.skipSpacesBack(start);
  if (before < start) return { start: before, end: span.end };
  return { start, end: source.skipSpaces(span.end) };
}

/**
 * Replaces the text of `node` (a statement) with the snippet, at the node's place: on its own
 * line, the snippet's lines take the node's indentation and the text around the node stays (a
 * trailing comment stays on the last line); inside a line (a one-line block), a one-line snippet
 * takes the node's place, and the lines of a longer one start on a new line one unit deeper than
 * the line, the rest of the line following the last one. `attributesToFields` writes the new
 * fields where the `attributes` statement stood.
 */
export function replaceNode(node: AstNode, snippet: Snippet): TextEdit[] {
  return replaceSpan(sourceTextOf(node), spanOf(node), snippet);
}

/** `replaceNode` for the text of one node or a run of them (`span`). */
function replaceSpan(source: SourceText, span: Span, snippet: Snippet): TextEdit[] {
  if (source.startsLine(span.start)) {
    const indent = source.indentationAt(span.start);
    const layout = { indent, unit: source.unit, eol: source.eol };
    return [replace(source, span.start, span.end, renderSnippet(snippet, layout, false))];
  }
  if (!isMultiline(snippet)) {
    return [replace(source, span.start, span.end, snippetLines(snippet)[0]?.text ?? "")];
  }
  const indent = source.indentationAt(span.start) + source.unit;
  const rendered = renderSnippet(snippet, { indent, unit: source.unit, eol: source.eol });
  const start = source.skipSpacesBack(span.start);
  return [replace(source, start, span.end, source.eol + rendered)];
}

/**
 * Replaces several statements of one block with new lines (`lines.length >= 1`): the lines take
 * the place of `at` (one of `nodes`, default the first in the text) and the other nodes go. In
 * a one-line block several lines open the block (`openOneLineBlock`); otherwise `at`, with the
 * nodes beside it that only spaces separate from it (`manual reads a`), is replaced as
 * `replaceNode` replaces a node, and the others go as `removeNodes` removes them, so the edits
 * never overlap. A planner that writes a field's new statements where its old ones stood uses it
 * (`attributesToFields`, a measure's `by` and `where`, a step's statements).
 */
export function replaceNodes(
  nodes: readonly AstNode[],
  lines: readonly string[],
  at?: AstNode,
): TextEdit[] {
  const sorted = [...nodes].sort((a, b) => spanOf(a).start - spanOf(b).start);
  const place = at ?? sorted[0];
  if (place === undefined || !sorted.includes(place)) {
    throw new Error("replaceNodes needs the node to replace among the nodes");
  }
  if (lines.length === 0) throw new RangeError("replaceNodes needs at least one line");
  if (lines.length > 1 && place.$container !== undefined) {
    const rest = sorted.filter((node) => node !== place);
    const opened = openOneLineBlock(
      place.$container,
      new Map<AstNode, readonly string[]>([
        [place, lines],
        ...rest.map((node): [AstNode, readonly string[]] => [node, []]),
      ]),
    );
    if (opened !== undefined) return opened;
  }
  const snippet: Snippet =
    lines.length === 1 ? (lines[0] ?? "") : lines.map((text) => ({ depth: 0, text }));
  // The run around `at`: neighbours on its line that only spaces separate from it.
  const source = sourceTextOf(place);
  const spans = sorted.map(spanOf);
  let first = sorted.indexOf(place);
  let last = first;
  const touching = (a: Span | undefined, b: Span | undefined) =>
    a !== undefined && b !== undefined && source.skipSpaces(a.end) === b.start;
  while (touching(spans[first - 1], spans[first])) first -= 1;
  while (touching(spans[last], spans[last + 1])) last += 1;
  const run = { start: (spans[first] as Span).start, end: (spans[last] as Span).end };
  const others = sorted.filter((_, index) => index < first || index > last);
  return [...replaceSpan(source, run, snippet), ...removeNodes(others)];
}

/**
 * Rewrites a one-line block (`{ a b c }`) as a multi-line one in a single edit: every child on its
 * own line one unit deeper than the block's line, the closing brace on its own line. A child in
 * `replacements` is replaced by those lines (none: it goes), the others keep their text.
 * Comments between the braces stay
 * (one-line blocks hold only block comments): one in front of the first child stays in front of
 * the first line, any other stays at the end of the line before it, as `insertStatement` keeps
 * them when it opens a block. `undefined` when the block is not a one-line block with braces
 * (the caller falls back to `replaceNode`, `removeNodes`).
 */
export function openOneLineBlock(
  block: AstNode,
  replacements: ReadonlyMap<AstNode, readonly string[]>,
): TextEdit[] | undefined {
  const braces = bracesOf(block);
  if (braces === undefined) return undefined;
  const source = sourceTextOf(block);
  if (source.lineAt(braces.open.offset) !== source.lineAt(braces.close.offset)) return undefined;
  const blockIndent = source.indentationAt(spanOf(block).start);
  const indent = blockIndent + source.unit;
  const lines: string[] = [];
  // A comment waiting for the first line (written before the first line there is).
  let opening = "";
  /** The comments of the text between two offsets, as written between them, or "". */
  const commentsBetween = (start: number, end: number) => {
    const comments = source.commentsIn(start, end);
    const first = comments[0];
    const last = comments.at(-1);
    return first === undefined || last === undefined
      ? ""
      : source.text.slice(first.start, last.end);
  };
  const keep = (comment: string) => {
    if (comment === "") return;
    if (lines.length === 0) opening = opening === "" ? comment : `${opening} ${comment}`;
    else lines[lines.length - 1] += ` ${comment}`;
  };
  let previous = braces.open.end;
  for (const child of childrenOf(block)) {
    const span = spanOf(child);
    keep(commentsBetween(previous, span.start));
    previous = span.end;
    const own = source.text.slice(span.start, span.end);
    for (const line of replacements.get(child) ?? [own]) {
      lines.push(opening === "" ? line : `${opening} ${line}`);
      opening = "";
    }
  }
  keep(commentsBetween(previous, braces.close.offset));
  if (opening !== "") lines.push(opening);
  const body = lines.map((line) => indent + line + source.eol).join("");
  return [replace(source, braces.open.end, braces.close.offset, source.eol + body + blockIndent)];
}

/**
 * Appends a top-level declaration to the file that holds `node` (any node of it, usually its
 * root): after the last line, with one blank line before it; at the start of an empty file. The
 * snippet is rendered without indentation and with the file's line break; the file keeps whether
 * it ends with a line break (an empty one gets it).
 */
export function appendDeclaration(node: AstNode, snippet: Snippet): TextEdit[] {
  const source = sourceTextOf(node);
  const end = source.text.length;
  const empty = source.text.trim() === "";
  const endsWithBreak = /(\r\n|\n|\r)$/.test(source.text);
  const lead = empty ? "" : endsWithBreak ? source.eol : source.eol.repeat(2);
  const tail = empty || endsWithBreak ? source.eol : "";
  const text = renderSnippet(snippet, { indent: "", unit: source.unit, eol: source.eol });
  return [insert(source, end, lead + text + tail)];
}

/**
 * Where `insertDeclaration` puts a top-level declaration: right after a top-level declaration of
 * the file, or before one (above its own-line comments).
 */
export type DeclarationAnchor = { readonly after: AstNode } | { readonly before: AstNode };

/**
 * Inserts a top-level declaration beside another one of the same file, as one insertion that
 * moves no other text: after `anchor.after` (below a trailing comment on its last line), or
 * before `anchor.before` and the own-line comments directly above it. The new declaration keeps
 * one blank line to each side: an existing blank line stays the separator, a missing one is
 * written with it. The snippet is rendered as `appendDeclaration` renders it; after the last line
 * of a file the file keeps whether it ends with a line break. A neighbour on the anchor's own
 * line (`system a {} system c {}`) goes to a line of its own.
 */
export function insertDeclaration(anchor: DeclarationAnchor, snippet: Snippet): TextEdit[] {
  const node = "after" in anchor ? anchor.after : anchor.before;
  const source = sourceTextOf(node);
  const span = spanOf(node);
  const { eol } = source;
  const text = renderSnippet(snippet, { indent: "", unit: source.unit, eol });
  const own = eol.repeat(2) + text + eol.repeat(2);
  const isBlank = (line: number) =>
    source.text.slice(source.lineStart(line), source.lineEnd(line)).trim() === "";

  if ("after" in anchor) {
    if (source.restOfLine(span.end) === "code") {
      return [replace(source, span.end, source.skipSpaces(span.end), own)];
    }
    const line = source.lineAt(span.end);
    const at = source.nextLineStart(line);
    // The file's last line, without a line break after it.
    if (at === source.lineEnd(line)) return [insert(source, at, eol.repeat(2) + text)];
    const separated = at === source.text.length || isBlank(line + 1);
    return [insert(source, at, eol + text + eol + (separated ? "" : eol))];
  }

  const start = source.startsLine(span.start)
    ? source.leadingCommentsStart(span.start)
    : span.start;
  if (!source.startsLine(start)) {
    return [replace(source, source.skipSpacesBack(start), start, own)];
  }
  const line = source.lineAt(start);
  const separated = line === 0 || isBlank(line - 1);
  return [insert(source, source.lineStart(line), (separated ? "" : eol) + text + eol.repeat(2))];
}

/**
 * Appends an item to a comma-separated list (`uses`, `tags`, `reads`, …): after the last item,
 * with the separator written between the last two items (if it is a comma with spaces on one
 * line), else `, `.
 */
export function addListItem(statement: AstNode, property: string, itemText: string): TextEdit[] {
  const items = propertyNodes(statement, property);
  const last = items.at(-1);
  if (last === undefined) throw new Error(`${statement.$type} has no ${property} in the text`);
  const source = sourceTextOf(statement);
  return [insert(source, last.end, listSeparator(source, items) + itemText)];
}

/**
 * Replaces the items of a comma-separated list with `items` (their texts), editing only the
 * part that differs: the leading and trailing items whose text stays are left alone, with any
 * comments between them, and new items get the author's separator (as `addListItem`). No edit
 * for the same items. Throws for an empty `items` (remove the statement instead) or a node
 * without the property in the text.
 */
export function replaceListItems(
  statement: AstNode,
  property: string,
  items: readonly string[],
): TextEdit[] {
  const old = propertyNodes(statement, property);
  const [head] = old;
  if (head === undefined) throw new Error(`${statement.$type} has no ${property} in the text`);
  if (items.length === 0) throw new RangeError(`${statement.$type} needs at least one ${property}`);
  const source = sourceTextOf(statement);
  const separator = listSeparator(source, old);
  let prefix = 0;
  while (prefix < old.length && prefix < items.length && old[prefix]?.text === items[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < old.length - prefix &&
    suffix < items.length - prefix &&
    old[old.length - 1 - suffix]?.text === items[items.length - 1 - suffix]
  ) {
    suffix++;
  }
  const removed = old.slice(prefix, old.length - suffix);
  const added = items.slice(prefix, items.length - suffix).join(separator);
  const before = old[prefix - 1];
  const first = removed[0];
  const last = removed.at(-1);
  if (first === undefined || last === undefined) {
    if (added === "") return [];
    // Only new items: after the item in front of them, else in front of the first item.
    if (before !== undefined) return [insert(source, before.end, separator + added)];
    return [insert(source, head.offset, added + separator)];
  }
  const indices = removed.map((_, offset) => prefix + offset);
  if (added === "") {
    // Only removed items (others stay): as `removeListItems` removes them.
    return removeListItems(statement, property, indices);
  }
  if (source.commentsIn(first.offset, last.end).length === 0) {
    return [replace(source, first.offset, last.end, added)];
  }
  // Comments between the items stay: item by item, the separators and comments as written;
  // surplus old items go as `removeListItems` removes them, surplus new ones follow the last.
  const texts = items.slice(prefix, items.length - suffix);
  const paired = Math.min(removed.length, texts.length);
  const edits: TextEdit[] = [];
  for (let index = 0; index < paired; index++) {
    const node = removed[index] as CstNode;
    const text = texts[index] as string;
    if (node.text !== text) edits.push(replace(source, node.offset, node.end, text));
  }
  if (removed.length > paired) {
    edits.push(...removeListItems(statement, property, indices.slice(paired)));
  } else if (texts.length > paired) {
    const end = (removed[paired - 1] as CstNode).end;
    edits.push(insert(source, end, separator + texts.slice(paired).join(separator)));
  }
  return edits;
}

/**
 * Inserts `text` right after the value of a property (after its last item for a list), separated
 * by a space: an optional value such as a step's display name after its id (`step Task_A` becomes
 * `step Task_A "Angebot"`) or a `uses` purpose after its targets. Throws if the node has no such
 * property in the text; the caller checks that the optional value is missing.
 */
export function insertAfterValue(node: AstNode, property: string, text: string): TextEdit[] {
  const value = propertyNodes(node, property).at(-1);
  if (value === undefined) throw new Error(`${node.$type} has no ${property} in the text`);
  return [insert(sourceTextOf(node), value.end, ` ${text}`)];
}

/**
 * Removes the value of an optional property (a step's display name) with the spaces in front of
 * it. No edit if the property is not in the text.
 */
export function removeValue(node: AstNode, property: string): TextEdit[] {
  const value = propertyNodes(node, property)[0];
  if (value === undefined) return [];
  const source = sourceTextOf(node);
  return [replace(source, source.skipSpacesBack(value.offset), value.end, "")];
}

/** The texts of a property's values in source order (one per list item, as written). */
export function valueTexts(node: AstNode, property: string): string[] {
  return propertyNodes(node, property).map((value) => value.text);
}

/**
 * Removes the item at `index` from a comma-separated list with its separator; the only item
 * removes the whole statement (`removeNode`).
 */
export function removeListItem(statement: AstNode, property: string, index: number): TextEdit[] {
  return removeListItems(statement, property, [index]);
}

/**
 * Removes the items at `indices` from a comma-separated list with their separators, in one edit
 * per run of neighbouring items: a run after a staying item goes from that item's end to the
 * run's end, a run at the start goes up to the next staying item. Removing every item removes
 * the whole statement (`removeNode`). The ranges never overlap an edit of a staying item (they
 * touch at most).
 *
 * Comments in the removed text stay (`uses a, // note` then `b` on the next line: removing `b`
 * leaves `uses a // note`); only the items, their commas and the spaces around them go. A run
 * between two staying items whose text from the item before holds a comment takes the commas
 * behind its items instead, so a comment after the staying item keeps its place
 * (`a, // note` stays). A line comment still ends its line: code after it moves to the next line
 * with the comment's indentation.
 */
export function removeListItems(
  statement: AstNode,
  property: string,
  indices: Iterable<number>,
): TextEdit[] {
  const items = propertyNodes(statement, property);
  const removed = new Set(indices);
  for (const index of removed) {
    if (items[index] === undefined) {
      throw new RangeError(`${statement.$type} has no ${property} ${index}`);
    }
  }
  if (removed.size === 0) return [];
  if (removed.size === items.length) return removeNode(statement);
  const source = sourceTextOf(statement);
  const edits: TextEdit[] = [];
  let index = 0;
  while (index < items.length) {
    if (!removed.has(index)) {
      index++;
      continue;
    }
    let last = index;
    while (removed.has(last + 1)) last++;
    const before = items[index - 1];
    const first = items[index] as CstNode;
    const end = items[last] as CstNode;
    const after = items[last + 1];
    edits.push(
      before !== undefined &&
        (after === undefined || source.commentsIn(before.end, end.end).length === 0)
        ? removeKeepingComments(source, { start: before.end, end: end.end }, false)
        : removeKeepingComments(
            source,
            { start: first.offset, end: (after as CstNode).offset },
            true,
          ),
    );
    index = last + 1;
  }
  return edits;
}

/** The `{` and `}` of a node's own block, if it has one. */
export function bracesOf(node: AstNode): { open: CstNode; close: CstNode } | undefined {
  const cst = cstOf(node);
  const open = GrammarUtils.findNodeForKeyword(cst, "{");
  const close = GrammarUtils.findNodesForKeyword(cst, "}").at(-1);
  return open === undefined || close === undefined ? undefined : { open, close };
}

/** The syntax nodes of a property's values in source order (one per list item). */
function propertyNodes(node: AstNode, property: string): CstNode[] {
  return GrammarUtils.findNodesForProperty(cstOf(node), property);
}

/**
 * The separator a new list item gets: the one written between the last two items if it is a
 * comma with spaces on one line, else `, `.
 */
function listSeparator(source: SourceText, items: readonly CstNode[]): string {
  const last = items.at(-1);
  const previous = items.at(-2);
  const gap =
    previous === undefined || last === undefined
      ? ""
      : source.text.slice(previous.end, last.offset);
  return /^[ \t]*,[ \t]*$/.test(gap) ? gap : ", ";
}

/** The indentation of the reference child, or of the first child on its own line. */
function childIndentation(
  source: SourceText,
  children: readonly AstNode[],
  reference: AstNode | undefined,
): string | undefined {
  const candidates = reference === undefined ? children : [reference, ...children];
  for (const child of candidates) {
    const { start } = spanOf(child);
    if (source.startsLine(start)) return source.indentationAt(start);
  }
  return undefined;
}

/**
 * The edit that removes `span` (list items with their commas) but keeps the comments in it, in
 * order, each with the space or line break written before it (a space where nothing separates it
 * from the code before). Without comments the span simply goes. `staying` says a staying item
 * follows the span (it ends at that item); then the last comment keeps what followed it, so the
 * item does not end up inside a line comment. Else code after the span on its line moves below a
 * line comment that ends the kept text.
 */
function removeKeepingComments(source: SourceText, span: Span, staying: boolean): TextEdit {
  const comments = source.commentsIn(span.start, span.end);
  if (comments.length === 0) return replace(source, span.start, span.end, "");
  const text = source.text;
  const lineBreak = /\r\n|\n|\r/;
  const spaceBefore = (comment: CommentSpan) =>
    text.slice(Math.max(span.start, source.skipWhitespaceBack(comment.start)), comment.start);
  const spaceAfter = (comment: CommentSpan) =>
    text.slice(comment.end, Math.min(span.end, source.skipWhitespace(comment.end)));
  let start = span.start;
  let end = span.end;
  let kept = "";
  comments.forEach((comment, position) => {
    const space = spaceBefore(comment);
    const previous = comments[position - 1];
    if (previous === undefined) {
      if (lineBreak.test(space)) {
        // An own-line comment: the spaces in front of the span would end the line before it.
        start = source.skipSpacesBack(span.start);
        kept += space;
      } else if (!/\s/.test(text[span.start - 1] ?? "")) {
        kept += space === "" ? " " : space;
      }
    } else if (lineBreak.test(space) || !source.isLineComment(previous)) {
      kept += space === "" ? " " : space;
    } else {
      kept += spaceAfter(previous);
    }
    kept += text.slice(comment.start, comment.end);
  });
  const lastComment = comments.at(-1) as CommentSpan;
  if (staying) {
    kept += spaceAfter(lastComment) || " ";
  } else if (source.isLineComment(lastComment) && source.restOfLine(span.end) !== "blank") {
    kept += spaceAfter(lastComment);
    end = source.skipSpaces(span.end);
  }
  return replace(source, start, end, kept);
}

/** Removes lines `first` to `last` with one adjacent blank line (`RemoveOptions.blankLines`). */
function collapsedLines(source: SourceText, first: number, last: number): Span {
  const content = (line: number) =>
    line < 0 || line >= source.lineCount
      ? undefined
      : source.text.slice(source.lineStart(line), source.lineEnd(line)).trim();
  const above = content(first - 1);
  const below = content(last + 1);
  // The last line of a text that ends with a line break is empty: it is the end, not a line.
  const belowIsEnd = below === undefined || (below === "" && last + 2 >= source.lineCount);
  let start = source.lineStart(first);
  let end = source.nextLineStart(last);
  if (above === "" && (belowIsEnd || below === "" || below?.startsWith("}") === true)) {
    start = source.lineStart(first - 1);
  } else if (!belowIsEnd && below === "" && (above === undefined || above.endsWith("{"))) {
    end = source.nextLineStart(last + 1);
  }
  return { start, end };
}

function insert(source: SourceText, offset: number, newText: string): TextEdit {
  return replace(source, offset, offset, newText);
}

function replace(source: SourceText, start: number, end: number, newText: string): TextEdit {
  return { range: source.rangeOf(start, end), newText };
}
