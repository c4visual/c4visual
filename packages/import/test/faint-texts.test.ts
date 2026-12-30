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
const styles = [
  style("Normal", "paragraph", ""),
  style("Banner", "paragraph", `<w:pPr>${shd("1F4E79")}</w:pPr>`),
  style("BannerSmall", "paragraph", '<w:basedOn w:val="Banner"/>'),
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
