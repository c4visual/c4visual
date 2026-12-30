import { deflateSync } from "node:zlib";
import { expect, test } from "vitest";
import { PdfRefused } from "../src/pdf/index";
import { isInside, shapeOf } from "../src/pdf/shape";
import { line, pdfFile } from "./pdf-fixtures";
import { gaps, readAll } from "./pdf-reading";

// Pages the file names and does not have, and sheets and tables that no page shows as a whole.

const page = (number: number) => ({ draw: line(`Seite ${number}`) });
const FILE = Buffer.from(pdfFile([1, 2, 3, 4].map(page))).toString("latin1");
const KIDS = "/Kids [5 0 R 7 0 R 9 0 R 11 0 R]";

/** What came out of each page; `null`: the file does not have it. */
const pagesOf = async (file: string) =>
  (await readAll(new Uint8Array(Buffer.from(file, "latin1")))).pages.map(
    ({ number, text, lost }) => {
      if (lost["page-missing"] === undefined) return `${number} ${text}`;
      expect({ text, lost }).toEqual({ text: "", lost: { "page-missing": 1 } });
      return null;
    },
  );

/** The same pages with their objects packed into a stream, as Word writes them. */
function packed(kids: string): string {
  const objects = new Map([
    [1, "<< /Type /Catalog /Pages 2 0 R >>"],
    [2, `<< /Type /Pages /Count 3 /Kids [${kids}] >>`],
    [3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"],
    ...[5, 7, 9].map(
      (number) =>
        [
          number,
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents ${number + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
        ] as const,
    ),
  ]);
  let file = "%PDF-1.7\n";
  const places = new Map<number, number>();
  const add = (number: number, entries: string, data: string) => {
    places.set(number, file.length);
    file += `${number} 0 obj\n<< ${entries} /Length ${data.length} >>\nstream\n${data}\nendstream\nendobj\n`;
  };
  for (const at of [1, 2, 3]) add(4 + 2 * at, "", line(`Seite ${at}`));
  let [head, body] = ["", ""];
  for (const [number, text] of objects) {
    head += `${number} ${body.length} `;
    body += `${text}\n`;
  }
  const zip = (data: Buffer) => deflateSync(data).toString("latin1");
  add(
    11,
    `/Type /ObjStm /N ${objects.size} /First ${head.length} /Filter /FlateDecode`,
    zip(Buffer.from(head + body, "latin1")),
  );
  const order = [...objects.keys()];
  const rows = Array.from({ length: 13 }, (_, number) => {
    const place = number === 12 ? file.length : (places.get(number) ?? 0);
    if (order.includes(number)) return [2, 0, 0, 11, order.indexOf(number)];
    return place === 0 ? [0, 0, 0, 0, 0] : [1, place >> 16, (place >> 8) & 255, place & 255, 0];
  });
  const start = file.length;
  add(
    12,
    "/Type /XRef /Size 13 /W [1 3 1] /Root 1 0 R /Filter /FlateDecode",
    zip(Buffer.from(rows.flat())),
  );
  return `${file}startxref\n${start}\n%%EOF\n`;
}

test.each([
  [
    "one in the middle",
    "/Kids [5 0 R 77 0 R 9 0 R 11 0 R]",
    ["1 Seite 1", null, "3 Seite 3", "4 Seite 4"],
  ],
  [
    "the first one",
    "/Kids [77 0 R 7 0 R 9 0 R 11 0 R]",
    [null, "2 Seite 2", "3 Seite 3", "4 Seite 4"],
  ],
  [
    "the last one",
    "/Kids [5 0 R 7 0 R 9 0 R 77 0 R]",
    ["1 Seite 1", "2 Seite 2", "3 Seite 3", null],
  ],
  ["two of them", "/Kids [5 0 R 77 0 R 78 1 R 11 0 R]", ["1 Seite 1", null, null, "4 Seite 4"]],
])(
  "a page that is not in the file is named, and the others are read: %s",
  async (_, kids, pages) => {
    expect(await pagesOf(FILE.replace(KIDS, kids))).toEqual(pages);
    // Also when the file's own list of its objects is broken.
    const broken = FILE.replace(KIDS, kids).replace(/startxref\n\d+/, "startxref\n12");
    expect(await pagesOf(broken)).toEqual(pages);
  },
);

test("a page that is something else is as missing, one in a packed file, too", async () => {
  const other = FILE.replace(/9 0 obj\n<<.*?>> >>\nendobj/s, "9 0 obj\n42\nendobj");
  expect(await pagesOf(other)).toEqual(["1 Seite 1", "2 Seite 2", null, "4 Seite 4"]);
  expect(await pagesOf(packed("5 0 R 7 0 R 9 0 R"))).toEqual([
    "1 Seite 1",
    "2 Seite 2",
    "3 Seite 3",
  ]);
  expect(await pagesOf(packed("5 0 R 77 0 R 9 0 R"))).toEqual(["1 Seite 1", null, "3 Seite 3"]);
});

test("a page that is there is never called missing, however its object is written", async () => {
  const gone = FILE.replace(KIDS, "/Kids [5 0 R 77 0 R 9 0 R 11 0 R]");
  for (const written of [
    gone.replace("\n9 0 obj\n", "\n9\n0\tobj\n"),
    gone.replace("\n9 0 obj\n", "\n9  0 obj % die dritte\n"),
    // A text of the file looks like the beginning of an object.
    `${gone}% siehe 9 0 obj\n`,
  ])
    expect(await pagesOf(written)).toEqual(["1 Seite 1", null, "3 Seite 3", "4 Seite 4"]);
  // One that stands in the list itself.
  const [entries = ""] = FILE.match(/<< \/Type \/Page \/Parent.*?>> >>/s) ?? [];
  const inside = FILE.replace(KIDS, `/Kids [5 0 R 7 0 R 9 0 R ${entries.replaceAll("\n", " ")}]`);
  expect(await pagesOf(inside)).toEqual(["1 Seite 1", "2 Seite 2", "3 Seite 3", "4 Seite 1"]);
});

test("a page whose content is not in the file is named like one that is missing, an empty one is not", async () => {
  const content = "/Contents 8 0 R";
  for (const other of ["/Contents 88 0 R", "/Contents [88 0 R 89 0 R]"])
    expect(await pagesOf(FILE.replace(content, other))).toEqual([
      "1 Seite 1",
      null,
      "3 Seite 3",
      "4 Seite 4",
    ]);
  // Packed, and with a list of its own for the parts.
  expect(await pagesOf(packed("5 0 R 7 0 R 9 0 R").replace("\n8 0 obj", "\n98 0 obj"))).toEqual([
    "1 Seite 1",
    null,
    "3 Seite 3",
  ]);
  const list = FILE.replace(content, "/Contents 90 0 R").replace(
    "\nxref",
    "\n90 0 obj\n[88 0 R]\nendobj\nxref",
  );
  expect(await pagesOf(list)).toEqual(["1 Seite 1", null, "3 Seite 3", "4 Seite 4"]);
  // Nothing in it, no content named, and a list with nothing in it.
  for (const empty of [
    FILE.replace(
      /8 0 obj\n<<[^>]*>>\nstream\n.*?\nendstream/s,
      "8 0 obj\n<< /Length 0 >>\nstream\n\nendstream",
    ),
    FILE.replace(content, ""),
    FILE.replace(content, "/Contents []"),
  ])
    expect(await pagesOf(empty)).toEqual(["1 Seite 1", "2 ", "3 Seite 3", "4 Seite 4"]);
});

test("a file made to cost much when its pages are looked for costs little", async () => {
  const gone = FILE.replace(KIDS, "/Kids [5 0 R 77 0 R 9 0 R 11 0 R]");
  const stream = (entries: string, data: string) => {
    const zip = deflateSync(Buffer.from(data, "latin1")).toString("latin1");
    return `90 0 obj\n<< /Type /ObjStm ${entries} /Filter /FlateDecode /Length ${zip.length} >>\nstream\n${zip}\nendstream\nendobj\n`;
  };
  const start = performance.now();
  for (const more of [
    // More numbers than there are objects, and many streams with nothing in them.
    stream("/N 1 /First 20000000", "1 ".repeat(10_000_000)),
    stream("/N 9 /First 9", "").repeat(20_000),
    "/ObjStm ".repeat(200_000),
  ])
    await pagesOf(gone.replace("%PDF-1.7\n", `%PDF-1.7\n${more}`)).catch((error) =>
      expect(error).toBeInstanceOf(PdfRefused),
    );
  expect(performance.now() - start).toBeLessThan(4000);
});

test("a file with none of its pages is refused, one whose pages cannot be told apart as well", async () => {
  const none = FILE.replace(KIDS, "/Kids [75 0 R 76 0 R 77 0 R 78 0 R]");
  await expect(pagesOf(none)).rejects.toThrow(PdfRefused);
  // The list leads back to itself: nobody can say how many pages stand behind the broken one.
  const circle = FILE.replace(KIDS, "/Kids [5 0 R 77 0 R 2 0 R 11 0 R]");
  await expect(pagesOf(circle)).rejects.toThrow(PdfRefused);
});

/** Texts turned by a quarter: they run from the lower edge to the upper one. */
const turned = (text: string, x: number, y: number) =>
  `BT /F1 8 Tf 0 1 -1 0 ${x} ${y} Tm (${text}) Tj ET\n`;

test("a table turned by a quarter is read like one that is not", async () => {
  const rows = [
    ["Code", "Ort", "Wert"],
    ["E1", "Halle", "5 bar"],
    ["E2", "Lager", "7 bar"],
  ];
  const texts = rows.flatMap((row, at) =>
    row.map((text, column) => turned(text, 32 + 20 * at, 16 + 60 * column)),
  );
  const lines = [
    ...[20, 40, 60, 80].map((x) => `${x} 12 m ${x} 192 l S `),
    ...[12, 72, 132, 192].map((y) => `20 ${y} m 80 ${y} l S `),
  ].join("");
  const straight = line("Ein Satz daneben", 100, 100, 8);
  const { pages } = await readAll(
    pdfFile([{ draw: texts.join("") + lines + straight }, { draw: texts.join("") + straight }]),
  );
  expect(pages[0]?.text).toContain("| E1 | Halle | 5 bar |\n| E2 | Lager | 7 bar |");
  expect(pages[0]?.text).toContain("Ein Satz daneben");
  expect(gaps(pages[1]?.text ?? "")).toContain(
    "Code … Ort … Wert\nE1 … Halle … 5 bar\nE2 … Lager … 7 bar",
  );
});

test("a stamp or a note that is turned is no heading, however large, and stands for itself", async () => {
  const { pages } = await readAll(
    pdfFile([
      {
        draw: `${line("Ein Satz auf der Seite", 40, 100, 8)}${turned("VERTRAULICH", 20, 20).replace("/F1 8", "/F2 20")}`,
      },
    ]),
  );
  expect(pages[0]?.text).toBe("Ein Satz auf der Seite\n\nVERTRAULICH");
});

test("turned heads above the values of a table are marked, a note in the margin is not", async () => {
  const values = [100, 80, 60]
    .flatMap((y) => [20, 60, 100].map((x) => line("x", x, y, 8)))
    .join("");
  const heads = ["Druck", "Strom", "Zug"]
    .map((text, at) => turned(text, 26 + 40 * at, 118))
    .join("");
  const below = line("Die Pruefungen stehen in Spalten", 20, 160, 8) + line("Ende", 20, 20, 8);
  const { pages } = await readAll(
    pdfFile([{ draw: values + heads + below }, { draw: values + turned("Stand 2024", 190, 60) }]),
  );
  expect(pages.map(({ lost }) => lost["layout-doubtful"])).toEqual([1, undefined]);
});

test("a sheet that goes on beside the page before is marked there, one that goes on below is not", async () => {
  const heights = [180, 166, 140, 126, 112];
  type Column = readonly [x: number, name: string];
  const sheet = (...columns: readonly Column[]) => ({
    draw: heights
      .flatMap((y, row) => columns.map(([x, name]) => line(`${name}${row}`, x, y, 8)))
      .join(""),
  });
  const marksOf = async (...sheets: readonly { readonly draw: string }[]) =>
    (await readAll(pdfFile(sheets))).pages.map(({ lost }) => lost["layout-doubtful"]);
  const first: readonly Column[] = [
    [20, "Teil"],
    [90, "Ort"],
    [150, "Halle"],
  ];
  expect(
    await marksOf(sheet(...first), sheet(...first), sheet([20, "Menge"], [60, "Preis"])),
  ).toEqual([undefined, undefined, 1]);
  // Its last column alone.
  expect(await marksOf(sheet(...first), sheet([20, "Preis"]))).toEqual([undefined, 1]);
  // Another list with the same heads, one with room for the next column, one below a title, and running text on the same lines.
  const title = {
    draw: `${line("Zweite Liste", 20, 180, 8)}${sheet([20, "Kunde"], [60, "Rang"]).draw.split("\n").slice(2).join("\n")}`,
  };
  const prose = {
    draw: heights.map((y) => line("Der Auftrag wird in der Halle geprueft", 20, y, 8)).join(""),
  };
  for (const [one, other] of [
    [sheet(...first), sheet([20, "Teil"], [60, "Rang"])],
    [sheet([20, "Teil"], [50, "Ort"]), sheet([20, "Menge"], [70, "Preis"])],
    [sheet(...first), title],
    [sheet(...first), prose],
  ] as const)
    expect(await marksOf(one, other)).toEqual([undefined, undefined]);
});

test("a sheet with room beside its first part is marked when its rows are not all as high, and only then", async () => {
  type Column = readonly [x: number, name: string];
  const sheet = (heights: readonly number[], ...columns: readonly Column[]) => ({
    draw: heights
      .flatMap((y, row) => columns.map(([x, name]) => line(`${name}${row}`, x, y, 8)))
      .join(""),
  });
  const marksOf = async (heights: readonly number[], others = heights) => {
    const first = sheet(heights, [20, "Teil"], [50, "Ort"]);
    const second = sheet(others, [20, "Menge"], [70, "Preis"]);
    const { pages } = await readAll(pdfFile([first, second]));
    expect(pages[0]?.lost["layout-doubtful"]).toBeUndefined();
    return pages[1]?.lost["layout-doubtful"];
  };
  const uneven = [180, 166, 146, 132, 112, 98];
  expect(await marksOf(uneven)).toBe(1);
  // One row of it is empty in the second part.
  expect(await marksOf(uneven, [180, 166, 146, 132, 98])).toBe(1);
  // Lists that are not the same: all rows as high, a higher head, some rows left empty, a single one that is higher, and rows of another height.
  for (const [heights, others] of [
    [[180, 166, 152, 138, 124, 110]],
    [[180, 158, 144, 130, 116, 102]],
    [[180, 158, 144, 116, 102, 60]],
    [[180, 166, 146, 132, 118, 104]],
    [uneven, [180, 166, 152, 132, 112, 98]],
  ] as const)
    expect(await marksOf(heights, others)).toBeUndefined();
});

test("two short lists of up to three rows get no mark, for nobody can tell them from one sheet", async () => {
  const list = (...columns: readonly (readonly [number, string])[]) => ({
    draw: [180, 166, 152]
      .flatMap((y, row) => columns.map(([x, name]) => line(`${name}${row}`, x, y, 8)))
      .join(""),
  });
  const { pages } = await readAll(
    pdfFile([list([20, "Teil"], [90, "Ort"], [150, "Halle"]), list([20, "Kunde"], [60, "Rang"])]),
  );
  expect(pages.map(({ lost }) => lost["layout-doubtful"])).toEqual([undefined, undefined]);
});

test("a shape of many corners is as wide at each height as its edges say", () => {
  // A star whose corners go in and out, with a hole of another one in it.
  const ring = (count: number, size: number, isBack: boolean) =>
    Array.from({ length: count }, (_, at) => {
      const angle = ((isBack ? -at : at) / count) * 2 * Math.PI;
      const far = size * (at % 2 === 0 ? 1 : 0.6);
      return [at === 0 ? 0 : 1, 100 + far * Math.cos(angle), 100 + far * Math.sin(angle)];
    }).flat();
  const data = [...ring(700, 90, false), 4, ...ring(300, 30, true), 4];
  const shape = shapeOf(data, [1, 0, 0, 1, 0, 0], false);
  const { edges } = shape as NonNullable<typeof shape>;
  const isIn = (x: number, y: number) => {
    let depth = 0;
    for (let at = 0; at < edges.length; at += 4) {
      const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = edges.subarray(at, at + 4);
      if (y0 <= y !== y1 <= y && x0 + ((y - y0) / (y1 - y0)) * (x1 - x0) < x)
        depth += y0 < y1 ? 1 : -1;
    }
    return depth !== 0;
  };
  const places = Array.from({ length: 4000 }, (_, at) => [(at * 37) % 201, (at * 0.7919) % 201]);
  const seen = places.map(([x = 0, y = 0]) => isInside(shape as NonNullable<typeof shape>, x, y));
  expect(seen).toEqual(places.map(([x = 0, y = 0]) => isIn(x, y)));
  expect(new Set(seen).size).toBe(2);
});
