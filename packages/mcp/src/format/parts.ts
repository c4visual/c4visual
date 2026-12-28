import { McpToolError } from "../errors";

/** The most characters of a text in one answer; a longer one comes in parts, cut at the end of a line. */
export const PART_LENGTH = 20_000;

/** The part of `text` a cursor names. It holds the text's content id, so parts of two versions are never put together. */
export function partOf(text: string, content: string, cursor: string | undefined) {
  const id = content.slice(0, 12);
  const start = cursor === undefined ? 0 : offsetOf(cursor, id, text.length);
  const end = endOfPart(text, start);
  return {
    length: text.length,
    text: text.slice(start, end),
    ...(end < text.length ? { nextCursor: `${id}.${end}` } : {}),
  };
}

/** The place in what has `length` parts that a cursor `<id>.<place>` names. */
export function offsetOf(cursor: string, id: string, length: number): number {
  const [of, offset = "", ...more] = cursor.split(".");
  const start = /^[1-9][0-9]{0,8}$/.test(offset) ? Number(offset) : length;
  if (of !== id || more.length > 0 || start >= length) {
    throw new McpToolError("invalid_cursor", { key: "invalidCursorDocument" });
  }
  return start;
}

/** After the last line that fits, or inside a line longer than half a part, never inside a character. */
function endOfPart(text: string, start: number): number {
  const most = start + PART_LENGTH;
  if (most >= text.length) return text.length;
  const line = text.lastIndexOf("\n", most - 1) + 1;
  if (line > start + PART_LENGTH / 2) return line;
  const before = text.charCodeAt(most - 1);
  return before >= 0xd800 && before <= 0xdbff ? most - 1 : most;
}
