import { constants, deflateSync } from "node:zlib";
import { expect, test } from "vitest";
import { PdfRefused } from "../src/pdf/index";
import { pagesLacking } from "../src/pdf/lacking";
import { isInside, shapeOf } from "../src/pdf/shape";
import { line, type PageContent, type PdfParts, pdfFile, stream } from "./pdf-fixtures";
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

/** What is lost of each page, and how many of the lines "Zeile …" came out of the first one. */
async function partsOf(file: Uint8Array | string) {
  const { pages } = await readAll(
    typeof file === "string" ? new Uint8Array(Buffer.from(file, "latin1")) : file,
  );
  return [pages[0]?.text.match(/Zeile/g)?.length ?? 0, ...pages.map(({ lost }) => lost)];
}

test("a page of which one part is not in the file says so, and the rest is read", async () => {
  const parts = async (file: string) =>
    (await readAll(new Uint8Array(Buffer.from(file, "latin1")))).pages.map(({ text, lost }) => [
      text,
      lost,
    ]);
  const whole = ["Seite 1", "Seite 2", "Seite 3", "Seite 4"].map((text) => [text, {}]);
  const some = whole.map((one, at) => (at === 1 ? ["Seite 2", { "unreadable-text": 1 }] : one));
  const content = "/Contents 8 0 R";
  for (const list of ["[8 0 R 88 0 R]", "[88 0 R 8 0 R]", "[ 88 0 R\n8 0 R 89 0 R ]"])
    expect(await parts(FILE.replace(content, `/Contents ${list}`))).toEqual(some);
  const behind = (list: string) =>
    FILE.replace(content, "/Contents 90 0 R").replace(
      "\nxref",
      `\n90 0 obj\n${list}\nendobj\nxref`,
    );
  expect(await parts(behind("[8 0 R 88 0 R]"))).toEqual(some);
  // All of them are there, twice the same one, and a list in a list of its own.
  for (const file of [
    FILE,
    FILE.replace(content, "/Contents [8 0 R]"),
    FILE.replace(content, "/Contents [8 0 R 8 0 R]").replace("(Seite 2)", "( )"),
    behind("[8 0 R]"),
  ])
    expect((await parts(file)).map(([, lost]) => lost)).toEqual([{}, {}, {}, {}]);
});

const LINES = Array.from({ length: 60 }, (_, at) =>
  line(`Zeile ${at} ${(at * 7919) % 1000}`, 20, 190 - 3 * at, 3),
).join("");
const FLATE = "/Filter /FlateDecode";
const ZIP = deflateSync(LINES);
const PART = { "unreadable-text": 1 };

/** A page that draws these data as its content, and one that draws them as a form between two lines of its own. */
const damaged = (data: Buffer, filter = FLATE): readonly Uint8Array[] => {
  const second: PageContent = { draw: line("Seite 2") };
  const form = `/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << /Font << /F1 3 0 R >> >> ${filter}`;
  const inForm = (objects: readonly Buffer[], parts: PdfParts) =>
    pdfFile([{ draw: `/X1 Do\n${line("Unten", 20, 5)}` }, second], { objects, ...parts });
  const outer = stream(
    "/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << /XObject 7 0 R >>",
    "/X1 Do",
  );
  const named = (one: string) => ({ resources: `/XObject ${one}` });
  const own = Buffer.from(pdfFile([{ draw: "@" }, second])).toString("latin1");
  return [
    new Uint8Array(
      Buffer.from(
        own.replace(/<<\s+\/Length 1 >>\nstream\n@\nendstream/, () =>
          stream(filter, data).toString("latin1"),
        ),
        "latin1",
      ),
    ),
    inForm([stream(form, data)], named("<< /X1 5 0 R >>")),
    // A form in a form, and lists of their own.
    inForm([stream(form, data), outer, Buffer.from("<< /X1 5 0 R >>")], named("<< /X1 6 0 R >>")),
  ];
};

test.each([
  ["breaks off", ZIP.subarray(0, ZIP.length / 2)],
  [
    "is broken in the middle",
    Buffer.concat([ZIP.subarray(0, 300), Buffer.alloc(9, 255), ZIP.subarray(309)]),
  ],
  ["has a broken beginning", Buffer.concat([Buffer.from("xx"), ZIP.subarray(2)])],
])("a page says so when its content, or a form it draws, %s", async (_, data) => {
  for (const file of damaged(data)) {
    const [lines, ...lost] = await partsOf(file);
    expect(lines).toBeLessThan(60);
    expect(lost).toEqual([PART, {}]);
  }
});

test("a content that is all there gets no mark, however it is packed", async () => {
  const open = deflateSync(LINES, { finishFlush: constants.Z_SYNC_FLUSH });
  for (const [data, filter] of [
    [ZIP, FLATE],
    [ZIP, "/Filter [ /FlateDecode ]"],
    [Buffer.from(LINES), ""],
    // Without the sum at its end, with a wrong one, not closed, and with something behind it.
    [ZIP.subarray(0, -4), FLATE],
    [Buffer.concat([ZIP.subarray(0, -4), Buffer.from("abcd")]), FLATE],
    [open, FLATE],
    [Buffer.concat([ZIP, Buffer.from("\r\n\r\n")]), FLATE],
    [deflateSync(LINES, { finishFlush: constants.Z_PARTIAL_FLUSH }), FLATE],
    [deflateSync(`${LINES}0 0 1 1 re f*`, { finishFlush: constants.Z_PARTIAL_FLUSH }), FLATE],
    [deflateSync(`${LINES}% endstream\n`, { level: 0 }), FLATE],
    [Buffer.from(`${ZIP.toString("hex")}>`), "/Filter [/ASCIIHexDecode /FlateDecode]"],
  ] as const)
    for (const file of damaged(data, filter)) expect(await partsOf(file)).toEqual([60, {}, {}]);
});

test("a page is not called damaged for what only looks like a part of it", async () => {
  const content = "/Contents 8 0 R";
  const more = (objects: string) => FILE.replace("\nxref", `\n${objects}\nxref`);
  for (const file of [
    // Remarks, and an object that says of itself that it is nothing.
    FILE.replace(content, "/Contents [8 0 R % 99 0 R\n]"),
    FILE.replace(content, `%/Contents 99 0 R\n${content}`),
    FILE.replace("7 0 obj\n<<", "7 0 obj\n<< /Z (/Contents 99 0 R) "),
    FILE.replace("7 0 obj\n<<", "7 0 obj\n<< /Z <2f> /Y [(]\\)) 1]] "),
    more("90 0 obj\nnull\nendobj").replace(content, "/Contents [8 0 R 90 0 R]"),
    // A note in the page with a content of its own.
    FILE.replace(content, `/Annots [<< /Subtype /Text /Contents 99 0 R >>] ${content}`),
  ])
    expect((await partsOf(file)).slice(1)).toEqual([{}, {}, {}, {}]);
  // Another file in this one, or a text about one, has the same numbers.
  const text = "7 0 obj\n<< /Type /Page /Contents 99 0 R >>\nendobj";
  const attached = more(`90 0 obj\n<< /Length 50 >>\nstream\n${text}\nendstream\nendobj`);
  expect([...pagesLacking(Buffer.from(attached, "latin1"), [5, 7])]).toEqual([
    [7, { isAll: true, isPart: false }],
  ]);
  // And one that is damaged is told all the same.
  const note = `/Annots [<< /Subtype /Text /Contents (x) >>] /Contents [8 0 R 99 0 R]`;
  expect((await partsOf(FILE.replace(content, note)))[2]).toEqual(PART);
});

test("where the list of the parts is packed in a way that is not read here, nothing is said", async () => {
  const [own = "", behind = ""] = packed("5 0 R 7 0 R 9 0 R").split("11 0 obj");
  // The first page stands for itself, as in a file made for the web, and only its list of parts is packed.
  const page = "70 0 obj\n<< /Type /Page /Contents 91 0 R >>\nendobj\n";
  const unknown = `92 0 obj\n<< /Type /ObjStm /N 1 /First 5 /Filter /ASCIIHexDecode /Length 9 >>\nstream\n3931>\nendstream\nendobj\n`;
  const known = pagesLacking(Buffer.from(`${own}${page}11 0 obj${behind}`, "latin1"), [70]);
  expect([...known]).toEqual([[70, { isAll: true, isPart: true }]]);
  const file = `${own}${page}${unknown}11 0 obj${behind}`;
  // Only a page that shows nothing is missing then.
  expect([...pagesLacking(Buffer.from(file, "latin1"), [70])]).toEqual([
    [70, { isAll: true, isPart: false }],
  ]);
});

test("a missing content is found in a file of many pages that share one long list of pictures", async () => {
  const pages = Array.from({ length: 1500 }, (_, at) => 10_000 + at);
  const file = [
    "%PDF-1.7",
    `4 0 obj << /XObject << ${pages.map((_, at) => `/I${at} ${20_000 + at} 0 R`).join(" ")} >> >> endobj`,
    "11 0 obj << /Length 3 >>\nstream\nq Q\nendstream endobj",
    ...pages.map(
      (page, at) =>
        `${page} 0 obj << /Type /Page /Resources 4 0 R /Contents ${at === 1 ? 9999 : 11} 0 R >> endobj`,
    ),
    ...pages.map(
      (_, at) =>
        `${20_000 + at} 0 obj << /Subtype /Image /Length 1 >>\nstream\nx\nendstream endobj`,
    ),
  ].join("\n");
  const start = performance.now();
  expect([...pagesLacking(Buffer.from(file, "latin1"), pages)]).toEqual([
    [10_001, { isAll: true, isPart: true }],
  ]);
  // Names and lists that never end, and one number a hundred thousand times.
  const long = `10 0 obj << /Type /Page /Z (${"/XObject<<".repeat(100_000)}) /Contents [${"5 0 R ".repeat(16_000)}] >> endobj\n`;
  const again = "5 0 obj null endobj\n".repeat(100_000);
  const list = `<< /Resources << /XObject << /A <${"/".repeat(1_000_000)}> >> >> /Type /Page /Contents 11 0 R >>`;
  pagesLacking(Buffer.from(`11 0 obj null endobj 10 0 obj ${list} endobj`, "latin1"), [10]);
  const forms = Array.from({ length: 6000 }, (_, at) => 20_000 + at);
  const shared = `4 0 obj << ${forms.map((form) => `/X${form} ${form} 0 R`).join(" ")} >> endobj\n`;
  const own = "/Subtype /Form /Resources << /XObject 4 0 R >> /Length 1";
  const each = forms.map((form) => `${form} 0 obj << ${own} >>\nstream\nx\nendstream endobj`);
  const drawing =
    "10 0 obj << /Type /Page /Resources << /XObject 4 0 R >> /Contents 20000 0 R >> endobj\n";
  pagesLacking(Buffer.from(shared + drawing + each.join("\n"), "latin1"), [10]);
  pagesLacking(Buffer.from(`${long}${again}`, "latin1"), [10]);
  expect(performance.now() - start).toBeLessThan(4000);
});

test("a page that draws a form or a picture the file does not have says so, one that only names it does not", async () => {
  const draws = { draw: `${line("Oben", 20, 180)}q 50 0 0 50 20 20 cm /X1 Do Q` };
  const second = { draw: line("Seite 2") };
  const resources = "/XObject << /X1 99 0 R >>";
  expect(await partsOf(pdfFile([draws, second], { resources }))).toEqual([0, PART, {}]);
  expect(await partsOf(pdfFile([second, second], { resources }))).toEqual([0, {}, {}]);
  // What stands behind a mistake pdf.js stops at.
  const stops = { draw: `${line("Oben")}<< /A [ 1 ${line("Unten", 20, 50)}` };
  expect(await partsOf(pdfFile([stops, second]))).toEqual([0, PART, {}]);
});

test("a form that leads back to itself, and contents that become very long, cost little", async () => {
  const form = (at: number) =>
    stream(
      `/Type /XObject /Subtype /Form /BBox [0 0 9 9] /Resources << /XObject << ${Array.from({ length: 60 }, (_, one) => `/X${one} ${5 + one} 0 R`).join(" ")} >> >>`,
      `/Y${at}`,
    );
  const long = deflateSync(Buffer.alloc(30_000_000, 32));
  const start = performance.now();
  const page = { draw: line("Zeile") };
  expect(
    await partsOf(
      pdfFile([page], {
        objects: Array.from({ length: 60 }, (_, at) => form(at)),
        resources: "/XObject << /X0 5 0 R >>",
      }),
    ),
  ).toEqual([1, {}]);
  const objects = Array.from({ length: 200 }, () =>
    stream(`/Type /XObject /Subtype /Form ${FLATE}`, long.subarray(0, -9)),
  );
  const names = objects.map((_, at) => `/X${at} ${5 + at} 0 R`).join(" ");
  await partsOf(pdfFile([page], { objects, resources: `/XObject << ${names} >>` }));
  expect(performance.now() - start).toBeLessThan(4000);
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

test("two lists of different things get no mark, short ones and ones with room beside them (#932)", async () => {
  type Column = readonly [x: number, name: string];
  const list = (heights: readonly number[], ...columns: readonly Column[]) => ({
    draw: heights
      .flatMap((y, row) => columns.map(([x, name]) => line(`${name}${row}`, x, y, 8)))
      .join(""),
  });
  const wide: readonly Column[] = [
    [20, "Teil"],
    [90, "Ort"],
    [150, "Halle"],
  ];
  const narrow: readonly Column[] = [
    [20, "Teil"],
    [50, "Ort"],
  ];
  const other: readonly Column[] = [
    [20, "Kunde"],
    [70, "Rang"],
  ];
  // Data sheets in groups, as one template makes them, stand at the same uneven heights.
  const groups = [180, 168, 156, 136, 124, 112, 92, 80, 68];
  for (const [heights, first] of [
    [[180, 166, 152], wide],
    [[180, 166], wide],
    [[180, 166, 152, 138, 124, 110], narrow],
    [groups, narrow],
  ] as const) {
    const { pages } = await readAll(pdfFile([list(heights, ...first), list(heights, ...other)]));
    expect(pages.map(({ lost }) => lost["layout-doubtful"])).toEqual([undefined, undefined]);
  }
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
