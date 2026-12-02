import type { ReactNode } from "react";

/**
 * The assistant's Markdown as React elements: a small subset, never HTML. Paragraphs and line
 * breaks, `**bold**`, `*italic*`, `` `code` ``, bullet and numbered lists, headings as bold
 * paragraphs and fenced code blocks. Everything else, raw HTML and images included, stays literal
 * text: no string reaches the DOM as markup, so text the model was steered into writing cannot
 * add elements, scripts or styles. A link `[label](https://…)` shows as its label with the address
 * beside it, not as a clickable anchor: the model's text can be steered by pasted notes, and a
 * label that hides its target is the usual phishing shape. Participant text stays plain.
 */
export function AssistantMarkdown({
  text,
  className = "text-sm leading-6",
}: {
  readonly text: string;
  /** The text size and line height of the surrounding conversation. */
  readonly className?: string;
}) {
  return <div className={`space-y-2 break-words ${className}`}>{markdownBlocks(text)}</div>;
}

type Block =
  | { readonly kind: "paragraph"; readonly lines: string[] }
  | { readonly kind: "heading"; readonly text: string }
  | { readonly kind: "code"; readonly lines: string[] }
  | {
      readonly kind: "list";
      readonly ordered: boolean;
      readonly start: number;
      readonly items: string[];
    };

const BULLET = /^\s{0,3}[-*+]\s+(.*)$/;
const NUMBERED = /^\s{0,3}(\d{1,9})[.)]\s+(.*)$/;
/** Only the heading's opening; its text and closing hashes are cut with string operations. */
const HEADING = /^\s{0,3}#{1,6}\s/;
const FENCE = /^\s{0,3}(```|~~~)/;

/** Lines into blocks; a list item's indented continuation lines join the item. */
export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let current: Block | null = null;
  const close = () => {
    if (current !== null) blocks.push(current);
    current = null;
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    const fence = FENCE.exec(line);
    if (fence) {
      close();
      const marker = fence[1] ?? "```";
      const code: string[] = [];
      index++;
      while (index < lines.length && !(lines[index] ?? "").trimStart().startsWith(marker)) {
        code.push(lines[index] ?? "");
        index++;
      }
      blocks.push({ kind: "code", lines: code });
      continue;
    }
    if (!line.trim()) {
      close();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      close();
      blocks.push({ kind: "heading", text: headingText(line.slice(heading[0].length)) });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const open = current as Block | null;
    if (bullet || numbered) {
      const ordered = numbered !== null;
      const item = (bullet ? bullet[1] : numbered?.[2]) ?? "";
      if (open?.kind === "list" && open.ordered === ordered) open.items.push(item);
      else {
        close();
        current = { kind: "list", ordered, start: Number(numbered?.[1] ?? 1), items: [item] };
      }
      continue;
    }
    if (open?.kind === "list" && /^\s+/.test(line)) {
      const last = open.items.length - 1;
      open.items[last] = `${open.items[last] ?? ""}\n${line.trim()}`;
      continue;
    }
    if (open?.kind === "paragraph") open.lines.push(line);
    else {
      close();
      current = { kind: "paragraph", lines: [line] };
    }
  }
  close();
  return blocks;
}

/**
 * A heading's text without its optional closing sequence: a run of `#` at the end that stands
 * alone or after a space (`## C#` keeps its hash). String operations, linear in the line: a
 * backtracking pattern over the spaces around the closing hashes is cubic in a long run of them.
 */
function headingText(rest: string): string {
  const text = rest.trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  if (end === text.length) return text;
  if (end === 0) return "";
  return SPACE.test(text[end - 1] ?? "") ? text.slice(0, end).trimEnd() : text;
}

function markdownBlocks(text: string): ReactNode[] {
  return parseBlocks(text).map((block, index) => {
    const key = `${block.kind}-${index}`;
    switch (block.kind) {
      case "heading":
        return (
          <p key={key}>
            <strong>{inlineMarkdown(block.text)}</strong>
          </p>
        );
      case "code":
        return (
          <pre
            key={key}
            className="overflow-x-auto overflow-y-hidden whitespace-pre-wrap rounded-lg bg-surface-subtle p-3 font-mono text-xs"
          >
            <code>{block.lines.join("\n")}</code>
          </pre>
        );
      case "list": {
        // Keys by position: the items of one immutable text never reorder.
        const items: ReactNode[] = [];
        for (const [position, item] of block.items.entries())
          items.push(<li key={`item-${position}`}>{withBreaks(item)}</li>);
        return block.ordered ? (
          <ol
            key={key}
            start={block.start === 1 ? undefined : block.start}
            className="list-decimal space-y-1 pl-6"
          >
            {items}
          </ol>
        ) : (
          <ul key={key} className="list-disc space-y-1 pl-6">
            {items}
          </ul>
        );
      }
      default:
        return <p key={key}>{withBreaks(block.lines.join("\n"))}</p>;
    }
  });
}

/** Lines with `<br>` between them; keys by position, the lines of one text never reorder. */
function withBreaks(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  for (const [position, line] of text.split("\n").entries()) {
    if (position > 0) out.push(<br key={`break-${position}`} />);
    out.push(<span key={`line-${position}`}>{inlineMarkdown(line)}</span>);
  }
  return out;
}

const LINK = /^\[([^\]\n]{1,500})\]\(([^()\s]{1,2000})\)/;
/** A `_` opens or closes emphasis only beside a space or punctuation: `role_einkauf` stays. */
const WORD = /[\p{L}\p{N}]/u;
const SPACE = /\s/;

/** Inline spans: code, strong, emphasis and links; an unclosed marker stays literal text. */
export function inlineMarkdown(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let plain = "";
  const flush = () => {
    if (plain) out.push(plain);
    plain = "";
  };
  // The closing marker found from each candidate position, per marker: a search that reaches a
  // candidate an earlier search already passed takes its result, so many unclosed markers cost
  // one scan of the text, not one scan per marker.
  const closings = new Map<string, number>();
  const closingOf = (marker: string, from: number): number => {
    const char = marker[0] ?? "";
    const double = marker.length === 2;
    const passed: number[] = [];
    let end = text.indexOf(marker, from);
    let found = -1;
    while (end !== -1) {
      const known = closings.get(`${marker}@${end}`);
      if (known !== undefined) {
        found = known;
        break;
      }
      passed.push(end);
      const closes =
        !SPACE.test(text[end - 1] ?? "") &&
        (char === "*" || !WORD.test(text[end + marker.length] ?? "")) &&
        // A `**` is not the end of a single-`*` span.
        (double || text[end + 1] !== char);
      if (closes) {
        found = end;
        break;
      }
      end = text.indexOf(marker, end + (double ? 1 : 2));
    }
    for (const candidate of passed) closings.set(`${marker}@${candidate}`, found);
    return found;
  };
  let index = 0;
  while (index < text.length) {
    const char = text[index] ?? "";
    if (char === "`") {
      const end = text.indexOf("`", index + 1);
      if (end > index + 1) {
        flush();
        out.push(
          <code key={out.length} className="rounded bg-surface-subtle px-1 font-mono text-[0.92em]">
            {text.slice(index + 1, end)}
          </code>,
        );
        index = end + 1;
        continue;
      }
    }
    if (char === "[") {
      const link = LINK.exec(text.slice(index));
      if (link) {
        flush();
        const label = link[1] ?? "";
        const target = link[2] ?? "";
        out.push(
          <span key={out.length}>
            {inlineMarkdown(label)}
            {/^https?:\/\//i.test(target) && target !== label ? ` (${target})` : ""}
          </span>,
        );
        index += link[0].length;
        continue;
      }
    }
    if (char === "*" || char === "_") {
      const double = text[index + 1] === char;
      const marker = double ? char + char : char;
      const first = text[index + marker.length];
      const opens =
        first !== undefined &&
        !SPACE.test(first) &&
        (char === "*" || !WORD.test(text[index - 1] ?? ""));
      if (opens) {
        const end = closingOf(marker, index + marker.length);
        if (end > index + marker.length) {
          flush();
          const inner = inlineMarkdown(text.slice(index + marker.length, end));
          out.push(
            double ? <strong key={out.length}>{inner}</strong> : <em key={out.length}>{inner}</em>,
          );
          index = end + marker.length;
          continue;
        }
      }
      // An unmatched `**` stays literal as a whole: its second star opens nothing either.
      if (double) {
        plain += marker;
        index += 2;
        continue;
      }
    }
    plain += char;
    index++;
  }
  flush();
  return out;
}
