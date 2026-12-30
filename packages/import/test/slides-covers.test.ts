// What lies over a text of a slide (#753): left out below a shape that hides all of it, marked below one that hides a part.
import { expect, test } from "vitest";
import { deck, frame, para, pictureShape, readFile, shape, webPicture } from "./document-reading";

const CM = 360_000;
type Where = readonly [number, number, number, number];
/** Places in centimetres, on a slide of 32 by 18. */
const cm = (at: Where) => at.map((one) => one * CM) as unknown as Where;
const SHOW = `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="s1"/></p:sldIdLst><p:sldSz cx="${32 * CM}" cy="${18 * CM}"/></p:presentation>`;

const read = async (shapes: string, more: { notes?: string; after?: string } = {}) => {
  const { pages } = await readFile(
    deck([{ shapes, notes: more.notes }], { "ppt/presentation.xml": SHOW }),
  );
  const { text, title, lost } = pages[0] as (typeof pages)[number];
  return { text, title, lost };
};

const BLACK = '<a:solidFill><a:srgbClr val="000000"/></a:solidFill>';
interface BarOptions {
  readonly fill?: string;
  readonly form?: string;
  readonly turn?: string;
  readonly style?: string;
  readonly id?: number;
  readonly more?: string;
}
/** A shape without a text, black unless told otherwise. */
const bar = (at: Where, options: BarOptions = {}) => {
  const { fill = BLACK, form = "rect", turn = "", style = "", id = 9, more = "" } = options;
  const [x, y, wide, high] = cm(at);
  return `<p:sp${more}><p:nvSpPr><p:cNvPr id="${id}" name="bar"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm${turn}><a:off x="${x}" y="${y}"/><a:ext cx="${wide}" cy="${high}"/></a:xfrm><a:prstGeom prst="${form}"/>${fill}<a:ln><a:solidFill><a:srgbClr val="00FF00"><a:alpha val="10000"/></a:srgbClr></a:solidFill></a:ln></p:spPr>${style}</p:sp>`;
};
const AT: Where = [2, 5, 10, 1.5];
const name = shape(para("Geheimer Name"), { at: cm(AT) });
const HIDDEN = { text: "", title: null, lost: { "unseen-text": 1 } };
const MARKED = { text: "Geheimer Name", title: null, lost: { "doubtful-text": 1 } };
const SEEN = { text: "Geheimer Name", title: null, lost: {} };

test("a name wholly below a black rectangle is left out and counted, below one in part it is marked", async () => {
  expect(await read(name + bar(AT))).toEqual(HIDDEN);
  expect(await read(name + bar([1, 4, 14, 4]))).toEqual(HIDDEN);
  expect(await read(name + bar([2, 5, 4, 1.5]))).toEqual(MARKED);
  // Drawn before it, beside it, or only touching it.
  expect(await read(bar(AT) + name)).toEqual(SEEN);
  expect(await read(name + bar([2, 6.45, 10, 3]))).toEqual(SEEN);
});

test("only a fill that lets nothing through hides a text, wherever it is said", async () => {
  const colour = (alpha?: number) =>
    `<a:srgbClr val="FFFFFF">${alpha === undefined ? "" : `<a:alpha val="${alpha}"/>`}</a:srgbClr>`;
  const solid = (alpha?: number) => `<a:solidFill>${colour(alpha)}</a:solidFill>`;
  const fade = (a?: number, b?: number) =>
    `<a:gradFill><a:gsLst><a:gs pos="0">${colour(a)}</a:gs><a:gs pos="100000">${colour(b)}</a:gs></a:gsLst></a:gradFill>`;
  const styled = (idx: number) =>
    `<p:style><a:lnRef idx="1"/><a:fillRef idx="${idx}"><a:schemeClr val="accent1"/></a:fillRef></p:style>`;
  const under = (options: BarOptions) => read(name + bar(AT, options));
  for (const options of [
    { fill: solid(100_000) },
    { fill: fade() },
    { fill: "<a:pattFill><a:fgClr/></a:pattFill>" },
    { fill: "", style: styled(1) },
    { fill: "", more: ' useBgFill="1"' },
  ])
    expect(await under(options)).toEqual(HIDDEN);
  for (const options of [
    { fill: solid(90_000) },
    { fill: fade(undefined, 0) },
    { fill: '<a:blipFill><a:blip r:embed="none"/></a:blipFill>' },
  ])
    expect((await under(options)).lost).toMatchObject({ "doubtful-text": 1 });
  for (const options of [
    { fill: "<a:noFill/>", style: styled(1) },
    { fill: "", style: styled(0) },
    { fill: "" },
    // A marker pen, and a place to click on.
    { fill: solid(40_000) },
    { fill: solid(0) },
  ])
    expect(await under(options)).toEqual(SEEN);
});

test("a picture, a table, a chart or a pen over a text leaves it there with a mark, and one in the empty half of its box takes nothing away", async () => {
  const body = shape(para("Ein Satz"), { at: cm([2, 5, 20, 8]) });
  const picture = pictureShape("r9", "Bild", cm([2, 5, 20, 8]));
  const pen = `<p:contentPart><p14:xfrm xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><a:off x="${2 * CM}" y="${5 * CM}"/><a:ext cx="${CM}" cy="${CM}"/></p14:xfrm></p:contentPart>`;
  for (const over of [
    picture,
    pictureShape("r9", "Bild", cm([12, 6, 9, 6])),
    frame("<a:tbl><a:tr/></a:tbl>", cm([2, 5, 20, 8])),
    pen,
  ]) {
    const { text, lost } = await read(body + over);
    expect(text).toContain("Ein Satz");
    expect(lost).toMatchObject({ "doubtful-text": 1 });
  }
  // With a colour of its own behind it a picture lets nothing through.
  expect((await read(name + picture.replace("</p:spPr>", `${BLACK}</p:spPr>`))).lost).toMatchObject(
    {
      "unseen-text": 1,
    },
  );
});

test("the places are those the slide shows: turned, in groups, and with round corners", async () => {
  const upright = ' rot="5400000"';
  // Ten by one and a half, turned by a quarter around its middle.
  expect(await read(name + bar(AT, { turn: upright }))).toEqual(MARKED);
  expect(await read(name + bar([6.25, 0.75, 1.5, 10], { turn: upright }))).toEqual(HIDDEN);
  // Its box reaches over the name, and the bar itself does not.
  expect(await read(name + bar([9, 3.5, 12, 0.2], { turn: ' rot="2700000"' }))).toEqual(SEEN);
  expect(await read(name + bar(AT, { form: "ellipse" }))).toEqual(MARKED);
  expect(await read(name + bar([0, 3, 14, 5.5], { form: "ellipse" }))).toEqual(HIDDEN);
  expect(await read(name + bar([1.5, 4.5, 11, 2.5], { form: "roundRect" }))).toEqual(HIDDEN);
  expect(await read(name + bar([1, 4, 12, 4], { form: "frame" }))).toEqual(MARKED);

  // The group stands at the name and shows its shapes at double size.
  const group = (inner: string, fill = "", more = "") =>
    `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="20" name="g"${more}/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="${2 * CM}" y="${5 * CM}"/><a:ext cx="${10 * CM}" cy="${2 * CM}"/><a:chOff x="0" y="0"/><a:chExt cx="${5 * CM}" cy="${CM}"/></a:xfrm>${fill}</p:grpSpPr>${inner}</p:grpSp>`;
  expect(await read(name + group(bar([0, 0, 5, 1])))).toEqual(HIDDEN);
  expect(await read(name + group(bar([0, 0, 2, 1])))).toEqual(MARKED);
  expect(await read(name + group(bar([0, 0, 5, 1], { fill: "<a:grpFill/>" }), BLACK))).toEqual(
    HIDDEN,
  );
  // Switched off, it hides nothing, and nobody sees what stands in it.
  expect(await read(name + group(bar([0, 0, 5, 1]), "", ' hidden="1"'))).toEqual(SEEN);
  expect(await read(group(name, "", ' hidden="1"'))).toEqual(HIDDEN);
});

test("what an animation moves or takes away hides nothing for good", async () => {
  const timed = async (id: number) => {
    const slide = `${name}${bar(AT, { id: 9 })}</p:spTree></p:cSld><p:timing><p:spTgt spid="${id}"/></p:timing><p:cSld><p:spTree>`;
    return read(slide);
  };
  expect(await timed(9)).toEqual(MARKED);
  expect(await timed(2)).toEqual(MARKED);
  expect(await timed(77)).toEqual(HIDDEN);
});

test("a text that runs out of its box stays, with a mark", async () => {
  const long =
    "Dieser Satz steht in einem viel zu kleinen Kasten und läuft unten aus ihm heraus. ".repeat(3);
  const at = cm([2, 5, 6, 1]);
  const { text, lost } = await read(shape(para(long), { at }) + bar([2, 5, 6, 1]));
  expect([text, lost]).toEqual([long.trim(), { "doubtful-text": 1 }]);
  // The bar is as large as the text.
  expect((await read(shape(para(long), { at }) + bar([-1, -10, 20, 40]))).lost).toEqual({
    "unseen-text": 1,
  });
  const cell = (words: string) => `<a:tc><a:txBody>${para(words)}</a:txBody></a:tc>`;
  const table = frame(
    `<a:tbl><a:tr h="${CM}">${cell("Gerät")}${cell("Kennwort")}</a:tr><a:tr h="${3 * CM}">${cell("Terminal")}${cell("1234")}</a:tr></a:tbl>`,
    cm([2, 5, 10, 2]),
  );
  expect((await read(table + bar([2, 5, 10, 2]))).lost).toEqual({ "doubtful-text": 1 });
  expect(await read(table + bar([1, 2, 12, 9]))).toEqual({ ...HIDDEN });
});

test("a title and a place of the layout are looked at as well, and a note stays whatever is drawn over it", async () => {
  const title = shape(para("Titel"), { role: "title", at: cm([1, 1, 20, 3]) });
  expect(await read(title + bar([1, 1, 20, 3]))).toEqual(HIDDEN);
  // Its place stands in the layout, in the upper left corner.
  const body = shape(para("vom Layout"), { role: "body", index: "7" });
  expect((await read(body + bar([-12, -12, 24, 24]))).lost).toEqual({ "unseen-text": 1 });
  const notes = `${para("Sagen")}</p:txBody></p:sp>${bar([0, 0, 20, 20])}<p:sp><p:txBody>`;
  expect(await read("", { notes })).toMatchObject({
    text: "## Notizen / Notes\n\nSagen",
    lost: { "doubtful-text": 1 },
  });
});

/** A line from one place to another, so many points thick; `fill`: what stands inside its outline. */
const stroke = (
  at: Where,
  points: number,
  options: { form?: string; more?: string; flip?: string } = {},
) => {
  const [x, y, wide, high] = cm(at);
  const { form = "line", more = BLACK, flip = "" } = options;
  return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="9" name="line"/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm${flip}><a:off x="${x}" y="${y}"/><a:ext cx="${wide}" cy="${high}"/></a:xfrm><a:prstGeom prst="${form}"/><a:ln w="${points * 12_700}">${more}</a:ln></p:spPr></p:cxnSp>`;
};

test("a line as thick as letters over a text marks it, and so does a thick outline; a thin one is an underline", async () => {
  const under = async (over: string) => (await read(name + over)).lost;
  const isMarked = { "doubtful-text": 1 };
  // The text is 18 points high, its middle at 5.75 cm.
  expect(await under(stroke([2, 5.75, 10, 0], 18))).toMatchObject(isMarked);
  expect(await under(stroke([1, 4, 12, 3.5], 14))).toMatchObject(isMarked);
  expect(await under(stroke([1, 4, 12, 3.5], 14, { flip: ' flipV="1"' }))).toMatchObject(isMarked);
  expect(await under(stroke([1, 5.75, 14, 6], 16, { form: "ellipse" }))).toMatchObject(isMarked);
  // It has the colour of its style.
  const styled = stroke([2, 5.75, 10, 0], 18, { more: "" }).replace(
    "</p:cxnSp>",
    '<p:style><a:lnRef idx="1"/></p:style></p:cxnSp>',
  );
  expect(await under(styled)).toMatchObject(isMarked);
  // An outline of a frame without a fill, whose lower edge goes through the text.
  const frameOf = (points: number) =>
    stroke([1, 2, 14, 3.75], points, { form: "rect" }).replace("<a:ln", "<a:noFill/><a:ln");
  expect(await under(frameOf(16))).toMatchObject(isMarked);
  for (const over of [
    stroke([2, 5.75, 10, 0], 3),
    stroke([2, 9, 10, 0], 18),
    // It goes from the lower left to the upper right, and the text stands in the upper left corner of its box.
    stroke([4, 3, 28, 15], 14, { flip: ' flipV="1"' }),
    stroke([2, 5.75, 10, 0], 18, { more: "<a:noFill/>" }),
    stroke([2, 5.75, 10, 0], 18, {
      more: '<a:solidFill><a:srgbClr val="FFFF00"><a:alpha val="40000"/></a:srgbClr></a:solidFill>',
    }),
    frameOf(1),
    // A bent connector, of which only the box around it reaches over the text, and a ring around it.
    stroke([1, 4, 12, 3.5], 14, { form: "bentConnector3" }),
    stroke([-4, 1, 24, 9.5], 14, { form: "ellipse" }),
    // Without a colour and a style nobody draws it.
    stroke([2, 5.75, 10, 0], 18, { more: "" }),
  ])
    expect(await under(over)).not.toHaveProperty("doubtful-text");
});

test("a picture below a shape that hides a part of it comes as a whole, and the page says so", async () => {
  const pictureOf = async (over: string) => {
    const { pages, pictures } = await readFile(
      deck(
        [
          {
            shapes: pictureShape("r9", "Bildschirm", cm([2, 2, 20, 12])) + over,
            relations: { r9: ["image", "../media/a.png"] },
          },
        ],
        { "ppt/presentation.xml": SHOW, "ppt/media/a.png": webPicture(3) },
      ),
    );
    return { count: pictures.length, covered: pages[0]?.lost["picture-covered"] };
  };
  expect(await pictureOf(bar([5, 5, 6, 1]))).toEqual({ count: 1, covered: 1 });
  for (const over of [
    "",
    // Beside it, a frame around a part of it, a marker pen, and the number of a step.
    bar([22, 2, 5, 5]),
    bar([5, 5, 6, 1], { fill: "<a:noFill/>" }),
    bar([5, 5, 6, 1], { fill: BLACK.replace("/>", '><a:alpha val="40000"/></a:srgbClr>') }),
    // An arrow and a dot.
    bar([5, 5, 6, 1], { form: "rightArrow" }),
    bar([5, 5, 0.6, 0.6], { form: "ellipse" }),
    bar([5, 5, 1, 1]).replace("</p:sp>", `<p:txBody>${para("1")}</p:txBody></p:sp>`),
  ])
    expect(await pictureOf(over)).toEqual({ count: 1, covered: undefined });
});

test("a slide full of shapes over each other is read in no time", async () => {
  const many = Array.from({ length: 800 }, () => name + bar([2, 5, 4, 1.5])).join("");
  const { lost } = await read(many);
  expect(lost).toEqual({ "doubtful-text": 800 });
});
