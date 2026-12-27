// Random texts of everything a document can hold (#568), the same ones each time.

const HASH = "0123456789abcdef".repeat(4);

/** Gives another text with each call. */
export function randomMarkdown(start: number): () => string {
  // A generator of its own, so that a failure names a text that fails again.
  let seed = start;
  const next = (below: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * below);
  };
  const pick = <T>(all: readonly T[]): T => all[next(all.length)] as T;
  const words = [
    "Bestellung",
    "a",
    "*",
    "**",
    "_x_",
    "#",
    "1.",
    "-",
    "|",
    "`",
    "[",
    "](",
    "!",
    "<b>",
    "&amp;",
    "\\",
    "„x“",
    "100 %",
    "+",
    "~",
    ":",
    ">",
    "=",
    "---",
  ];
  const inline = (depth: number): string => {
    const parts = Array.from({ length: 1 + next(4) }, () => {
      const kind = depth > 2 ? 0 : next(9);
      if (kind === 1) return `**${inline(depth + 1)}**`;
      if (kind === 2) return `*${inline(depth + 1)}*`;
      if (kind === 3) return `[${inline(depth + 1)}](https://example.com/a_b?c=${next(9)})`;
      if (kind === 4) return `![${pick(words)} Bild](picture:${HASH})`;
      if (kind === 5) return `\`${pick(["x", "a|b", "a`b", " "])}\``;
      if (kind === 6) return `${pick(words)}\\\n${pick(words)}`;
      if (kind === 7) return `${pick(words)}\n${pick(words)}`;
      return pick(words);
    });
    return parts.join(pick([" ", "", " "]));
  };
  const indented = (text: string, by: string) => text.replace(/\n(?=[^\n])/g, `\n${by}`);
  const block = (depth: number): string => {
    const kind = depth > 2 ? next(3) : next(9);
    const line = () => inline(0).replaceAll("\n", " ");
    if (kind === 0) return `${"#".repeat(1 + next(6))} ${line()}`;
    if (kind === 3 || kind === 4) {
      const gap = pick(["\n", "\n\n"]);
      const start = next(3) * 4;
      return Array.from({ length: 1 + next(3) }, (_, at) => {
        const mark = kind === 3 ? pick(["-", "- [ ]", "- [x]"]) : `${start + at}.`;
        return `${mark} ${indented(blocks(depth + 1, gap), " ".repeat(kind === 3 ? 2 : `${start + at}. `.length))}`;
      }).join(gap);
    }
    if (kind === 5) return blocks(depth + 1, "\n\n").replace(/^/gm, "> ");
    if (kind === 6) {
      const row = () => `| ${line()} | ${line()} |`;
      return [
        row(),
        pick(["|---|---|", "|:-:|--:|"]),
        ...Array.from({ length: next(3) }, row),
      ].join("\n");
    }
    if (kind === 7)
      return `\`\`\`${pick(["", "sql", "js x=1"])}\n${pick(["a\n  b", "", "``` "])}\n\`\`\``;
    if (kind === 8) return `${line()}\n${pick(["===", "---"])}`;
    return inline(0);
  };
  const blocks = (depth: number, gap: string): string =>
    Array.from({ length: 1 + next(depth === 0 ? 5 : 2) }, () => block(depth)).join(gap);
  return () => blocks(0, "\n\n");
}
