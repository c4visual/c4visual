// The pages of a zip (#661): folders become the tree, links between its pages work, and a zip made to do harm is refused before anything is unpacked.
import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { commonFolder, treeOf } from "../src/zip-pages/tree";
import { pictureName, readFile, refusal, webPicture, zipOf } from "./document-reading";

const html = (title: string, body: string) =>
  `<!doctype html><title>${title}</title><body><main>${body}</main>`;
const key = (path: string) =>
  createHash("sha256").update(`a.zip/${path}`).digest("hex").slice(0, 32);
const paths = (paths: readonly string[]) => treeOf(paths).map(({ path, above }) => [path, above]);

test("a page stands below the one that stands for its folder: its index, its namesake beside it, or the folder itself", () => {
  expect(
    paths([
      "b/seite10.html",
      "b/seite2.html",
      "index.html",
      "a/x.html",
      "a/README.md",
      "c.html",
      "c/d/y.html",
    ]),
  ).toEqual([
    ["index.html", null],
    ["a/README.md", null],
    ["a/x.html", "a/README.md"],
    ["b/", null],
    ["b/seite2.html", "b/"],
    ["b/seite10.html", "b/"],
    ["c.html", null],
    ["c/d/", "c.html"],
    ["c/d/y.html", "c/d/"],
  ]);
  expect(paths(["index/index.html", "index/a.html"])).toEqual([
    ["index/index.html", null],
    ["index/a.html", "index/index.html"],
  ]);
});

test("the folder every file lies in is no part of the paths: its name often holds a version", async () => {
  expect(commonFolder(["w-1/a/x", "w-1/a/y"])).toBe("w-1/a/");
  expect(commonFolder(["w/a", "wx/b"])).toBe("");
  const { pages } = await readFile(
    zipOf({
      "wiki-2.4/a.html": html("A", "x"),
      "wiki-2.4/bilder/b.png": webPicture(1),
      "__MACOSX/a": "x",
    }),
  );
  expect(pages).toMatchObject([{ kind: "entry", path: "a.html", above: null, title: "A" }]);
});

test("links between its pages work however they are written, and others lead where they did", async () => {
  const links = [
    "b.html#oben",
    "b",
    "./unter/../b.html",
    "/B.html",
    "unter/",
    "https://a.example/b",
  ];
  const body = [...links, "weg.html", "file:///c:/x"]
    .map((to) => `<p><a href="${to}">x</a></p>`)
    .join("");
  const { pages } = await readFile(
    zipOf({ "a.html": html("A", body), "b.html": html("B", "b"), "unter/c.html": html("C", "c") }),
  );
  const to = [...(pages[0]?.text ?? "").matchAll(/\]\((.*?)\)/g)].map(([, address]) => address);
  expect(to.slice(0, 6)).toEqual([
    ...[0, 1, 2, 3].map(() => `page:${key("b.html")}`),
    `page:${key("unter/")}`,
    "https://a.example/b",
  ]);
  // Of the page that is not there the app shows the text alone.
  expect(to[6]).toMatch(/^page:/);
  expect(to).toHaveLength(7);
});

test("a Markdown page goes the same way: its facts, its tables, its links, and nothing that runs", async () => {
  const text = [
    ...["---", 'title: "Lager & Platz"', "draft: false", "---", ""],
    ...[
      "Siehe [Zone](zone.md) und ![Maske](bild.png).",
      "",
      "| a | b |",
      "|---|---|",
      "| 1 | 2 |",
      "",
    ],
    ...[
      "<script>alert(1)</script>",
      "",
      '<b onclick="x()">fett</b> [x](javascript:alert(1)) ~~alt~~',
      "",
    ],
    "- eins\n  - zwei",
  ].join("\n");
  const { pages, pictures } = await readFile(
    zipOf({ "lager.md": text, "zone.md": "# Zone\n\nText", "bild.png": webPicture(1) }),
  );
  expect(pages).toMatchObject([
    { path: "lager.md", title: "Lager & Platz", tables: 1, lost: { strikethrough: 1 } },
    { path: "zone.md", title: "Zone", text: "Text", lost: {} },
  ]);
  expect(pages[0]?.text).toContain(
    `Siehe [Zone](page:${key("zone.md")}) und ![Maske](picture:${pictureName(1)}).`,
  );
  expect(pages[0]?.text).toContain("| 1 | 2 |");
  expect(pages[0]?.text).toContain("**fett** x");
  expect(pages[0]?.text).toContain("- eins\n  - zwei");
  expect(pages[0]?.text).not.toContain("alert");
  expect(pictures).toEqual([webPicture(1)]);
});

test("older alphabets are read, in a page and in the names of the files", async () => {
  const page = Buffer.from(html("Größe", "Übergröße"), "latin1");
  const { pages } = await readFile(
    zipOf({ "a.html": page, "b.md": Buffer.from("Straße", "latin1") }),
  );
  expect(pages.map(({ title, text }) => [title, text])).toEqual([
    ["Größe", "Übergröße"],
    ["b", "Straße"],
  ]);
  // As a German Windows of old writes "Prüfung": one byte for the ü, and no word about its alphabet.
  const file = Buffer.from(zipOf({ "PrXfung.html": html("P", "x") }));
  for (let at = file.indexOf("PrXfung"); at !== -1; at = file.indexOf("PrXfung"))
    file[at + 2] = 0x81;
  expect((await readFile(new Uint8Array(file))).pages[0]).toMatchObject({ path: "Prüfung.html" });
});

test("what is hidden, a picture that is missing and files of other kinds are counted", async () => {
  const { pages, lost } = await readFile(
    zipOf({
      "a.html": html("A", '<p hidden>geheim</p><p>da <img src="weg.png"><img src="b.svg"></p>'),
      ...{
        "b.svg": "<svg/>",
        "style.css": "x",
        "handbuch.pdf": "%PDF",
        "c.docx": "x",
        "d.xlsx": "x",
      },
    }),
  );
  expect(lost).toEqual({ "documents-inside": 3 });
  expect(pages[0]).toMatchObject({
    ...{ text: "da" },
    lost: { "unseen-text": 1, "picture-missing": 1, "picture-type": 1 },
  });
});

test("a page nobody could show costs that page and not the zip", async () => {
  const deep = `${"<div>".repeat(600)}x`;
  const { pages } = await readFile(zipOf({ "a.html": html("A", deep), "b.html": html("B", "b") }));
  expect(pages).toMatchObject([
    { path: "a.html", title: "a.html", text: "", lost: { "unreadable-text": 1 } },
    { path: "b.html", text: "b", lost: {} },
  ]);
});

test("without wanted pictures none is read and none is missing", async () => {
  const file = zipOf({
    "a.html": html("A", '<p>da <img src="b.png"></p>'),
    "b.png": webPicture(1),
  });
  const { pages } = await readFile(file, { take: undefined as never });
  expect(pages[0]).toMatchObject({ text: "da", lost: {} });
});

const page = html("A", "a");
test.each([
  ["a way out of its folder", { "../a.html": page }],
  ["a way out inside a path", { "a/../../b.html": page }],
  ["a way out as Windows writes it", { "a\\..\\..\\b.html": page }],
  ["an absolute path", { "/etc/a.html": page }],
  ["a drive", { "C:\\a.html": page }],
  ["a zip in the zip", { "a.html": page, "b.ZIP": "x" }],
  ["a zip that is called a page", { "a.html": zipOf({ "b.html": page }) }],
])("%s is refused", async (_, files: Record<string, string | Uint8Array>) => {
  expect(await refusal(zipOf(files))).toBe("unsafe-zip");
});

/** The zip with bytes changed at a place in the directory's record of its first file. */
function changed(file: Uint8Array, offset: number, ...bytes: number[]): Uint8Array {
  const data = Buffer.from(file);
  data.set(bytes, data.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + offset);
  return new Uint8Array(data);
}

test("a symbolic link, a password and a second file over the same bytes are refused", async () => {
  const file = zipOf({ "a.html": page, "b.html": page });
  expect(await refusal(file)).toBe("read");
  // The upper half of the outer attributes is the mode of the file on Unix.
  expect(await refusal(changed(file, 40, 0xff, 0xa1))).toBe("unsafe-zip");
  expect(await refusal(changed(file, 8, 1))).toBe("encrypted");
  const second = Buffer.from(file).lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  const over = Buffer.from(file);
  over.writeUInt32LE(0, second + 42);
  expect(await refusal(new Uint8Array(over))).toBe("damaged");
});

test("limits count what the zip says of itself, before anything is unpacked", async () => {
  const many = zipOf({ "a.html": page, "b.png": "x", "c.html": page });
  expect(await refusal(many, { zip: { files: 2, unpackedBytes: 1e6 } })).toBe("too-many-files");
  const bomb = zipOf({ "a.html": page, "b.png": "x".repeat(200_000) });
  expect(await refusal(bomb, { zip: { files: 9, unpackedBytes: 100_000 } })).toBe(
    "unpacked-too-large",
  );
  // One that says too little is damaged: nothing is unpacked beyond what it says.
  expect(await refusal(changed(zipOf({ "a.html": page }), 24, 5, 0, 0, 0))).toBe("damaged");
});

test("a zip without pages, a help file of old and anything else say what they are", async () => {
  expect(await refusal(zipOf({ "a.pdf": "%PDF" }))).toBe("zip-without-pages");
  expect(await refusal(new Uint8Array(Buffer.from("ITSF\x03\0\0\0")))).toBe("old-help");
  expect(await refusal(new Uint8Array(Buffer.from("PK\x03\x04 and then nothing")))).toBe("damaged");
  expect(await refusal(new Uint8Array(Buffer.from("Hallo")))).toBe("type");
  expect(await refusal(new Uint8Array())).toBe("type");
});
