// The line endings of a file `import --apply` rewrites. The planner works on LF text (as
// `FolderWorkspace` reads a file); the write gives every line back the terminator it had on disk.

const CRLF = "\r\n";
const LF = "\n";

/** Above this many cells the middle of a mixed file is not aligned line by line. */
const MAX_CELLS = 4_000_000;

/**
 * `planned` (LF) with the line endings of `original`, the file's text as it is on disk:
 *
 * - a file without CRLF stays LF, a file without a bare LF becomes CRLF throughout;
 * - in a file that mixes both, every line the plan kept has its own terminator again (the lines
 *   are aligned by a line diff of the original, read as LF, and the planned text), and a new or
 *   changed line takes the ending most lines of the file have, LF on a tie.
 */
export function withLineEndings(planned: string, original: string): string {
  if (!original.includes(CRLF)) return planned;
  const before = original.split(LF);
  const terminators = before.slice(0, -1).map((line) => (line.endsWith("\r") ? CRLF : LF));
  const crlfCount = terminators.filter((terminator) => terminator === CRLF).length;
  if (crlfCount === terminators.length) return planned.replaceAll(LF, CRLF);
  const fallback = crlfCount > terminators.length - crlfCount ? CRLF : LF;

  // The original's lines as the planner saw them: a CRLF read as LF.
  const old = before.map((line, index) => (terminators[index] === CRLF ? line.slice(0, -1) : line));
  const lines = planned.split(LF);
  const source = alignLines(old, lines);
  let text = "";
  for (const [index, line] of lines.entries()) {
    text += line;
    if (index === lines.length - 1) break;
    const from = source[index];
    // A kept line that was the original's last one had no terminator there.
    text += (from === undefined ? undefined : terminators[from]) ?? fallback;
  }
  return text;
}

/**
 * For each line of `now` the index of the line of `old` it is, `undefined` for a new or changed
 * one: the common start and end, and between them a longest common subsequence.
 */
function alignLines(old: readonly string[], now: readonly string[]): (number | undefined)[] {
  const source = new Array<number | undefined>(now.length).fill(undefined);
  let start = 0;
  while (start < old.length && start < now.length && old[start] === now[start]) {
    source[start] = start;
    start += 1;
  }
  let oldEnd = old.length;
  let nowEnd = now.length;
  while (oldEnd > start && nowEnd > start && old[oldEnd - 1] === now[nowEnd - 1]) {
    oldEnd -= 1;
    nowEnd -= 1;
    source[nowEnd] = oldEnd;
  }
  const rows = oldEnd - start;
  const columns = nowEnd - start;
  if (rows === 0 || columns === 0 || rows * columns > MAX_CELLS) return source;

  // lengths[i * width + j]: the longest common subsequence of old[start + i ..] and now[start + j ..].
  const width = columns + 1;
  const lengths = new Uint32Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = columns - 1; j >= 0; j -= 1) {
      lengths[i * width + j] =
        old[start + i] === now[start + j]
          ? (lengths[(i + 1) * width + j + 1] as number) + 1
          : Math.max(lengths[(i + 1) * width + j] as number, lengths[i * width + j + 1] as number);
    }
  }
  let i = 0;
  let j = 0;
  while (i < rows && j < columns) {
    if (old[start + i] === now[start + j]) {
      source[start + j] = start + i;
      i += 1;
      j += 1;
    } else if ((lengths[(i + 1) * width + j] as number) >= (lengths[i * width + j + 1] as number)) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return source;
}
