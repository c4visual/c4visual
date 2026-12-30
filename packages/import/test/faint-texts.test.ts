// Text of a Word or PowerPoint file in the colour of what it stands on (#821): it stays, with the mark, and only where the file itself says both colours.
import { expect, test } from "vitest";
import { deck, frame, para, pictureShape, readFile, shape } from "./document-reading";
import { p, r, styled, tc, tr, wordFile } from "./word-fixtures";

const shd = (fill: string, kind = "clear") =>
  `<w:shd w:val="${kind}" w:color="auto" w:fill="${fill}"/>`;
const ink = (colour: string, more = "") => `<w:color w:val="${colour}"/>${more}`;
const WHITE = ink("FFFFFF");
const style = (id: string, kind: string, content: string) =>
  `<w:style w:type="${kind}" w:styleId="${id}"${id === "Normal" ? ' w:default="1"' : ""}><w:name w:val="${id}"/>${content}</w:style>`;
const W14 = 'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"';
const styles = [
  style("Normal", "paragraph", ""),
  style("Banner", "paragraph", `<w:pPr>${shd("1F4E79")}</w:pPr>`),
  style("BannerSmall", "paragraph", '<w:basedOn w:val="Banner"/>'),
  style("Shadowed", "paragraph", "<w:rPr><w:shadow/></w:rPr>"),
  // Each part of a table style has a look of its own, and what a change took back is over.
  style(
    "Lit",
    "table",
    `<w:tblStylePr w:type="firstRow"><w:rPr><w:shadow/><w:rPrChange w:id="1" w:author="x"><w:rPr><w:shadow w:val="0"/></w:rPr></w:rPrChange></w:rPr></w:tblStylePr><w:tblStylePr w:type="lastRow"><w:rPr><w:shadow w:val="0"/></w:rPr></w:tblStylePr>`,
  ),
  style("Plain", "paragraph", '<w:rPr><w:shadow w:val="0"/></w:rPr>'),
  style(
    "Outlined",
    "character",
    `<w:rPr><w14:textOutline ${W14} w14:w="9525"><w14:solidFill><w14:srgbClr w14:val="000000"/></w14:solidFill></w14:textOutline></w:rPr>`,
  ),
  style("TableGrid", "table", ""),
  style(
    "Coloured",
    "table",
    `<w:tblStylePr w:type="firstRow"><w:tcPr>${shd("4472C4")}</w:tcPr></w:tblStylePr>`,
  ),
].join("");
const table = (look: string, ...rows: string[]) =>
  `<w:tbl><w:tblPr>${look}</w:tblPr>${rows.join("")}</w:tbl>`;
const named = (id: string) => `<w:tblStyle w:val="${id}"/>`;

/** How many paragraphs of a Word file are marked. */
async function marksOf(body: string, more = {}): Promise<number> {
  const { pages, lost } = await readFile(wordFile({ body: p("Davor") + body, styles, ...more }));
  if (body !== "") expect(pages[0]?.text).toContain("Text");
  return lost["doubtful-text"] ?? 0;
}

test("white text everybody sees in a Word file gets no mark", async () => {
  const text = p(r("Text", WHITE));
  for (const body of [
    // The head of a coloured table: by the table's style, by its cells, and by one no style is there for.
    table(named("Coloured"), tr(tc(text))),
    table(named("TableGrid"), tr(tc(text, shd("1F4E79")))),
    table(named("Unknown"), tr(tc(text))),
    table(named("TableGrid") + shd("1F4E79"), tr(tc(text))),
    // A table in a coloured cell.
    table("", tr(tc(table("", tr(tc(text))) + p(""), shd("1F4E79")))),
    // A paragraph or a word with a ground of its own, itself or by its style.
    p(r("Text", WHITE), shd("1F4E79")),
    p(r("Text", WHITE), styled("Banner")),
    p(r("Text", WHITE), styled("BannerSmall")),
    p(r("Text", WHITE + shd("1F4E79"))),
    p(r("Text", `${WHITE}<w:highlight w:val="darkBlue"/>`)),
    p(r("Text", WHITE), shd("auto", "pct50")),
    // An outline or a shadow shows it.
    p(r("Text", `${WHITE}<w:shadow/>`)),
    p(r("Text", `${WHITE}<w:outline/>`)),
    // The same by its style.
    p(r("Text", WHITE), styled("Shadowed")),
    p(r("Text", `${WHITE}<w:rStyle w:val="Outlined"/>`)),
    // Also where the ground is said at the text itself.
    p(r("Text", WHITE), styled("Shadowed") + shd("FFFFFF")),
    p(r("Text", `<w:rStyle w:val="Outlined"/>${WHITE}<w:highlight w:val="white"/>`)),
    table(named("Lit"), tr(tc(text, shd("FFFFFF")))),
    // Another colour, and Word's own choice.
    p(r("Text", ink("C00000"))),
    p(r("Text", ink("auto"))),
    // What it was before a change says nothing about now.
    p(
      `<w:r><w:rPr><w:rPrChange w:id="1" w:author="x"><w:rPr>${WHITE}</w:rPr></w:rPrChange></w:rPr><w:t>Text</w:t></w:r>`,
    ),
  ])
    expect([body, await marksOf(body)]).toEqual([body, 0]);
});

const w14 = (name: string, attributes = "", content = ""): string =>
  `<w14:${name} ${W14} ${attributes.replace(/(\w+=)/g, "w14:$1")}>${content}</w14:${name}>`;
const BLACK = '<w14:srgbClr w14:val="000000"/>';
const line = (fill: string) => w14("textOutline", 'w="9525" cap="flat"', `${fill}<w14:round/>`);
const LINE = line(`<w14:solidFill>${BLACK}</w14:solidFill>`);
const camera = w14(
  "scene3d",
  "",
  '<w14:camera w14:prst="orthographicFront"/><w14:lightRig w14:rig="threePt" w14:dir="t"/>',
);
/** What Word writes for "none", and what it writes for an effect that is seen. */
const EFFECTS: readonly (readonly [none: string, seen: string])[] = [
  ...["shadow", "outline", "emboss", "imprint"].flatMap((name) => [
    [`<w:${name} w:val="0"/>`, `<w:${name}/>`] as const,
    [`<w:${name} w:val="false"/>`, `<w:${name} w:val="true"/>`] as const,
    [`<w:${name} w:val="off"/>`, `<w:${name} w:val="on"/>`] as const,
  ]),
  [line("<w14:noFill/>"), LINE],
  [w14("textOutline", 'w="0"'), line("<w14:gradFill/>")],
  // An outline of some width that does not say what it is drawn with, and a surface that may show edges.
  [w14("textOutline"), w14("textOutline", 'w="9525"', "<w14:round/>")],
  [
    w14("props3d", 'extrusionH="0" contourW="0" prstMaterial="warmMatte"'),
    w14("props3d", 'extrusionH="0" contourW="0" prstMaterial="legacyWireframe"'),
  ],
  [w14("glow", 'rad="0"', BLACK), w14("glow", 'rad="63500"', BLACK)],
  [
    w14("shadow", 'blurRad="0" dist="0" dir="0" sx="0" sy="0" kx="0" ky="0" algn="none"', BLACK),
    w14("shadow", 'blurRad="50800" dist="38100" dir="2700000" sx="100000" sy="100000"', BLACK),
  ],
  [
    w14("shadow", 'blurRad="0" dist="0"', BLACK),
    // Smaller than the letters, it falls between them.
    w14("shadow", 'blurRad="0" dist="0" sx="50000" sy="50000"', BLACK),
  ],
  // Right behind the letters.
  [
    w14("shadow", 'blurRad="0" dist="0" sx="100000" sy="100000" kx="0" ky="0"', BLACK),
    w14("shadow", 'blurRad="0" dist="0" sx="110000" sy="110000" kx="0" ky="0"', BLACK),
  ],
  [w14("reflection", 'stA="0" endA="0"'), w14("reflection", 'stA="60000" endA="900"')],
  [
    w14("props3d", 'extrusionH="0" contourW="0" prstMaterial="none"') + camera,
    w14("props3d", 'extrusionH="57150" contourW="0"') + camera,
  ],
  [
    w14("props3d", 'extrusionH="0" contourW="0"', '<w14:bevelT w14:w="0" w14:h="0"/>'),
    w14("props3d", "", '<w14:bevelT w14:w="25400" w14:h="38100"/>'),
  ],
  [w14("textFill", "", "<w14:noFill/>"), w14("textFill", "", "<w14:gradFill/>")],
];

test.each(EFFECTS)("%s does not show white text on paper, %s does", async (none, seen) => {
  const marks = (look: string) => marksOf(p(r("Text", look)));
  expect([await marks(WHITE + none), await marks(none + WHITE)]).toEqual([1, 1]);
  expect([await marks(WHITE + seen), await marks(seen + WHITE)]).toEqual([0, 0]);
  // Said twice, the last one counts, and one that is off takes none of the others away.
  expect([await marks(WHITE + seen + none), await marks(WHITE + none + seen)]).toEqual([1, 0]);
  expect(await marks(WHITE + (none.includes("textOutline") ? "<w:shadow/>" : LINE) + none)).toBe(0);
});

/** A style of this kind with these effects, based on another one. */
const effectful = (id: string, kind: string, look: string, basedOn = "") =>
  style(id, kind, `${basedOn && `<w:basedOn w:val="${basedOn}"/>`}<w:rPr>${look}</w:rPr>`);
const inStyle = (id: string, look: string) => p(r("Text", look), styled(id));
const inLetters = (id: string, look: string) =>
  p(r("Text", `<w:rStyle w:val="${id}"/>${look}`), "");

test.each(EFFECTS)(
  "a text says %s, its style says %s: only what is off is off",
  async (none, seen) => {
    const isSaid = !none.includes("w14:textOutline") || none.includes("noFill");
    const other = none.includes("w:imprint") ? "<w:shadow/>" : "<w:imprint/>";
    const defaults = `<w:docDefaults><w:rPrDefault><w:rPr>${seen}</w:rPr></w:rPrDefault></w:docDefaults>`;
    const more = {
      styles: [
        effectful("P", "paragraph", seen),
        effectful("PChild", "paragraph", "", "P"),
        effectful("PBoth", "paragraph", other, "P"),
        effectful("POff", "paragraph", none, "P"),
        effectful("C", "character", seen),
        effectful("CChild", "character", "", "C"),
        effectful("COff", "character", none, "C"),
        effectful("T", "table", seen),
      ].join(""),
    };
    const inTable = (look: string) => table(named("T"), tr(tc(p(r("Text", look)))));
    const cases: readonly (readonly [string, object, number])[] = [
      // Said by the style of the paragraph, of the letters, of the table, one of these is based on, or the whole file.
      ...["P", "PChild"].map((id) => [inStyle(id, WHITE), more, 0] as const),
      ...["C", "CChild"].map((id) => [inLetters(id, WHITE), more, 0] as const),
      [inTable(WHITE), more, 0],
      [p(r("Text", WHITE)), { styles: defaults }, 0],
      // The text takes it back. An outline that says nothing takes nothing back.
      ...["P", "PChild"].map((id) => [inStyle(id, WHITE + none), more, isSaid ? 1 : 0] as const),
      ...["C", "CChild"].map((id) => [inLetters(id, WHITE + none), more, isSaid ? 1 : 0] as const),
      [inTable(WHITE + none), more, isSaid ? 1 : 0],
      [p(r("Text", WHITE + none)), { styles: defaults }, isSaid ? 1 : 0],
      // A style takes back what the one it is based on says.
      [inStyle("POff", WHITE), more, isSaid ? 1 : 0],
      [inLetters("COff", WHITE), more, isSaid ? 1 : 0],
      // Another effect stays, the one that is off as well when the text switches it on.
      [inStyle("PBoth", WHITE + none), more, 0],
      [inStyle("POff", WHITE + seen), more, 0],
    ];
    for (const [body, file, marks] of cases)
      expect([body, await marksOf(body, file)]).toEqual([body, marks]);
  },
);

test("where one style only may switch off the effect of another, nobody can say it", async () => {
  const off = '<w:shadow w:val="0"/>';
  const glow = (rad: number) => w14("glow", `rad="${rad}"`, BLACK);
  const part = (look: string) =>
    `<w:tblStylePr w:type="firstRow"><w:rPr>${look}</w:rPr></w:tblStylePr>`;
  const more = {
    styles: [
      effectful("Lit", "paragraph", `<w:shadow/>${glow(63500)}`),
      effectful("Shadow", "paragraph", "<w:shadow/>"),
      effectful("Glow", "paragraph", glow(63500)),
      effectful("NoShadow", "character", off),
      effectful("NoGlow", "character", glow(0)),
      effectful("NoGlowText", "paragraph", glow(0)),
      effectful("Twice", "paragraph", `<w:shadow/></w:rPr><w:rPr>${off}`),
      style("Head", "table", part(glow(63500))),
      style("Dull", "table", `<w:basedOn w:val="Head"/><w:rPr>${glow(0)}</w:rPr>${part(glow(0))}`),
      effectful("Odd", "character", "", "Glow"),
    ].join(""),
  };
  const both = (id: string, letters: string) =>
    p(r("Text", `<w:rStyle w:val="${letters}"/>${WHITE}`), styled(id));
  const inTable = (id: string, content: string) => table(named(id), tr(tc(content)));
  const cases: readonly (readonly [string, number])[] = [
    // A switch that is off in the style of the letters leaves the one of the paragraph as it is; any other effect is replaced.
    [both("Shadow", "NoShadow"), 0],
    [both("Glow", "NoGlow"), 1],
    [both("Lit", "NoGlow"), 0],
    // A style of another kind may not count for this text.
    [both("Glow", "NoGlowText"), 0],
    [p(r("Text", `<w:rStyle w:val="Odd"/>${WHITE}`)), 0],
    // Any part of a table style, also of the one it is based on, and a table in another one.
    [inTable("Dull", p(r("Text", WHITE))), 0],
    [inTable("Dull", p(r("Text", WHITE + glow(0)))), 1],
    // Word may let a table win over a paragraph that says no more than the defaults.
    [inTable("Dull", inStyle("NoGlowText", WHITE)), 0],
    [inTable("Dull", inStyle("NoGlowText", WHITE + glow(0))), 1],
    [inTable("Dull", both("NoGlowText", "NoGlow")), 1],
    [inStyle("Twice", WHITE), 0],
    [inTable("Head", inTable("NoSuch", p(r("Text", WHITE), shd("FFFFFF"))) + p("")), 0],
    // Of two at one text, one is off.
    [inStyle("Lit", WHITE + off), 0],
    [inStyle("Lit", WHITE + off + glow(0)), 1],
  ];
  for (const [body, marks] of cases)
    expect([body, await marksOf(body, more)]).toEqual([body, marks]);
});

/** The defaults of a file, and a style that holds for all of its kind that name none. */
const inDefaults = (letters: string, paragraphs = "") =>
  `<w:docDefaults><w:rPrDefault><w:rPr>${letters}</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>${paragraphs}</w:pPr></w:pPrDefault></w:docDefaults>`;
const standard = (kind: string, content: string) =>
  style("Standard", kind, content).replace("<w:style ", '<w:style w:default="1" ');

test("a ground that the defaults of a file give, or its default styles, is one nobody can say", async () => {
  const text = p(r("Text", WHITE));
  const cell = tr(tc(text));
  const firstRow = `<w:tblStylePr w:type="firstRow"><w:tcPr>${shd("4472C4")}</w:tcPr></w:tblStylePr>`;
  const glow = `<w:rPr>${w14("glow", 'rad="63500"', BLACK)}</w:rPr>`;
  const none = style("Named", "table", "") + style("Letters", "character", "");
  const cases: readonly (readonly [string, string, number])[] = [
    // The letters of the file, or its paragraphs.
    ...[inDefaults(shd("1F4E79")), inDefaults('<w:highlight w:val="darkBlue"/>')].flatMap(
      (styles) =>
        [
          [text, styles, 0],
          // Whatever paragraph or cell they stand in: they lie above it.
          [p(r("Text", WHITE), shd("FFFFFF")), styles, 0],
          [table("", tr(tc(text, shd("FFFFFF")))), styles, 0],
          // Only the text itself says something else.
          [p(r("Text", `${WHITE}<w:highlight w:val="white"/>`)), styles, 1],
        ] as const,
    ),
    [text, inDefaults("", shd("1F4E79")), 0],
    [p(r("Text", WHITE), styled("Named")), inDefaults("", shd("1F4E79")) + none, 0],
    [p(r("Text", WHITE), shd("FFFFFF")), inDefaults("", shd("1F4E79")), 1],
    // One that says "none", as programs write it down.
    [text, inDefaults(`${shd("auto")}<w:highlight w:val="none"/>`, shd("auto")), 1],
    [text, inDefaults("", '<w:shd w:val="nil"/>'), 1],
    [table("", cell), standard("table", `<w:tcPr>${shd("auto")}</w:tcPr>`), 1],
    [text, standard("character", `<w:rPr>${shd("auto")}<w:highlight w:val="none"/></w:rPr>`), 1],
    // Only the name of a colour of the theme.
    [text, inDefaults('<w:shd w:val="clear" w:fill="auto" w:themeFill="text2"/>'), 0],
    [
      text.replace("<w:p>", "<w:p><w:pPr><w:pStyle/></w:pPr>"),
      standard("paragraph", `<w:pPr>${shd("1F4E79")}</w:pPr>`),
      0,
    ],
    // The style of every table that names none, not of one that does, and not of a text beside a table.
    ...[firstRow, `<w:tcPr>${shd("1F4E79")}</w:tcPr>`, glow].flatMap((look) => {
      const styles = standard("table", look) + none;
      return [
        [table("", cell), styles, 0],
        [`<w:tbl>${cell}</w:tbl>`, styles, 0],
        [table(named("Named"), cell), styles, 1],
        [table(named("Named"), tr(tc(table("", cell) + p("")))), styles, 0],
        [text + table("", tr(tc(p("")))), styles, 1],
      ] as const;
    }),
    [table("", tr(tc(text, shd("FFFFFF")))), standard("table", firstRow), 1],
    [table("", cell), standard("table", '<w:tblPr><w:tblInd w:w="0"/></w:tblPr>'), 1],
    // The style of all letters.
    [text, standard("character", `<w:rPr>${shd("1F4E79")}</w:rPr>`), 0],
    [text, standard("character", glow), 0],
    [text, standard("character", ""), 1],
  ];
  for (const [body, styles, marks] of cases)
    expect([body, styles, await marksOf(body, { styles })]).toEqual([body, styles, marks]);
});

test("styles made to cost much cost little", async () => {
  const deep = 30_000;
  const styles = `${"<w:a>".repeat(deep)}${"<w:highlight/>".repeat(deep)}${"</w:a>".repeat(deep)}`;
  const start = performance.now();
  expect(await marksOf(p(r("Text", WHITE)), { styles })).toBe(1);
  expect(performance.now() - start).toBeLessThan(800);
});

test("a text that is said to be not hidden is one, with an effect or without", async () => {
  const shown = '<w:vanish w:val="0"/>';
  expect(await marksOf(p(r("Text", WHITE + shown)))).toBe(1);
  expect(await marksOf(p(r("Text", `${WHITE}<w:shadow/>${shown}`)))).toBe(0);
  expect(await marksOf(p(r("Text", WHITE), styled("Plain")))).toBe(1);
});

test("in a Word file with something behind the text nobody can say what it stands on", async () => {
  const text = p(r("Text", WHITE));
  const behind = `<w:p><w:r><w:drawing><wp:anchor behindDoc="1"><wp:wrapNone/><a:graphic/></wp:anchor></w:drawing></w:r></w:p>`;
  expect(await marksOf(behind + text)).toBe(0);
  const header = {
    links: { h1: ["header", "header1.xml"] },
    parts: {
      "word/header1.xml": `<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"><w:p><w:r><w:pict><v:rect style="position:absolute;width:600pt"/></w:pict></w:r></w:p></w:hdr>`,
    },
  } as const;
  expect(await marksOf(text, header)).toBe(0);
  // A ground of its own is certain all the same.
  expect(await marksOf(behind + p(r("Text", WHITE), shd("FFFFFF")))).toBe(1);
});

test("text of a Word file in the colour of its paper, its marker, its paragraph or its cell stays, with the mark", async () => {
  for (const body of [
    p(r("Text", WHITE)),
    p(r("Zu sehen. ") + r("Text", ink("FAFAFA"))),
    p(r("Text", `${ink("000000")}<w:highlight w:val="black"/>`)),
    p(r("Text", ink("1F4E79")), shd("1F4E79")),
    table(named("TableGrid"), tr(tc(p(r("Text", WHITE))))),
    table(named("Coloured"), tr(tc(p(r("Text", ink("000000"))), shd("000000")))),
  ])
    expect([body, await marksOf(body)]).toEqual([body, 1]);
  // Several words of one paragraph are one text.
  expect(await marksOf(p(r("Text ", WHITE) + r("noch einer", WHITE)) + p(r("Text", WHITE)))).toBe(
    2,
  );
});

const CM = 360_000;
type Where = readonly [number, number, number, number];
const cm = (at: Where) => at.map((one) => one * CM) as unknown as Where;
const rgb = (value: string) => `<a:solidFill><a:srgbClr val="${value}"/></a:solidFill>`;
const rgbColour = '<a:srgbClr val="000000"/>';
const theme = (value: string, more = "") =>
  `<a:solidFill><a:schemeClr val="${value}">${more}</a:schemeClr></a:solidFill>`;
const AT: Where = [2, 5, 10, 1.5];
/** A text with these properties of its letters, in a shape filled so. */
const label = (run: string, fill = "") =>
  shape(para("Text").replace("<a:rPr/>", `<a:rPr>${run}</a:rPr>`), { at: cm(AT) }).replace(
    "</p:spPr>",
    `${fill}</p:spPr>`,
  );
const panel = (at: Where, fill: string) =>
  shape("", { at: cm(at) }).replace("</p:spPr>", `<a:prstGeom prst="rect"/>${fill}</p:spPr>`);

const P =
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const relation = (type: string, target: string) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/></Relationships>`;
const MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1"/>';
/** A master with a theme: white slides, unless told otherwise. */
const design = (background: string, map = MAP, shapes = "") => ({
  "ppt/presentation.xml": `<p:presentation ${P} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="s1"/></p:sldIdLst><p:sldSz cx="${32 * CM}" cy="${18 * CM}"/></p:presentation>`,
  "ppt/slideLayouts/_rels/layout.xml.rels": relation("slideMaster", "../slideMasters/master.xml"),
  "ppt/slideMasters/master.xml": `<p:sldMaster ${P}><p:cSld><p:bg>${background}</p:bg><p:spTree>${shapes}</p:spTree></p:cSld>${map}</p:sldMaster>`,
  "ppt/slideMasters/_rels/master.xml.rels": relation("theme", "../theme/theme1.xml"),
  "ppt/theme/theme1.xml": `<a:theme ${P}><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme><a:fmtScheme><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:gradFill><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:tint val="4000"/></a:schemeClr></a:gs></a:gsLst></a:gradFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
});
const paper = (name: string) => `<p:bgRef idx="1001"><a:schemeClr val="${name}"/></p:bgRef>`;
const isMarked = async (shapes: string, parts = design(paper("bg1"))) => {
  const { pages } = await readFile(deck([{ shapes }], parts));
  expect(pages[0]?.text).toContain("Text");
  return pages[0]?.lost["doubtful-text"] === 1;
};
const cells = (run: string, fill: string) =>
  frame(
    `<a:tbl><a:tr h="${CM}"><a:tc><a:txBody>${para("Text").replace("<a:rPr/>", `<a:rPr>${run}</a:rPr>`)}</a:txBody><a:tcPr>${fill}</a:tcPr></a:tc></a:tr></a:tbl>`,
    cm(AT),
  );

test("white text everybody sees on a slide gets no mark", async () => {
  const white = rgb("FFFFFF");
  const outline = `<a:ln w="12700">${rgb("000000")}</a:ln>`;
  for (const shapes of [
    label(rgb("C00000")),
    label(white, rgb("1F4E79")),
    label(white, theme("accent1")),
    // One that the theme changes, and one that is no single colour.
    label(white, theme("bg1", '<a:lumMod val="50000"/>')),
    label(white, "<a:gradFill><a:gsLst/></a:gradFill>"),
    label(outline + white),
    label(`${white}<a:effectLst><a:outerShdw/></a:effectLst>`),
    label(
      `${white}<a:effectLst><a:outerShdw blurRad="0" dist="38100">${rgbColour}</a:outerShdw></a:effectLst>`,
    ),
    label(
      `${white}<a:effectLst><a:outerShdw blurRad="0" dist="0" sx="90000" sy="90000">${rgbColour}</a:outerShdw></a:effectLst>`,
    ),
    label(`${white}<a:effectLst><a:glow rad="63500">${rgbColour}</a:glow></a:effectLst>`),
    label(`${white}<a:highlight><a:srgbClr val="003366"/></a:highlight>`),
    // On something else: a panel, a photo, also one that lies below a part of it only.
    panel([1, 4, 14, 4], rgb("1F4E79")) + label(white),
    panel([1, 4, 5, 4], rgb("1F4E79")) + label(white),
    pictureShape("r9", "Foto", cm([0, 0, 32, 18])) + label(white),
    // The head of a table whose colours come from its style, or stand in its cells.
    cells(white, ""),
    cells(white, rgb("1F4E79")),
  ])
    expect([shapes, await isMarked(shapes)]).toEqual([shapes, false]);
  // On a dark slide, on one that is no single colour, and on a band the master draws.
  const text = label(white);
  for (const parts of [
    design(paper("tx1")),
    design(`<p:bgPr>${rgb("102040")}</p:bgPr>`),
    design('<p:bgRef idx="1002"><a:schemeClr val="bg1"/></p:bgRef>'),
    design("<p:bgPr><a:blipFill/></p:bgPr>"),
    design(paper("bg1"), MAP, panel([0, 4, 32, 4], rgb("1F4E79"))),
  ])
    expect(await isMarked(text, parts)).toBe(false);
});

test("text of a slide in the colour of the slide, its shape, its marker or its cell stays, with the mark", async () => {
  const white = rgb("FFFFFF");
  for (const shapes of [
    label(white),
    // As PowerPoint's own palette writes white.
    label(theme("bg1")),
    label(rgb("FAFAFA")),
    label(`${white}<a:effectLst/>`),
    // Named, and with nothing in them.
    label(`<a:ln w="12700"><a:noFill/></a:ln>${white}`),
    label(`${white}<a:effectLst><a:glow rad="0">${rgbColour}</a:glow></a:effectLst>`),
    label(
      `${white}<a:effectLst><a:outerShdw blurRad="0" dist="0">${rgbColour}</a:outerShdw></a:effectLst>`,
    ),
    label(theme("accent1"), theme("accent1")),
    label(`${rgb("000000")}<a:highlight><a:srgbClr val="000000"/></a:highlight>`),
    panel([1, 4, 14, 4], rgb("1F4E79")) + label(rgb("1F4E79")),
    cells(white, white),
    // Something beside it changes nothing.
    panel([20, 4, 5, 4], rgb("1F4E79")) + label(white),
  ])
    expect([shapes, await isMarked(shapes)]).toEqual([shapes, true]);
  expect(await isMarked(label(rgb("102040")), design(`<p:bgPr>${rgb("102040")}</p:bgPr>`))).toBe(
    true,
  );
  expect(await isMarked(label(rgb("000000")), design(paper("tx1")))).toBe(true);
});
