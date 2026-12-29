// A presentation as pages of a source (#661): one for each slide, with what whoever sees the show sees, and what the speaker wrote.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  deck,
  deckParts,
  frame,
  para,
  pictureName,
  pictureShape,
  readFile,
  refusal,
  type SlideInput,
  shape,
  webPicture,
} from "./document-reading";
import { zipped } from "./word-fixtures";

const slide = async (input: SlideInput, more = {}) => {
  const read = await readFile(deck([input], more));
  return { ...read, page: read.pages[0] as (typeof read.pages)[number] };
};
const title = shape(para("Titel"), { role: "title", at: [0, 0, 1000, 80] });

test("the slides come in the order of the show, each with its title, its texts and its notes", async () => {
  const { pages } = await readFile(
    deck([
      { shapes: title + shape(para("eins")), notes: para("Sagen: eins") },
      { shapes: shape(para("zwei")), hidden: true },
    ]),
  );
  expect(pages).toEqual([
    {
      ...{ number: 1, kind: "slide", below: null, title: "Titel", tables: 0, lost: {} },
      text: "eins\n\n## Notizen / Notes\n\nSagen: eins",
    },
    {
      ...{ number: 2, kind: "slide", below: null, title: null, tables: 0 },
      ...{ lost: { "hidden-slide": 1 }, text: "zwei" },
    },
  ]);
});

test("texts are read from top to bottom, two columns one after the other, and a group by its place on the slide", async () => {
  const at = (text: string, x: number, y: number) => shape(para(text), { at: [x, y, 300, 40] });
  const group = `<p:grpSp><p:grpSpPr><a:xfrm><a:off x="0" y="450"/><a:ext cx="100" cy="40"/><a:chOff x="0" y="0"/><a:chExt cx="1000" cy="400"/></a:xfrm></p:grpSpPr>${at("unten", 0, 0)}</p:grpSp>`;
  const { page } = await slide({
    shapes:
      group +
      shape(para("Stichwort"), { at: [0, 260, 100, 30] }) +
      shape(para("Erklärung"), { at: [150, 260, 800, 30] }) +
      shape(para("Noch eins"), { at: [0, 300, 100, 30] }) +
      shape(para("Noch eine"), { at: [150, 300, 800, 30] }) +
      at("rechts 2", 600, 210) +
      at("links 1", 0, 100) +
      at("rechts 1", 600, 90) +
      at("links 2", 0, 200) +
      // Its place says the layout.
      shape(para("vom Layout"), { role: "body", index: "7" }),
  });
  expect(page.text.split("\n\n")).toEqual([
    ...["links 1", "links 2", "rechts 1", "rechts 2"],
    // A narrow column names what stands beside it.
    ...["Stichwort", "Erklärung", "Noch eins", "Noch eine", "- vom Layout", "unten"],
  ]);
});

test("lists keep their depth and their numbers, and a body without a sign is no list", async () => {
  const number = '<a:pPr><a:buAutoNum type="arabicPeriod" startAt="3"/></a:pPr>';
  const { page } = await slide({
    shapes: shape(
      para("Punkt") +
        para("darunter", '<a:pPr lvl="1"/>') +
        para("drei", number) +
        para("vier", number) +
        para("Satz", "<a:pPr><a:buNone/></a:pPr>"),
      { role: "body" },
    ),
  });
  expect(page.text).toBe("- Punkt\n  - darunter\n3. drei\n4. vier\n\nSatz");
});

test("a merged cell repeats what stands in it, to the right and downwards", async () => {
  const cell = (text: string, more = "") =>
    `<a:tc${more}><a:txBody>${para(text)}</a:txBody></a:tc>`;
  const row = (...cells: string[]) => `<a:tr>${cells.join("")}</a:tr>`;
  const { page } = await slide({
    shapes: frame(
      `<a:tbl>${row(cell("Halle", ' gridSpan="2"'), cell("", ' hMerge="1"'), cell("Last"))}${row(cell("Nord", ' rowSpan="2"'), cell("A"), cell("10"))}${row(cell("", ' vMerge="1"'), cell("B"), cell("20"))}</a:tbl>`,
    ),
  });
  expect(page).toMatchObject({
    tables: 1,
    text: "| Halle | Halle | Last |\n| --- | --- | --- |\n| Nord | A | 10 |\n| Nord | B | 20 |",
  });
});

test("what nobody sees on the slide is left out and counted: beside it, and switched off", async () => {
  const { page } = await slide({
    shapes:
      shape(para("Entwurf"), { at: [1200, 0, 100, 100] }) +
      shape(para("geheim"), { at: [0, 0, 100, 100], hidden: true }) +
      shape("", { at: [-500, 0, 100, 100] }) +
      shape(para("sichtbar"), { at: [-50, 0, 100, 100] }) +
      shape(para("Fußzeile"), { role: "ftr" }),
  });
  expect(page).toMatchObject({ text: "sichtbar", lost: { "unseen-text": 2 } });
});

test("a cropped picture comes as a whole, and is counted", async () => {
  const crop = (rect: string) =>
    pictureShape("r1", "Bild").replace("</p:blipFill>", `${rect}</p:blipFill>`);
  const read = async (rect: string) =>
    (
      await slide(
        { relations: { r1: ["image", "../media/a.png"] }, shapes: title + crop(rect) },
        { "ppt/media/a.png": webPicture(1) },
      )
    ).page;
  const cut = await read('<a:srcRect r="40000"/>');
  expect(cut.text).toContain(`picture:${pictureName(1)}`);
  expect(cut.lost).toEqual({ "picture-cropped": 1 });
  // Nothing is cut away: zero, or beyond the edge.
  for (const rect of ["<a:srcRect/>", '<a:srcRect l="0" t="-5"/>'])
    expect((await read(rect)).lost).toEqual({});
});

test("a picture comes along with its text, once however often it stands there; one from elsewhere is never fetched", async () => {
  const relations: SlideInput["relations"] = {
    r1: ["image", "../media/a.png"],
    r2: ["image", "https://bild.example/a.png", "External"],
    r3: ["image", "../media/b.emf"],
    r4: ["image", "../media/a.png"],
  };
  const more = { "ppt/media/a.png": webPicture(1), "ppt/media/b.emf": "no picture of the web" };
  const { page, pictures } = await slide(
    {
      ...{ relations },
      shapes: ["r1", "r2", "r3", "r4"].map((id) => pictureShape(id, `Bild [${id}]`)).join(""),
    },
    more,
  );
  expect(pictures).toEqual([webPicture(1)]);
  expect(page.text).toBe(
    `![Bild \\[r1\\]](picture:${pictureName(1)})\n\n![Bild \\[r4\\]](picture:${pictureName(1)})`,
  );
  expect(page.lost).toEqual({ "picture-missing": 1, "picture-type": 1, scanned: 1 });
  const without = await readFile(deck([{ relations, shapes: pictureShape("r1", "x") }], more), {
    take: undefined as never,
  });
  expect(without.pages[0]).toMatchObject({ text: "", lost: { scanned: 1 } });
});

test("charts, drawings, formulas and embedded files are counted, and a raised figure is one", async () => {
  const chart = `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/>`;
  const smart = `<d:relIds xmlns:d="http://schemas.openxmlformats.org/drawingml/2006/diagram"/>`;
  const math = `<a:p><a:r><a:t>E = </a:t></a:r><m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:t>mc</m:t></m:oMath></a:p>`;
  const { page } = await slide({
    shapes:
      frame(chart) +
      frame(smart) +
      frame("<p:oleObj/>") +
      "<p:cxnSp/><p:cxnSp/>" +
      shape(math) +
      shape(`<a:p><a:r><a:t>10</a:t></a:r><a:r><a:rPr baseline="30000"/><a:t>3</a:t></a:r></a:p>`),
  });
  expect(page.lost).toEqual({ chart: 1, drawing: 1, "embedded-file": 1, formula: 1 });
  expect(page.text).toBe("E =\n\n10³");
});

test("a link leads only where a browser may go, and what looks like Markdown is text", async () => {
  const link = (id: string) =>
    `<a:p><a:r><a:rPr><a:hlinkClick r:id="${id}"/></a:rPr><a:t>${id} *x*</a:t></a:r></a:p>`;
  const { page } = await slide({
    shapes: shape(link("r1") + link("r2") + link("r3")),
    relations: {
      ...{ r1: ["hyperlink", "https://a.example/x", "External"] },
      ...{ r2: ["hyperlink", "file:///c:/geheim", "External"], r3: ["slide", "slide1.xml"] },
    },
  });
  expect(page.text).toBe("[r1 \\*x\\*](https://a.example/x)\n\nr2 \\*x\\*\n\nr3 \\*x\\*");
});

test("a link that shows its own address shows it without the password, in the notes, too", async () => {
  const secret = "https://erika:geheim@a.example/x";
  const run = (text: string, id = "r1") =>
    `<a:r><a:rPr><a:hlinkClick r:id="${id}"/></a:rPr><a:t>${text}</a:t></a:r>`;
  const lines = [
    `<a:p>${run(secret)}</a:p>`,
    // PowerPoint cuts a text wherever something about it changed.
    `<a:p>${run("https://erika:ge")}${run("heim@a.example/x")}</a:p>`,
    `<a:p>${run("Zur Anleitung")}</a:p>`,
    // No password, and no link.
    `<a:p>${run("https://a.example/y", "r2")}</a:p>`,
    para("erika:geheim@a.example"),
  ];
  const { page } = await slide({
    shapes: shape(lines.join("")),
    relations: {
      r1: ["hyperlink", secret, "External"],
      r2: ["hyperlink", "https://a.example/y", "External"],
    },
  });
  const clean = "https://a.example/x";
  expect(page.text.split("\n\n")).toEqual([
    ...[`[${clean}](${clean})`, `[${clean}](${clean})`, `[Zur Anleitung](${clean})`],
    ...["[https://a.example/y](https://a.example/y)", "erika:geheim@a.example"],
  ]);
  const parts = deckParts([{ shapes: "", notes: lines[0] }]);
  const relations = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${secret}" TargetMode="External"/></Relationships>`;
  const { pages } = await readFile(
    zipped({ ...parts, "ppt/notesSlides/_rels/slide1.xml.rels": relations }),
  );
  expect(pages[0]?.text).toBe("## Notizen / Notes\n\nhttps://a.example/x");
});

test("the decks of the example are read as their README says", async () => {
  const file = (name: string) =>
    new Uint8Array(
      readFileSync(
        new URL(`../../../examples/knowledge-material/crm-slides/${name}`, import.meta.url),
      ),
    );
  const { pages } = await readFile(file("crm-grundlagen-de.pptx"));
  expect(pages).toHaveLength(8);
  expect(pages[1]?.lost).toEqual({ "unseen-text": 1 });
  expect(pages[5]?.text).toContain("| CRM-E15 | Speicher des Geräts voll | Offline-Paket auf");
  expect(pages[6]?.lost).toEqual({ "hidden-slide": 1 });
  expect(pages[7]).toMatchObject({ title: null, lost: { scanned: 1 } });
  expect((await readFile(file("crm-administration-en.pptx"))).pages).toHaveLength(9);
});

test("a deck that is damaged, has macros, none or too many slides is refused", async () => {
  const parts = deckParts([{ shapes: title }]);
  const types = String(parts["[Content_Types].xml"]);
  const without = { ...parts };
  delete without["ppt/slides/slide1.xml"];
  expect(await refusal(zipped(without))).toBe("damaged");
  expect(await refusal(zipped({ ...parts, "ppt/vbaProject.bin": "x" }))).toBe("macros");
  expect(
    await refusal(
      zipped({
        ...parts,
        "[Content_Types].xml": types.replace(
          "openxmlformats-officedocument.presentationml.presentation",
          "ms-powerpoint.presentation.macroEnabled",
        ),
      }),
    ),
  ).toBe("macros");
  const evil = `<!DOCTYPE x [<!ENTITY a "aaaa">]>${parts["ppt/slides/slide1.xml"]}`;
  expect(await refusal(zipped({ ...parts, "ppt/slides/slide1.xml": evil }))).toBe("damaged");
  expect(await refusal(deck([]))).toBe("empty");
  expect(await refusal(deck([{ shapes: "" }, { shapes: "" }]), { pages: 1 })).toBe(
    "too-many-pages",
  );
});
