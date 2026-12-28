// Text with positions, as unpdf gives it, turned into Markdown: words to lines, columns in reading
// order, headings by their size, tables by cells that begin below each other. A trial for the
// measurement of #658, no product code: it shows how far positions alone lead.

/** The pieces of one page: runs of words on one line without a wide gap, from top to bottom. */
function pieces(items) {
  const words = items
    .filter((item) => item.str.trim() !== "" && item.fontSize > 0)
    .map((item) => ({
      text: item.str,
      x: item.x,
      end: item.x + item.width,
      y: item.y,
      size: item.fontSize,
      bold: item.bold === true,
    }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const word of words) {
    const row = rows.findLast((one) => Math.abs(one.y - word.y) < 0.35 * word.size);
    if (row) row.words.push(word);
    else rows.push({ y: word.y, words: [word] });
  }
  return rows.flatMap(({ y, words: found }) => {
    const line = [];
    for (const word of found.sort((a, b) => a.x - b.x)) {
      const last = line.at(-1);
      const gap = last ? word.x - last.end : 0;
      if (last && gap < 0.95 * Math.max(last.size, word.size)) {
        // A gap wider than a space may be the narrow gap between two cells: a table decides.
        if (gap > 0.42 * word.size) last.breaks.push({ ...word, breaks: [], at: last.text.length });
        const space = gap > 0.12 * word.size && !/\s$/.test(last.text) && !/^\s/.test(word.text);
        last.text += (space ? " " : "") + word.text;
        last.end = Math.max(last.end, word.end);
        last.size = Math.max(last.size, word.size);
        last.bold = last.bold && word.bold;
      } else line.push({ ...word, y, breaks: [] });
    }
    return line.map((piece) => ({ ...piece, text: piece.text.replace(/\s+/g, " ").trim() }));
  });
}

const linesOf = (parts) => {
  const lines = [];
  for (const part of parts) {
    const last = lines.at(-1);
    if (last && Math.abs(last[0].y - part.y) < 0.35 * part.size) last.push(part);
    else lines.push([part]);
  }
  return lines;
};

/**
 * Where two columns of running text part, or `undefined`: a strip that nearly every line leaves empty,
 * and on one side at least whole lines of text, one piece each. The rows of a table have several.
 */
function gutter(parts, width) {
  const prose = (side, other) => {
    const lines = linesOf(side);
    // Beside the last column of a table stand the other cells of its rows, not another text.
    const rows = linesOf(other).filter((line) => line.length > 1);
    const beside = lines.filter(([part]) => rows.some(([one]) => Math.abs(one.y - part.y) < 2));
    if (beside.length > 0.4 * lines.length) return false;
    const from = Math.min(...side.map((part) => part.x));
    const to = Math.max(...side.map((part) => part.end));
    const single = lines.filter((line) => line.length === 1);
    const full = single.filter(([part]) => part.end - part.x > 0.72 * (to - from));
    const long = single.filter(([part]) => part.text.length > 24);
    return (
      single.length > 0.8 * lines.length && full.length > 2 && long.length > 0.5 * lines.length
    );
  };
  let best;
  let fewest = 0.15 * parts.length;
  for (let x = width * 0.36; x < width * 0.64; x += 2) {
    const crossing = parts.filter((part) => part.x < x - 3 && part.end > x + 3).length;
    if (crossing > fewest || (crossing === fewest && best !== undefined)) continue;
    const left = parts.filter((part) => part.end <= x + 3);
    const right = parts.filter((part) => part.x >= x - 3 && part.end > x + 3);
    if (left.length > 5 && right.length > 5 && (prose(left, right) || prose(right, left))) {
      best = x;
      fewest = crossing;
    }
  }
  return best;
}

/** Joins two lines of a text; a code or word cut after a hyphen becomes whole again. */
function join(before, after) {
  if (before === "") return after;
  if (/[\p{L}\d]-$/u.test(before)) {
    // „MES-“ + „305“, "GM-" + "080": the hyphen belongs to the name. "con-" + "verted": it does not.
    if (/^[\d\p{Lu}]/u.test(after)) return before + after;
    if (/\p{Ll}-$/u.test(before) && /^\p{Ll}/u.test(after)) return before.slice(0, -1) + after;
  }
  return `${before} ${after}`;
}

/** Cuts a piece where a narrow gap ends exactly at the beginning of a column of other lines. */
function cut(line, starts) {
  return line.flatMap((part) => {
    const parts = [];
    let from = 0;
    let x = part.x;
    for (const gap of part.breaks) {
      if (!starts.some((one) => Math.abs(one - gap.x) < 2)) continue;
      parts.push({ ...part, x, text: part.text.slice(from, gap.at).trim() });
      from = gap.at;
      x = gap.x;
    }
    return [...parts, { ...part, x, text: part.text.slice(from).trim() }];
  });
}

function table(uncut) {
  const lines = uncut.map((line, index) =>
    cut(
      line,
      uncut.flatMap((other, at) => (at === index ? [] : other.map((part) => part.x))),
    ),
  );
  const starts = [];
  for (const part of lines.flat()) {
    const near = starts.find((one) => Math.abs(one.x - part.x) < 6);
    if (near) near.count++;
    else starts.push({ x: part.x, count: 1 });
  }
  const columns = starts
    .filter((one) => one.count > 1 || lines[0].some((part) => Math.abs(part.x - one.x) < 6))
    .sort((a, b) => a.x - b.x)
    .map((one) => one.x);
  // Lines of one cell stand closer than two rows, where a table has cells of several lines at all.
  const gaps = lines.slice(1).map((line, index) => lines[index][0].y - line[0].y);
  const small = Math.min(...gaps);
  const mixed = gaps.some((gap) => gap > 1.22 * small);
  const rows = [];
  for (const [index, line] of lines.entries()) {
    const first = line.some((part) => Math.abs(part.x - columns[0]) < 6);
    const goesOn =
      index > 0 &&
      (mixed ? gaps[index - 1] < 1.22 * small : !first && line.length * 2 < columns.length);
    if (!goesOn) rows.push(columns.map(() => ""));
    for (const part of line) {
      const at = Math.max(
        columns.findLastIndex((x) => x <= part.x + 6),
        0,
      );
      rows.at(-1)[at] = join(rows.at(-1)[at], part.text);
    }
  }
  const cells = (row) => `| ${row.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`;
  return [cells(rows[0]), `|${"---|".repeat(columns.length)}`, ...rows.slice(1).map(cells)].join(
    "\n",
  );
}

function flow(parts, body, sizes) {
  const out = [];
  const lines = linesOf(parts);
  let text = "";
  let last;
  const flush = () => {
    if (text !== "") out.push(text);
    text = "";
  };
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at];
    // A table: two lines or more with several cells, and lines between them that go on in a cell.
    let end = at;
    let many = 0;
    for (; end < lines.length; end++) {
      const one = lines[end];
      const gap = end > at ? lines[end - 1][0].y - one[0].y : 0;
      if (gap > 3.4 * body) break;
      if (one.length > 1) many++;
      else if (many === 0 || gap > 1.6 * one[0].size || one[0].size > body * 1.1) break;
      else if (!lines[at].some((part) => Math.abs(part.x - one[0].x) < 6)) break;
    }
    if (many > 1) {
      flush();
      out.push(table(lines.slice(at, end)));
      at = end - 1;
      last = undefined;
      continue;
    }
    const whole = line.map((part) => part.text).join(" ");
    const size = Math.max(...line.map((part) => part.size));
    const big = size > body * 1.12 && whole.length < 120;
    const alone = !last || last - line[0].y > 1.3 * size;
    if (
      big ||
      (alone && line.every((part) => part.bold) && whole.length < 80 && !/[.:,]$/.test(whole))
    ) {
      flush();
      const level = big ? Math.min(sizes.findIndex((one) => size > one - 0.4) + 1 || 4, 4) : 4;
      out.push(`${"#".repeat(level)} ${whole}`);
      last = undefined;
      continue;
    }
    const item =
      /^(?:[•–-]|\d{1,2}[.)])\s/.test(whole) || /^(?:[•–-]|\d{1,2}[.)])$/.test(line[0].text);
    if (item || !last || last - line[0].y > 1.75 * size) flush();
    text = join(text, whole);
    last = line[0].y;
  }
  flush();
  return out;
}

/** `pages`: the items of each page, its width and height. Answers the Markdown of each page. */
export function markdownOf(pages) {
  const parts = pages.map((page) => pieces(page.items));
  const letters = new Map();
  for (const part of parts.flat()) {
    const size = Math.round(part.size * 2) / 2;
    letters.set(size, (letters.get(size) ?? 0) + part.text.length);
  }
  const body = [...letters].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
  const sizes = [...letters.keys()].filter((size) => size > body * 1.12).sort((a, b) => b - a);

  // What stands at the same height on most pages, numbers aside, is a running header or footer.
  const running = new Map();
  const key = (part) => `${Math.round(part.y / 3)} ${part.text.replace(/\d+/g, "#")}`;
  for (const page of parts)
    for (const one of new Set(page.map(key))) running.set(one, (running.get(one) ?? 0) + 1);
  const isRunning = (part, { height }) =>
    pages.length > 2 &&
    (part.y > height * 0.92 || part.y < height * 0.08) &&
    running.get(key(part)) > pages.length * 0.5;

  return parts.map((page, index) => {
    const rest = page.filter((part) => !isRunning(part, pages[index]));
    const middle = gutter(rest, pages[index].width);
    if (middle === undefined) return flow(rest, body, sizes).join("\n\n");
    // What goes across the middle (a title) comes where it stands: above the columns, or below them.
    const across = rest.filter((part) => part.x < middle - 3 && part.end > middle + 3);
    const sides = rest.filter((part) => !across.includes(part));
    const top = Math.max(...sides.map((part) => part.y));
    return [
      across.filter((part) => part.y >= top),
      sides.filter((part) => part.x < middle - 3),
      sides.filter((part) => part.x >= middle - 3),
      across.filter((part) => part.y < top),
    ]
      .flatMap((group) => flow(group, body, sizes))
      .join("\n\n");
  });
}
