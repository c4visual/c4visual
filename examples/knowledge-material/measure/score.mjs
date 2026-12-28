// Compares what a reader got out of a PDF file with expected.mjs. The rules stood before the first run; the
// count of the places of a code came after a review, because one whole code hid the broken ones:
//
//   codes      every place counts where a code stands in the original: it has to stand in the text as often,
//              each time whole and on one line
//   order      the share of the texts that stand in the order a person reads them
//   headings   a line with # that is one of the headings; `wrong` counts lines with # that are none
//   rows       a row of a table counts when one row of a Markdown table holds all its cells, in order
//   usable     at least 80 % of the headings, at most one wrong heading for each five right ones (one is
//              always allowed), and at least 80 % of the rows

const clean = (text) =>
  text
    .replace(/<br\s*\/?>/g, " ")
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>&~$])/g, "$1")
    .replace(/<\/?(?:b|i|u|code|sup|sub|em|strong|mark)>/g, "")
    .replace(/\*\*|`/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .replace(/[ \t\u00a0\n]+/g, " ")
    .trim();
const bare = (text) =>
  clean(text)
    .replace(/^\*+|\*+$|(?<=\s)\*+|\*+(?=\s)/g, "")
    .trim();

/** The longest run of rising numbers: how many of the texts stand in the right order. */
function rising(numbers) {
  const best = [];
  for (const [index, number] of numbers.entries())
    best.push(
      1 + Math.max(0, ...numbers.slice(0, index).map((one, at) => (one < number ? best[at] : 0))),
    );
  return Math.max(0, ...best);
}

export function score(pages, expected) {
  const markdown = pages.join("\n\n");
  const lines = markdown.split("\n");
  const text = clean(markdown);
  const headings = lines
    .filter((line) => /^#{1,6} /.test(line))
    .map((line) => bare(line.replace(/^#+ /, "")));
  const cells = lines
    .filter((line) => /^\s*\|.*\|\s*$/.test(line) && !/^[\s|:-]+$/.test(line))
    .map((line) =>
      line
        .trim()
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map(bare)
        .filter((cell) => cell !== ""),
    );
  const holds = (row) =>
    cells.some((one) => {
      let at = 0;
      for (const cell of one) if (at < row.length && cell === row[at]) at++;
      return at === row.length;
    });
  const found = expected.headings.filter((heading) => headings.includes(heading));
  const wrong = headings.filter((heading) => !expected.headings.includes(heading));
  const rows = expected.rows.filter(holds);
  const whole = lines.map(clean);
  const times = (code) => {
    const wanted = expected.times?.[code] ?? 1;
    const there = whole.reduce((sum, line) => sum + line.split(code).length - 1, 0);
    return [Math.min(there, wanted), wanted];
  };
  const codes = expected.codes.map((code) => [code, ...times(code)]);
  const total = (at) => codes.reduce((sum, one) => sum + one[at], 0);
  const places = expected.order.map((one) => text.indexOf(one)).filter((at) => at >= 0);
  const enough = (part, whole) => part >= 0.8 * whole;
  return {
    codes: [total(1), total(2)],
    brokenCodes: codes.filter((one) => one[1] < one[2]).map(([code]) => code),
    order: [rising(places), expected.order.length],
    headings: [found.length, expected.headings.length],
    wrongHeadings: wrong,
    missingHeadings: expected.headings.filter((heading) => !headings.includes(heading)),
    rows: [rows.length, expected.rows.length],
    missingRows: expected.rows.filter((row) => !holds(row)).slice(0, 5),
    hiddenShown: (expected.hidden ?? []).filter((one) => text.includes(one)),
    usable:
      enough(found.length, expected.headings.length) &&
      wrong.length <= Math.max(1, found.length / 5) &&
      enough(rows.length, expected.rows.length),
  };
}
