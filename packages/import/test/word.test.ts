import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { readWordFile, type WordText } from "../src/index";
import {
  drawing,
  htmlOf,
  inList,
  list,
  lostOf,
  markdownOf,
  numbering,
  p,
  png,
  r,
  read,
  styled,
  TEST_LIMITS,
  tbl,
  tc,
  tr,
  wordFile as wordFileOf,
} from "./word-fixtures";

const fixture = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

const lost = (text: WordText) =>
  Object.fromEntries(text.lost.map(({ kind, count }) => [kind, count]));

const PICTURE = "15734acf1adefd453b256eedf8536be2138e071a8731a3b751c1eeb788d1c2da";

describe("a document saved by Word and by LibreOffice", () => {
  // Title, contents, headings, bold, italic, a link, an arrow of a symbol font, both kinds of list, a picture,
  // a table with merged cells, a footnote, a comment, a text box, a header and a tracked change.
  // LibreOffice writes the one header into two parts, so it is missed twice.
  test.each([
    ["word.docx", 1],
    ["word-strict.docx", 1],
    ["word-libreoffice.docx", 2],
  ] as const)("%s", (name, headers) => {
    const text = readWordFile(fixture(name), TEST_LIMITS);
    expect(text.markdown).toBe(`# Bestellung im ERP anlegen

# Vorbereitung

Öffnen Sie die Transaktion **ME21N** und lesen Sie *vorher* das [Handbuch](https://example.com/handbuch?a=1&b=2) → Seite 2.

# Schritte

1. Lieferant wählen
2. Material eintragen
3. Menge
4. Termin
5. Speichern

![Maske der Bestellung](picture:${PICTURE})

- Punkt eins
- Punkt zwei

## Prüfen

| Nr. | Aktion | Ergebnis |
| --- | --- | --- |
| 1 | Speichern | Meldung erscheint |
| 2 | Drucken |  |

Der zweite Satz mit einer Fußnote.
`);
    expect(text.pictures.map(({ address }) => address)).toEqual([`picture:${PICTURE}`]);
    expect(lost(text)).toEqual({
      text_box: 1,
      footnote: 1,
      comment: 1,
      header_footer: headers,
      table_of_contents: 1,
      tracked_change: 2,
      table_layout: 1,
    });
  });

  test("the same file gives the same answer", () => {
    const [one, two] = [1, 2].map(() => readWordFile(fixture("word.docx"), TEST_LIMITS));
    expect(one).toEqual(two);
  });
});

describe("headings", () => {
  const styles = [
    '<w:style w:type="paragraph" w:default="1" w:styleId="Standard"><w:name w:val="Normal"/></w:style>',
    '<w:style w:type="paragraph" w:styleId="berschrift2"><w:name w:val="heading 2"/><w:basedOn w:val="Standard"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/></w:rPr></w:style>',
    '<w:style w:type="paragraph" w:styleId="Eigene"><w:name w:val="Eigene"/><w:basedOn w:val="berschrift2"/></w:style>',
    '<w:style w:type="paragraph" w:styleId="Titel"><w:name w:val="Title"/></w:style>',
    '<w:style w:type="paragraph" w:styleId="A"><w:name w:val="A"/><w:basedOn w:val="B"/></w:style>',
    '<w:style w:type="paragraph" w:styleId="B"><w:name w:val="B"/><w:basedOn w:val="A"/></w:style>',
  ].join("");

  test("by their style in any language, by a style based on it and by the paragraph itself", () => {
    const body = [
      p("Titel", styled("Titel")),
      p("Zwei", styled("berschrift2")),
      p("Geerbt", styled("Eigene")),
      p("Direkt", '<w:outlineLvl w:val="8"/>'),
      p("Text", `${styled("berschrift2")}<w:outlineLvl w:val="9"/>`),
      p("Kreis", styled("A")),
      p("Unbekannt", styled("gibt es nicht")),
    ].join("");
    expect(markdownOf(body, { styles })).toBe(
      "# Titel\n\n## Zwei\n\n## Geerbt\n\n###### Direkt\n\n**Text**\n\nKreis\n\nUnbekannt\n",
    );
  });

  test("numbers of headings are lost, bullets are none", () => {
    const lists = numbering(list(1, [["decimal", "%1"]]), list(2, [["bullet", "x"]]));
    const body =
      p("Eins", `${styled("berschrift2")}${inList(1)}`) +
      p("Zwei", `${styled("berschrift2")}${inList(2)}`);
    expect(markdownOf(body, { styles, numbering: lists })).toBe("## Eins\n\n## Zwei\n");
    expect(lostOf({ body, styles, numbering: lists })).toEqual({ numbering: 1 });
  });

  test("a picture in a heading follows it", () => {
    const more = {
      styles,
      links: { p: ["image", "a.png"] },
      parts: { "word/a.png": png(1) },
    } as const;
    expect(markdownOf(p(r("Maske") + drawing("p"), styled("berschrift2")), more)).toMatch(
      /^## Maske\n\n!\[]\(picture:[0-9a-f]{64}\)\n$/,
    );
  });
});

describe("bold and italic", () => {
  const styles =
    '<w:style w:type="character" w:styleId="Fett"><w:name w:val="Strong"/><w:rPr><w:b/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Hinweis"><w:name w:val="Hinweis"/><w:rPr><w:b/><w:i/></w:rPr></w:style>';

  test("from the run, its style and the style of its paragraph", () => {
    const body = p(
      r("a ", '<w:rStyle w:val="Fett"/>') +
        r("b ", '<w:b w:val="0"/><w:rStyle w:val="Fett"/>') +
        r("c ", "<w:i/>") +
        r("d", '<w:b w:val="false"/>'),
    );
    expect(markdownOf(body, { styles })).toBe("**a** b *c* d\n");
    expect(markdownOf(p("x", styled("Hinweis")), { styles })).toBe("***x***\n");
    // Bold twice is not bold, as Word shows it.
    expect(markdownOf(p(r("x", '<w:rStyle w:val="Fett"/>'), styled("Hinweis")), { styles })).toBe(
      "*x*\n",
    );
  });

  test("runs that Word cut at random are one word", () => {
    expect(markdownOf(p(r("Wa", "<w:b/>") + r("ren", "<w:b/>") + r("eingang")))).toBe(
      "**Waren**eingang\n",
    );
  });
});

describe("links", () => {
  const link = (attributes: string, text = "hier") =>
    `<w:hyperlink ${attributes}>${r(text)}</w:hyperlink>`;
  const field = (instruction: string, text: string) =>
    `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>${instruction}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r(text)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;

  test("to the web and to a mail address", () => {
    const links = {
      a: ["hyperlink", "https://example.com/a (b)?x=[1]|2"],
      b: ["hyperlink", "mailto:einkauf@example.com"],
    } as const;
    const body = p(
      link('r:id="a" w:anchor="teil"') +
        r(" ") +
        link('r:id="b"', "Mail") +
        r(" ") +
        field(' HYPERLINK "https://example.com/feld" ', "Feld"),
    );
    const markdown = markdownOf(body, { links });
    expect(markdown).toBe(
      "[hier](https://example.com/a%20%28b%29?x=[1]%7C2#teil) [Mail](mailto:einkauf@example.com) [Feld](https://example.com/feld)\n",
    );
    expect(htmlOf(markdown).match(/href="[^"]*"/g)).toHaveLength(3);
  });

  test("an address with spaces behind it, also one that does not break, and one that is too long", () => {
    const links = {
      a: ["hyperlink", "https://example.com/a &#xA0;"],
      b: ["hyperlink", `https://example.com/${"x".repeat(2000)}`],
    } as const;
    const body = p(`${link('r:id="a"', "a")} ${link('r:id="b"', "b")}`);
    expect(markdownOf(body, { links })).toBe("[a](https://example.com/a)b\n");
    expect(lostOf({ body, links })).toEqual({ link: 1 });
  });

  test("a user name and a password in an address stay out, and that is said", () => {
    const links = {
      a: ["hyperlink", "https://erika:geh%40eim@example.com/a?b=1"],
      b: ["hyperlink", "https://erika@example.com/b"],
      c: ["hyperlink", "mailto:erika@example.com"],
      d: ["hyperlink", "https://example.com/@erika"],
    } as const;
    const body = p(
      ["a", "b", "c", "d"].map((id) => link(`r:id="${id}"`, id)).join(r(" ")) +
        r(" ") +
        field(' HYPERLINK "http://u:geheim@example.com/feld" \\l "teil" ', "e"),
    );
    const text = read({ body, links });
    expect(text.markdown).toBe(
      "[a](https://example.com/a?b=1) [b](https://example.com/b) [c](mailto:erika@example.com) [d](https://example.com/@erika) [e](http://example.com/feld#teil)\n",
    );
    expect(lost(text)).toEqual({ link_sign_in: 3 });
  });

  test("a link that shows its own address does not show the password either", () => {
    const links = {
      a: ["hyperlink", "https://erika:geh%40eim@example.com/x"],
      b: ["hyperlink", "https://erika@example.com/y"],
    } as const;
    const markdown = (...runs: string[]) =>
      markdownOf(p(`<w:hyperlink r:id="a">${runs.join("")}</w:hyperlink>`), { links });
    const clean = "[https://example.com/x](https://example.com/x)\n";
    expect(markdown(r("https://erika:geh%40eim@example.com/x"))).toBe(clean);
    // As a person reads it, and cut into runs in the middle of the password.
    expect(markdown(r("https://erika:geh@eim@example.com/x"))).toBe(clean);
    expect(markdown(r("https://eri"), r("ka:geh%4", "<w:noProof/>"), r("0eim@example.com/x"))).toBe(
      clean,
    );
    expect(markdown(r("erika:geh@eim@"))).toBe(clean);
    expect(markdown(r("Portal von Erika (erika@firma.example)"))).toBe(
      "[Portal von Erika (erika@firma.example)](https://example.com/x)\n",
    );
    // A name alone is no secret and may be an address for mail.
    const mail = p(`<w:hyperlink r:id="b">${r("erika@example.com")}</w:hyperlink>`);
    expect(markdownOf(mail, { links })).toBe("[erika@example.com](https://example.com/y)\n");
    // What stands beside the link is the person's own text.
    const beside = p(`${link('r:id="a"', "Portal")}${r(" erika:geh@eim@")}`);
    expect(markdownOf(beside, { links })).toContain("erika:geh@eim@");
  });

  test("anything else keeps its text only", () => {
    const links = {
      a: ["hyperlink", "file:///C:/Daten/plan.xlsx"],
      b: ["hyperlink", "javascript:alert(1)"],
      c: ["hyperlink", "\\\\server\\freigabe"],
      d: ["hyperlink", "data:text/html,x"],
    } as const;
    const body = p(
      [
        link('r:id="a"', "a"),
        link('r:id="b"', "b"),
        link('r:id="c"', "c"),
        link('r:id="d"', "d"),
        link('w:anchor="kapitel"', "e"),
        link('r:id="fehlt"', "f"),
        field(' HYPERLINK \\l "kapitel" ', "g"),
      ].join(""),
    );
    expect(markdownOf(body, { links })).toBe("abcdefg\n");
    expect(lostOf({ body, links })).toEqual({ link: 7 });
  });
});

describe("lists", () => {
  const lists = numbering(
    list(
      1,
      [
        ["decimal", "%1."],
        ["lowerLetter", "%2)"],
      ],
      { 1: "", 2: '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>' },
    ),
    list(3, [
      ["bullet", "x"],
      ["bullet", "o"],
    ]),
    list(4, [["none", ""]]),
  );
  const markdown = (body: string) => markdownOf(body, { numbering: lists });

  test("steps go on behind the picture of a step", () => {
    const body =
      p("A", inList(1)) +
      p("B", inList(1)) +
      p("Bild") +
      p("C", inList(1)) +
      p("", inList(1)) +
      p("E", inList(1));
    expect(markdown(body)).toBe("1. A\n\n2. B\n\n   Bild\n\n3. C\n5) E\n");
  });

  test("levels, and a list that starts anew", () => {
    const body =
      p("A", inList(1)) +
      p("a", inList(1, 1)) +
      p("b", inList(1, 1)) +
      p("B", inList(1)) +
      p("a", inList(1, 1)) +
      p("X", inList(2)) +
      p("Y", inList(2));
    expect(markdown(body)).toBe("1. A\n   1. a\n   2. b\n2. B\n   1. a\n1) X\n2) Y\n");
    expect(lostOf({ body, numbering: lists })).toEqual({ numbering: 3 });
  });

  test("bullets, no list at all and a list the file does not define", () => {
    expect(
      markdown(
        p("A", inList(3)) +
          p("b", inList(3, 1)) +
          p("C", inList(3)) +
          p("D", inList(4)) +
          p("E", inList(0)) +
          p("F", inList(99)),
      ),
    ).toBe("- A\n  - b\n- C\n\nD\n\nE\n\nF\n");
  });

  test("a list that a paragraph style brings along", () => {
    const styles =
      '<w:style w:type="paragraph" w:styleId="Schritt"><w:name w:val="Schritt"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>';
    const body =
      p("A", styled("Schritt")) +
      p("B", styled("Schritt")) +
      p("C", `${styled("Schritt")}${inList(0)}`);
    expect(markdownOf(body, { styles, numbering: lists })).toBe("1. A\n2. B\n\nC\n");
  });

  // The numbers of these cases are the ones Word for Microsoft 365 shows for the same files.
  describe("numbers as Word counts them", () => {
    const steps = list(1, [
      ["decimal", "%1."],
      ["decimal", "%2."],
    ]);
    const using = (num: number, override: string) =>
      `<w:num w:numId="${num}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0">${override}</w:lvlOverride></w:num>`;

    test("a list that takes its levels from a list style", () => {
      const linked =
        '<w:abstractNum w:abstractNumId="2"><w:numStyleLink w:val="Schritte"/></w:abstractNum>';
      const defining = steps[0].replace(
        /<w:abstractNum [^>]*>/,
        '$&<w:styleLink w:val="Schritte"/>',
      );
      const num = '<w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>';
      const body = p("A", inList(2)) + p("a", inList(2, 1)) + p("B", inList(2));
      expect(markdownOf(body, { numbering: linked + defining + num })).toBe(
        "1. A\n   1. a\n2. B\n",
      );
      // Without that style Word shows no numbers either.
      expect(markdownOf(body, { numbering: linked + steps[0] + num })).toBe("A\n\na\n\nB\n");
    });

    test("a list that starts at another number", () => {
      const five = steps[0].replace('<w:start w:val="1"/>', '<w:start w:val="5"/>') + steps[1];
      expect(markdownOf(p("A", inList(1)) + p("B", inList(1)), { numbering: five })).toBe(
        "5. A\n6. B\n",
      );
    });

    test("a list that starts anew at another number, and the first one after it", () => {
      const body = p("A", inList(1)) + p("B", inList(2)) + p("C", inList(2)) + p("D", inList(1));
      const starting = using(2, '<w:startOverride w:val="3"/>');
      expect(markdownOf(body, { numbering: steps.join("") + starting })).toBe(
        "1. A\n3) B\n4) C\n5) D\n",
      );
    });

    test("a list that writes one level its own way counts on", () => {
      const level = (format: string, text: string) =>
        `<w:lvl w:ilvl="0"><w:start w:val="7"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/></w:lvl>`;
      const body = p("A", inList(1)) + p("B", inList(2)) + p("b", inList(2, 1)) + p("C", inList(1));
      const read = (own: string) => ({ body, numbering: steps.join("") + using(2, own) });
      expect(markdownOf(body, read(level("decimal", "%1)")))).toBe("1. A\n2. B\n   1. b\n3. C\n");
      expect(lostOf(read(level("decimal", "%1)")))).toEqual({});
      expect(lostOf(read(level("upperRoman", "%1.")))).toEqual({ numbering: 1 });
      expect(markdownOf(body, read(level("bullet", "x")))).toContain("- B\n");
    });

    test("a list whose first step stands on a lower level", () => {
      const body =
        p("a", inList(1, 1)) + p("b", inList(1, 1)) + p("A", inList(1)) + p("c", inList(1, 1));
      expect(markdownOf(body, { numbering: steps.join("") })).toBe("1. a\n2. b\n2) A\n   1. c\n");
    });

    test("a step in a deleted row does not count, one in a hidden row does", () => {
      const rows = (property: string) =>
        tbl(
          tr(tc(p("A", inList(1))), tc(p("x"))),
          `<w:tr><w:trPr>${property}</w:trPr>${tc(p("weg", inList(1)))}${tc(p("y"))}</w:tr>`,
          tr(tc(p("B", inList(1))), tc(p("z"))),
        );
      const table = (property: string) => markdownOf(rows(property), { numbering: steps.join("") });
      expect(table("<w:del/>")).toBe("| 1. A | x |\n| --- | --- |\n| 2. B | z |\n");
      expect(table("<w:del/><w:hidden/>")).toBe(table("<w:del/>"));
      const nested = tbl(
        `<w:tr><w:trPr><w:del/></w:trPr>${tc(tbl(tr(tc(p("weg", inList(1))))) + p(""))}</w:tr>`,
      );
      expect(markdownOf(nested + p("A", inList(1)), { numbering: steps.join("") })).toBe("1. A\n");
      expect(table("<w:hidden/>")).toBe("| 1. A | x |\n| --- | --- |\n| 3. B | z |\n");
    });
  });
});

describe("tables", () => {
  test("merged cells keep their place, and a table in a cell keeps its text", () => {
    const body = tbl(
      tr(tc(p("A")), tc(p("B")), tc(p("C"))),
      tr(tc(p("breit"), '<w:gridSpan w:val="2"/>'), tc(p("hoch"), '<w:vMerge w:val="restart"/>')),
      tr(tc(p("1")), tc(tbl(tr(tc(p("x")), tc(p("y")))) + p("")), tc(p(""), "<w:vMerge/>")),
    );
    expect(markdownOf(body)).toBe(
      "| A | B | C |\n| --- | --- | --- |\n| breit |  | hoch |\n| 1 | x – y |  |\n",
    );
    expect(lostOf({ body })).toEqual({ table_layout: 2 });
  });

  test("a frame around a note is no table, and an empty one is nothing", () => {
    const body = tbl(tr(tc(p("Achtung") + p("heiß")))) + tbl(tr(tc(p("")), tc(p(""))));
    expect(markdownOf(body)).toBe("Achtung\n\nheiß\n");
  });
});

describe("pictures", () => {
  const links = {
    a: ["image", "media/a.png"],
    b: ["image", "media/b.png"],
    emf: ["image", "media/c.emf"],
    leer: ["image", "media/fehlt.png"],
    groß: ["image", "media/gross.png"],
    fremd: ["image", "https://example.com/zaehler.png"],
  } as const;
  const big = new Uint8Array(TEST_LIMITS.maxPictureBytes + 1);
  big.set(png(1));
  const parts = {
    "word/media/a.png": png(1),
    "word/media/b.png": png(1),
    "word/media/c.emf": new Uint8Array([1, 0, 0, 0, 1, 2, 3]),
    "word/media/gross.png": big,
  };

  test("each content once, with its alternative text but no path of a file", () => {
    const body = p(
      drawing("a", { alt: "Maske [1]" }) +
        drawing("b", { alt: "C:\\Users\\emuster\\Bilder\\maske.png" }) +
        drawing("a", { alt: "Bild1.jpg" }),
    );
    const text = read({ body, links, parts });
    const [picture] = text.pictures;
    expect(text.pictures).toHaveLength(1);
    expect(new Uint8Array(picture?.data ?? [])).toEqual(png(1));
    expect(text.markdown).toBe(
      `![Maske \\[1\\]](${picture?.address})![](${picture?.address})![](${picture?.address})\n`,
    );
  });

  test.each([
    ["A: Startmaske", "A: Startmaske"],
    ["Export als .png", "Export als .png"],
    ["/n vor der Transaktion", "/n vor der Transaktion"],
    ["/SCWM/MON Lagermonitor", "/SCWM/MON Lagermonitor"],
    ["Foto Erika Beispiel.jpg", ""],
    ["Macintosh HD:Users:erika.beispiel:maske.png", ""],
    ["Eigene Bilder/Erika Beispiel/maske.png", ""],
    ["C:\\Users\\Erika Beispiel\\Maske", ""],
    ["D:/Bilder/maske.png", ""],
    ["\\\\server\\Erika Beispiel\\maske", ""],
    ["Eigene Bilder\\Erika Beispiel.jpg", ""],
    ["/home/erika/maske", ""],
    ["file:///C:/maske", ""],
  ])("the alternative text %j", (alt, expected) => {
    const { markdown } = read({ body: p(drawing("a", { alt })), links, parts });
    expect(/^!\[(.*)]\(/.exec(markdown)?.[1]).toBe(expected);
  });

  test.each([
    ["PNG", png(1), true],
    ["JPEG", new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]), true],
    ["WebP", new TextEncoder().encode("RIFF1234WEBPVP8 "), true],
    ["a sound, which is a RIFF file too", new TextEncoder().encode("RIFF1234WAVEfmt "), false],
    ["a GIF", new TextEncoder().encode("GIF89a"), false],
  ])("told by its first bytes: %s", (_, data, isTaken) => {
    const text = read({
      body: p(r("x") + drawing("a")),
      links,
      parts: { "word/media/a.png": data },
    });
    expect(text.pictures).toHaveLength(isTaken ? 1 : 0);
    expect(lost(text)).toEqual(isTaken ? {} : { picture_type: 1 });
  });

  test("an empty picture is a broken one", () => {
    const empty = { "word/media/a.png": new Uint8Array() };
    expect(lostOf({ body: p(r("x") + drawing("a")), links, parts: empty })).toEqual({
      picture_broken: 1,
    });
  });

  test("what cannot be shown is counted", () => {
    const linked = '<w:r><w:drawing><pic:pic><a:blip r:link="fremd"/></pic:pic></w:drawing></w:r>';
    const body = p(
      r("Text") +
        ["emf", "leer", "groß", "fremd", "unbekannt"].map((id) => drawing(id)).join("") +
        linked,
    );
    expect(markdownOf(body, { links, parts })).toBe("Text\n");
    expect(lostOf({ body, links, parts })).toEqual({
      picture_type: 1,
      picture_broken: 2,
      picture_too_large: 1,
      picture_linked: 2,
    });
  });

  test("a cropped picture is there as a whole, and that is said", () => {
    const cut = p(drawing("a", { crop: '<a:srcRect t="12000"/>' }));
    expect(lostOf({ body: cut, links, parts })).toEqual({ picture_cropped: 1 });
    const whole = p(drawing("a", { crop: '<a:srcRect l="0" t="-5"/>' }));
    expect(lostOf({ body: whole, links, parts })).toEqual({});
  });

  test("pictures of older files, and only one of two versions of the same drawing", () => {
    const older = `<w:r><w:pict><v:shape alt="Alt"><v:imagedata r:id="a"/></v:shape></w:pict></w:r>`;
    expect(markdownOf(p(older), { links, parts })).toMatch(/^!\[Alt]\(picture:[0-9a-f]{64}\)\n$/);
    expect(lostOf({ body: p(older), links, parts })).toEqual({});
    const content = drawing("a").replace(/^<w:r>|<\/w:r>$/g, "");
    const either = `<w:r><mc:AlternateContent><mc:Choice Requires="wpg">${content}</mc:Choice><mc:Fallback>${content}</mc:Fallback></mc:AlternateContent></w:r>`;
    expect(markdownOf(p(either), { links, parts }).match(/picture:/g)).toHaveLength(1);
    // Ink that only the picture beside it can show.
    const ink = `<w:r><mc:AlternateContent><mc:Choice Requires="wpi"><w:drawing/></mc:Choice><mc:Fallback>${content}</mc:Fallback></mc:AlternateContent></w:r>`;
    expect(markdownOf(p(ink), { links, parts }).match(/picture:/g)).toHaveLength(1);
  });

  test("the caller names the pictures, or leaves one out", () => {
    const file = { body: p(r("x") + drawing("a")), links, parts };
    const { data } = read(file).pictures[0] ?? {};
    const bytes = readWordFile(
      // Read again, so that the callback sees the file's own bytes.
      wordFileOf(file),
      TEST_LIMITS,
      (picture) => ({ address: "bild-1", size: picture.byteLength }),
    );
    expect(bytes.markdown).toBe("x![](bild-1)\n");
    expect(bytes.pictures).toEqual([{ address: "bild-1", size: data?.byteLength }]);
    const without = readWordFile(wordFileOf(file), TEST_LIMITS, () => "picture_broken");
    expect(without).toEqual({
      markdown: "x\n",
      pictures: [],
      lost: [{ kind: "picture_broken", count: 1 }],
    });
  });
});

describe("what is left out", () => {
  const NAME = "Erika Beispiel";

  test("tracked changes read as if accepted, without who made them", () => {
    const by = `w:id="1" w:author="${NAME}" w:date="2026-01-01T00:00:00Z"`;
    const body =
      p(
        `${r("Der ")}<w:del ${by}><w:r><w:delText>alte</w:delText></w:r></w:del><w:ins ${by}>${r("neue")}</w:ins>${r(" Satz")}`,
      ) +
      p(r("Ein"), `<w:rPr><w:del ${by}/></w:rPr>`) +
      p(r(" Absatz")) +
      tbl(
        tr(tc(p("a")), tc(p("b"))),
        `<w:tr><w:trPr><w:del ${by}/></w:trPr>${tc(p("weg"))}${tc(p("weg"))}</w:tr>`,
      ) +
      p("Schluss", `<w:pPrChange ${by}><w:pPr>${styled("x")}</w:pPr></w:pPrChange>`);
    const text = read({ body });
    expect(text.markdown).toBe(
      "Der neue Satz\n\nEin Absatz\n\n| a | b |\n| --- | --- |\n\nSchluss\n",
    );
    expect(lost(text)).toEqual({ tracked_change: 5 });
    expect(JSON.stringify(text)).not.toContain(NAME);
  });

  test("a paragraph whose end was deleted stays where nothing follows it", () => {
    const joined = "<w:rPr><w:del/></w:rPr>";
    const cell = tbl(tr(tc(p("oben") + p("in der Zelle", joined)), tc(p("daneben"))));
    expect(markdownOf(cell + p("danach"))).toBe(
      "| oben in der Zelle | daneben |\n| --- | --- |\n\ndanach\n",
    );
    expect(markdownOf(p("davor", joined) + tbl(tr(tc(p("a")), tc(p("b")))) + p("danach"))).toBe(
      "davor\n\n| a | b |\n| --- | --- |\n\ndanach\n",
    );
    expect(markdownOf(p("oben") + p("Ein ", joined) + p("Ende", joined))).toBe(
      "oben\n\nEin Ende\n",
    );
    expect(lostOf({ body: p("oben") + p("Ende", joined) })).toEqual({ tracked_change: 1 });
  });

  test("what a left out row or table of contents holds is not missed a second time", () => {
    const inside = p(
      `<w:ins>${r("neu")}</w:ins><w:r><w:commentReference w:id="0"/></w:r>${r("x", "<w:strike/>")}${drawing("a")}`,
      "<w:rPr><w:ins/></w:rPr><w:pPrChange/>",
    );
    const links = { a: ["image", "media/a.png"] } as const;
    const parts = { "word/media/a.png": png(1) };
    const taken: string[] = [];
    const readAll = (body: string, limits = TEST_LIMITS) =>
      readWordFile(wordFileOf({ body: p("Text") + body, links, parts }), limits, (_, part) => {
        taken.push(part);
        return { address: "bild" };
      });
    const row = (property: string) =>
      tbl(
        `<w:tr><w:trPr>${property}</w:trPr>${tc(inside)}${tc(tbl(tr(tc(inside), tc(inside))))}</w:tr>`,
      );
    const contents = `<w:sdt><w:sdtPr><w:docPartGallery w:val="Table of Contents"/></w:sdtPr><w:sdtContent>${inside}</w:sdtContent></w:sdt>`;
    for (const [body, kind] of [
      [row("<w:del/>"), "tracked_change"],
      [row("<w:hidden/>"), "hidden_text"],
      [contents, "table_of_contents"],
    ] as const) {
      const text = readAll(body);
      expect(text).toEqual({ markdown: "Text\n", pictures: [], lost: [{ kind, count: 1 }] });
      // Nor does it count towards the length of the text.
      const long = body.replaceAll("neu", "x".repeat(600));
      expect(readAll(long, { ...TEST_LIMITS, maxTextBytes: 500 }).markdown).toBe("Text\n");
    }
    expect(taken).toEqual([]);
    // A hint and the instruction of a field are not counted themselves, so what stands in them is.
    const mark = '<w:r><w:commentReference w:id="0"/></w:r>';
    const hint = `<w:sdt><w:sdtPr><w:showingPlcHdr/></w:sdtPr><w:sdtContent>${p(`<w:ins>${r("Klicken")}</w:ins>${mark}`)}</w:sdtContent></w:sdt>`;
    expect(lost(readAll(hint) as WordText)).toEqual({ tracked_change: 1, comment: 1 });
    const character = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
    const instruction = (text: string) => `<w:r><w:instrText>${text}</w:instrText></w:r>`;
    const date = p(
      `${character("begin")}<w:ins>${instruction(" DATE ")}</w:ins>${mark}${character("separate")}${r("Montag")}${character("end")}`,
    );
    expect(readAll(date)).toMatchObject({
      markdown: "Text\n\nMontag\n",
      lost: [
        { kind: "comment", count: 1 },
        { kind: "tracked_change", count: 1 },
      ],
    });
    // Also in what is left out within them, which is not counted there.
    const author = `<w:sdt><w:sdtPr><w:dataBinding w:xpath="/ns1:coreProperties[1]/ns0:creator[1]"/></w:sdtPr><w:sdtContent>${mark}</w:sdtContent></w:sdt>`;
    const field = `${character("begin")}${instruction(" AUTHOR ")}${character("separate")}${mark}${character("end")}`;
    for (const inner of [author, field, `<w:del>${r("weg")}</w:del>${mark}`]) {
      const outer = `<w:sdt><w:sdtPr><w:showingPlcHdr/></w:sdtPr><w:sdtContent>${p(inner)}</w:sdtContent></w:sdt>`;
      expect(lost(readAll(outer) as WordText), inner).toMatchObject({ comment: 1 });
    }
    expect(lost(readAll(p(author + field)) as WordText)).toEqual({ property_field: 2 });
    // A field that begins in such a row and goes on behind it leaves out what everybody sees.
    const across = tbl(
      `<w:tr><w:trPr><w:hidden/></w:trPr>${tc(p(character("begin") + instruction(" TOC ") + character("separate")))}</w:tr>`,
      tr(tc(p(r("1 Zweck") + character("end")))),
    );
    expect(lost(readAll(across) as WordText)).toEqual({ hidden_text: 1, table_of_contents: 1 });
    // What stands behind them counts again.
    const behind = readAll(row("<w:del/>") + contents + inside);
    expect(behind.lost).toContainEqual({ kind: "comment", count: 1 });
    expect(taken).toEqual(["word/media/a.png"]);
  });

  test("a sentence that was moved stands in its new place only", () => {
    const moved = r("Der Satz. ");
    const body =
      p(`${r("Vorher. ")}<w:moveFrom>${moved}</w:moveFrom>${r("Weiter.")}`) +
      p(moved, "<w:rPr><w:moveFrom/></w:rPr>").replace(moved, `<w:moveFrom>${moved}</w:moveFrom>`) +
      p(`<w:moveTo>${moved}</w:moveTo>${r("Schluss.")}`);
    expect(read({ body }).markdown).toBe("Vorher. Weiter.\n\nDer Satz. Schluss.\n");
    expect(lost(read({ body }))).toEqual({ tracked_change: 4 });
  });

  describe("a table of contents", () => {
    const entries = (format = "") => p("Inhaltsverzeichnis", format) + p("1 Zweck 2", format);

    test("in Word's content control", () => {
      const control = (gallery: string) =>
        `<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="${gallery}"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent>${entries()}</w:sdtContent></w:sdt>`;
      const body = control("Table of Contents") + p("Text");
      expect(markdownOf(body)).toBe("Text\n");
      expect(lostOf({ body })).toEqual({ table_of_contents: 1 });
      expect(markdownOf(control("Cover Pages"))).toBe("Inhaltsverzeichnis\n\n1 Zweck 2\n");
    });

    test("by the styles of its lines, which have an English name in every language", () => {
      const styles = [
        ["Inhaltsverzeichnisberschrift", "TOC Heading"],
        ["Verzeichnis1", "toc 1"],
        ["Abbildungsverzeichnis", "table of figures"],
        ["Eigenes", "toc eigenes"],
      ]
        .map(
          ([id, name]) =>
            `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/></w:style>`,
        )
        .join("");
      const body =
        p("Inhaltsverzeichnis", styled("Inhaltsverzeichnisberschrift")) +
        p("1 Zweck 2", styled("Verzeichnis1")) +
        p("Bild 1", styled("Abbildungsverzeichnis")) +
        p("Text", styled("Eigenes"));
      expect(markdownOf(body, { styles })).toBe("Text\n");
      expect(lostOf({ body, styles })).toEqual({ table_of_contents: 1 });
    });
  });

  test("text that a style hides; two styles that hide cancel each other out, as in Word", () => {
    const style = (type: string, id: string, vanish: string) =>
      `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${id}"/><w:rPr>${vanish}</w:rPr></w:style>`;
    const styles =
      style("paragraph", "Notiz", "<w:vanish/>") +
      style("character", "Intern", "<w:vanish/>") +
      style("character", "Offen", '<w:vanish w:val="0"/>');
    const run = (text: string, id: string) => r(text, `<w:rStyle w:val="${id}"/>`);
    const both = (body: string) => [markdownOf(body, { styles }), lostOf({ body, styles })];
    expect(both(p("sichtbar") + p("geheim", styled("Notiz")))).toEqual([
      "sichtbar\n",
      { hidden_text: 1 },
    ]);
    expect(both(p(r("sichtbar") + run("geheim", "Intern")))).toEqual([
      "sichtbar\n",
      { hidden_text: 1 },
    ]);
    const inHidden = run("beide", "Intern") + run("geheim", "Offen");
    expect(both(p(inHidden + r(" direkt", '<w:vanish w:val="0"/>'), styled("Notiz")))).toEqual([
      "beide direkt\n",
      { hidden_text: 1 },
    ]);
  });

  test("properties, headers, footers and comments", () => {
    const links = {
      h: ["header", "header1.xml"],
      f: ["footer", "footer1.xml"],
      c: ["comments", "comments.xml"],
    } as const;
    const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const parts = {
      "docProps/core.xml": `<x>${NAME}</x>`,
      "word/header1.xml": `<w:hdr ${w}>${p(NAME)}</w:hdr>`,
      "word/footer1.xml": `<w:ftr ${w}>${p("")}</w:ftr>`,
      "word/comments.xml": `<w:comments ${w}><w:comment w:author="${NAME}">${p(NAME)}</w:comment></w:comments>`,
    };
    const body = p(
      `${r("Text")}<w:r><w:commentReference w:id="0"/></w:r>`,
      '<w:sectPr><w:headerReference r:id="h"/><w:footerReference r:id="f"/></w:sectPr>',
    );
    const text = read({ body, links, parts });
    expect(text.markdown).toBe("Text\n");
    // The footer is empty, so nothing of it is missed.
    expect(lost(text)).toEqual({ comment: 1, header_footer: 1 });
    expect(JSON.stringify(text)).not.toContain(NAME);
  });

  test("names and paths that Word fills in, hints, and hidden text", () => {
    const body = [
      p(`${r("Von ")}<w:fldSimple w:instr=" AUTHOR \\* MERGEFORMAT ">${r(NAME)}</w:fldSimple>`),
      p(`${r("Stand ")}<w:fldSimple w:instr=" DATE ">${r("1.2.")}</w:fldSimple>`),
      `<w:sdt><w:sdtPr><w:dataBinding w:xpath="/ns1:coreProperties[1]/ns0:creator[1]"/></w:sdtPr><w:sdtContent>${p(NAME)}</w:sdtContent></w:sdt>`,
      `<w:sdt><w:sdtPr><w:showingPlcHdr/></w:sdtPr><w:sdtContent>${p("Klicken Sie hier")}</w:sdtContent></w:sdt>`,
      `<w:sdt><w:sdtPr/><w:sdtContent>${p("Feld")}</w:sdtContent></w:sdt>`,
      p(r("sichtbar") + r(NAME, "<w:vanish/>") + r(NAME, "<w:vanish/>")),
    ].join("");
    const text = read({ body });
    expect(text.markdown).toBe("Von\n\nStand 1.2.\n\nFeld\n\nsichtbar\n");
    expect(lost(text)).toEqual({ property_field: 2, hidden_text: 1 });
  });

  test("text boxes, shapes, charts, diagrams, equations, files and notes", () => {
    const shape = (content: string) =>
      `<w:r><w:drawing><a:graphic>${content}</a:graphic></w:drawing></w:r>`;
    const body = p(
      [
        r("Text"),
        shape(
          `<wps:wsp><wps:txbx><w:txbxContent>${p("im Kasten")}</w:txbxContent></wps:txbx></wps:wsp>`,
        ),
        shape("<wps:wsp/>"),
        shape("<c:chart/>"),
        shape("<dgm:relIds/>"),
        "<m:oMathPara><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath></m:oMathPara>",
        '<w:r><w:object><v:shape><v:imagedata r:id="x"/></v:shape><o:OLEObject ProgID="Excel.Sheet.12"/></w:object></w:r>',
        '<w:r><w:object><o:OLEObject ProgID="Equation.3"/></w:object></w:r>',
        '<w:r><w:pict><v:rect o:hr="t"/></w:pict></w:r>',
        '<w:r><w:footnoteReference w:id="2"/></w:r><w:r><w:endnoteReference w:id="2"/></w:r>',
        '<w:r><w:sym w:font="Wingdings" w:char="F0FC"/><w:sym w:font="Webdings" w:char="F021"/></w:r>',
        r("alt", "<w:strike/>") + r("es", "<w:strike/>"),
        r("2", '<w:vertAlign w:val="superscript"/>'),
      ].join(""),
    );
    const text = read({ body });
    expect(text.markdown).toBe("Text✓altes2\n");
    expect(lost(text)).toEqual({
      text_box: 1,
      shape: 1,
      chart: 1,
      diagram: 1,
      equation: 2,
      embedded_file: 1,
      footnote: 2,
      symbol: 1,
      strikethrough: 1,
      raised_lowered: 1,
    });
  });

  test("characters that neither Markdown nor the database can hold", () => {
    const text =
      "<w:r><w:t>a&#x7F;b&#x85;c&#x90;d\uFEFFe</w:t><w:softHyphen/><w:t>f&#xAD;g</w:t><w:tab/><w:t>h</w:t><w:br/><w:t>i</w:t></w:r>";
    expect(markdownOf(p(text))).toBe("abcdefg h\\\ni\n");
  });
});
