// Which page of a new edition is which page of the old one (#663).
import { expect, test } from "vitest";
import { type EditionMatch, type EditionPage, matchEdition } from "../src/knowledge/editions.ts";

/** Pages as a reader sends them: the key comes from the number, as the reference does. */
const edition = (
  side: string,
  pages: readonly (Partial<EditionPage> & { readonly text: string | null })[],
): EditionPage[] =>
  pages.map(({ text, ...page }, at) => ({
    key: `${side}${at + 1}`,
    parent: null,
    title: `Seite ${at + 1}`,
    number: at + 1,
    textHash: text,
    ...page,
  }));

const names = (count: number) => Array.from({ length: count }, (_, at) => `Text ${at + 1}`);
const texts = (all: readonly string[]) => all.map((text) => ({ text }));
const counts = ({ same, changed, added, gone }: EditionMatch) => [
  same.length,
  changed.length,
  added.length,
  gone.length,
];

/** 50 pages, then one inserted at the front, one changed and one removed. */
function fifty(named: boolean) {
  const old = names(50);
  const now = ["Neu", ...old];
  now[30] = "Geändert";
  now.splice(41, 1);
  // A title goes with its page, not with its place.
  const titled = (all: readonly string[]) =>
    all.map((text) => ({
      text,
      ...(named ? { title: text === "Geändert" ? "Über Text 30" : `Über ${text}` } : {}),
    }));
  return { old: edition("o", titled(old)), now: edition("n", titled(now)) };
}

test.each([
  ["with titles of their own", true],
  ["named after their page number only", false],
])("50 pages %s, one inserted at the front, one changed, one removed", (_, named) => {
  const { old, now } = fifty(named);
  const match = matchEdition(old, now);
  expect(counts(match)).toEqual([48, 1, 1, 1]);
  expect(match.added).toEqual(["n1"]);
  expect(match.changed).toEqual(["n31"]);
  expect(match.gone).toEqual(["o41"]);
  // Moved by one, and behind the removed one back at its place.
  expect(["n2", "n31", "n41", "n42", "n50"].map((key) => match.partners.get(key))).toEqual([
    "o1",
    "o30",
    "o40",
    "o42",
    "o50",
  ]);
});

test("the same edition once more is the same, and one with nothing in common is new", () => {
  const old = edition("o", texts(names(20)));
  expect(counts(matchEdition(old, edition("n", texts(names(20)))))).toEqual([20, 0, 0, 0]);
  // As many pages as before say nothing while no page is found.
  const other = edition("n", texts(names(20).map((text) => `Anders ${text}`)));
  expect(counts(matchEdition(old, other))).toEqual([0, 0, 20, 20]);
  expect(counts(matchEdition([], old))).toEqual([0, 0, 20, 0]);
  expect(counts(matchEdition(old, []))).toEqual([0, 0, 0, 20]);
});

test("pages that changed places are the same ones", () => {
  const old = edition("o", texts(["a", "b", "c", "d"]));
  const match = matchEdition(old, edition("n", texts(["c", "a", "d", "b"])));
  expect(counts(match)).toEqual([4, 0, 0, 0]);
  expect([...match.partners.values()]).toEqual(["o3", "o1", "o4", "o2"]);
});

test("a text that stands there twice finds nobody; its place does", () => {
  const blank = "Diese Seite ist leer.";
  const old = edition("o", texts(["a", blank, "b", blank, "c"]));
  const match = matchEdition(old, edition("n", texts(["Neu", "a", blank, "b", blank, "c"])));
  expect(counts(match)).toEqual([5, 0, 1, 0]);
  expect(match.partners.get("n3")).toBe("o2");
  expect(match.partners.get("n5")).toBe("o4");
});

test("without as many pages between two neighbours nobody is guessed", () => {
  const old = edition("o", texts(["a", "x", "y", "b"]));
  const match = matchEdition(old, edition("n", texts(["a", "z", "b"])));
  expect(counts(match)).toEqual([2, 0, 1, 2]);
});

test("neighbours that changed places have nothing between them", () => {
  const old = edition("o", texts(["a", "x", "b"]));
  expect(counts(matchEdition(old, edition("n", texts(["b", "y", "a"]))))).toEqual([2, 0, 1, 1]);
});

test("the first and the last page are found beside their one neighbour", () => {
  const old = edition("o", texts(["Titel 7. Ausgabe", "a", "b", "Impressum 2025"]));
  const match = matchEdition(
    old,
    edition("n", texts(["Titel 8. Ausgabe", "a", "b", "Impressum 2026"])),
  );
  expect(counts(match)).toEqual([2, 2, 0, 0]);
  expect(match.partners.get("n1")).toBe("o1");
  expect(match.partners.get("n4")).toBe("o4");
});

test("a title counts below the same page only, and what is found helps the pages below it", () => {
  const side = (key: string, change: string) => [
    { key: `${key}1`, parent: null, title: "Einkauf", textHash: `e${change}` },
    { key: `${key}2`, parent: `${key}1`, title: "Überblick", textHash: `eu${change}` },
    { key: `${key}3`, parent: null, title: "Verkauf", textHash: `v${change}` },
    { key: `${key}4`, parent: `${key}3`, title: "Überblick", textHash: `vu${change}` },
  ];
  // Everything changed, and the chapters changed places: only the titles tell.
  const [one, two, three, four] = side("n", " neu") as [
    EditionPage,
    EditionPage,
    EditionPage,
    EditionPage,
  ];
  const match = matchEdition(side("o", ""), [three, four, one, two]);
  expect(Object.fromEntries(match.partners)).toEqual({ n1: "o1", n2: "o2", n3: "o3", n4: "o4" });
  expect(counts(match)).toEqual([0, 4, 0, 0]);
});

test("a chapter with another name is found by its place, and its pages by their titles then", () => {
  const side = (key: string, name: string, change: string): EditionPage[] => [
    { key: `${key}1`, parent: null, title: "Anfang", textHash: "a" },
    { key: `${key}2`, parent: null, title: name, textHash: null },
    { key: `${key}3`, parent: null, title: "Ende", textHash: "z" },
    { key: `${key}4`, parent: `${key}2`, title: "Anlegen", textHash: `an${change}` },
    { key: `${key}5`, parent: `${key}2`, title: "Ändern", textHash: `äe${change}` },
  ];
  const now = side("n", "Beschaffung", " neu");
  // One more page below it, so that counting finds nothing there.
  now.push({ key: "n6", parent: "n2", title: "Löschen", textHash: "l" });
  const match = matchEdition(side("o", "Einkauf", ""), now);
  expect(match.partners.get("n2")).toBe("o2");
  expect([match.partners.get("n4"), match.partners.get("n5")]).toEqual(["o4", "o5"]);
  expect(match.added).toEqual(["n6"]);
});

/** A book from an outline: „Einkauf: Anlegen, Ändern“ is a chapter with two pages below it; ' behind a title: its text changed. */
const book = (side: string, outline: readonly string[]): EditionPage[] =>
  outline.flatMap((line) => {
    const [chapter = "", rest] = line.split(": ");
    const page = (written: string, parent: string | null) => ({
      key: `${side} ${parent ?? ""}/${written.replaceAll("'", "")}`,
      parent,
      title: written.replaceAll("'", ""),
      textHash: `${parent === null ? chapter : ""}${written}`,
    });
    const top = page(chapter, null);
    return [top, ...(rest?.split(", ") ?? []).map((one) => page(one, top.key))];
  });
const title = (key: string | undefined) => key?.split("/").at(-1);
const pairs = ({ partners }: EditionMatch) =>
  Object.fromEntries([...partners].map(([now, before]) => [title(now), title(before)]));

test("what a title says goes before what a place says", () => {
  const old = book("o", ["Anfang: eins, zwei, drei", "Einkauf: Anlegen, Ändern, Löschen", "Ende"]);
  // The chapter has another name, one page is new and one is gone: as many pages as before, each one place further.
  const now = book("n", [
    "Anfang: eins, zwei, drei",
    "Beschaffung: Überblick, Anlegen', Ändern'",
    "Ende",
  ]);
  expect(pairs(matchEdition(old, now))).toMatchObject({
    Beschaffung: "Einkauf",
    Anlegen: "Anlegen",
    Ändern: "Ändern",
  });
});

test("a page that moved to another chapter with another text leaves its address to nobody", () => {
  const old = book("o", ["A: a1, Anlegen, a2", "B: b1, b2"]);
  const now = book("n", ["A: a1, Etwas anderes, a2", "B: b1, Anlegen', b2"]);
  const match = matchEdition(old, now);
  expect(pairs(match)).not.toHaveProperty("Etwas anderes");
  expect(match.gone.map(title)).toEqual(["Anlegen"]);
});

test("a page that moved away leaves its place to nobody", () => {
  const old = edition("o", texts(["a", "m", "b"]));
  const match = matchEdition(old, edition("n", texts(["a", "x", "b", "m"])));
  expect(match.partners.get("n4")).toBe("o2");
  expect(match.added).toEqual(["n2"]);
});

test("one page that two manuals share says nothing about all the others", () => {
  const manual = (side: string, name: string) =>
    edition(
      side,
      ["1", "2", "leer", "4", "5", "6"].map((at) => ({
        text: at === "leer" ? at : `${name} ${at}`,
        title: at === "leer" ? "Leer" : `${name}, Teil ${at}x`,
      })),
    );
  expect(counts(matchEdition(manual("o", "Presse"), manual("n", "Lager")))).toEqual([1, 0, 5, 5]);
});

test("pages with one text keep their address beside a page that is found", () => {
  const old = edition("o", texts(["A", "Leer", "Leer", "Z"]));
  const match = matchEdition(old, edition("n", texts(["A", "Leer", "Leer", "Neu", "Z"])));
  expect(counts(match)).toEqual([4, 0, 1, 0]);
  expect(match.added).toEqual(["n4"]);
});

test("two pages with one title below one page are nobody's partner by it, and no old page gets two", () => {
  const old = book("o", ["A: Überblick, x", "B"]);
  const now: EditionPage[] = [
    ...book("n", ["A: Überblick', y, z"]),
    { key: "zweite", parent: "n /A", title: "Überblick", textHash: "zwei" },
    ...book("n", ["B"]),
  ];
  const { partners } = matchEdition(old, now);
  expect(partners.has("zweite")).toBe(false);
  expect(new Set(partners.values()).size).toBe(partners.size);
});

test("a title is read without regard to case, spaces and how an umlaut is written", () => {
  const old = edition("o", [
    { text: "a", title: "Über  Aufträge " },
    { text: "z", title: "Z" },
  ]);
  const now = edition("n", [
    { text: "b", title: "U\u0308ber aufträge" },
    { text: "neu", title: "Neu" },
    { text: "z", title: "Z" },
  ]);
  expect(matchEdition(old, now).partners.get("n1")).toBe("o1");
});

test("a number that only ends like the page's own is part of the title", () => {
  // „Meldung 4711“ on page 11 and on page 1 of the next edition.
  const one = (key: string, number: number, textHash: string) => ({
    key,
    parent: null,
    title: "Meldung 4711",
    number,
    textHash,
  });
  const other = (key: string, count: number) => edition(key, texts(names(count)));
  const match = matchEdition(
    [...other("o", 3), one("alt", 11, "a")],
    [one("neu", 1, "b"), ...other("n", 3)],
  );
  expect(match.partners.get("neu")).toBe("alt");
});

test("a book in which every chapter has another name is found level by level", () => {
  const deep = (side: string, change: string): EditionPage[] => {
    const pages: EditionPage[] = [
      { key: `${side}a`, parent: null, title: "Anfang", textHash: "a" },
    ];
    for (let level = 0; level < 6; level++) {
      const parent = level === 0 ? null : `${side}${level - 1}`;
      pages.push({
        key: `${side}${level}`,
        parent,
        title: `Ebene ${change}`,
        textHash: `${level}${change}`,
      });
      pages.push({
        key: `${side}${level}x`,
        parent: `${side}${level}`,
        title: "Fest",
        textHash: `fest ${level}`,
      });
    }
    return pages;
  };
  expect(counts(matchEdition(deep("o", "alt"), deep("n", "neu")))).toEqual([7, 6, 0, 0]);
});

test("another title or another text is a change, another page number in the title is none", () => {
  const old = edition("o", [
    { text: "a", title: "Kapitel 3, Seite 1" },
    { text: "b", title: "Anlegen" },
    { text: null, title: "Nicht gelesen" },
    { text: "d", title: "Gelesen" },
  ]);
  const now = edition("n", [
    { text: "Neu", title: "Vorwort" },
    { text: "a", title: "Kapitel 3, Seite 2" },
    { text: "b", title: "Anlegen und ändern" },
    { text: null, title: "Nicht gelesen" },
    { text: null, title: "Gelesen" },
  ]);
  const match = matchEdition(old, now);
  expect(match.same).toEqual(["n2", "n4"]);
  expect(match.changed).toEqual(["n3", "n5"]);
});

test("a page that is named by its reference is that one, unless its text stands elsewhere", () => {
  const at = (key: string, text: string, isNamed = true): EditionPage => ({
    ...{ key, parent: null, title: text, textHash: text, isNamed },
  });
  const old = [at("a", "a"), at("b", "b"), at("c", "c"), at("d", "d")];
  const now = [at("b", "a"), at("c", "neu"), at("d", "auch neu", false), at("e", "e")];
  expect(Object.fromEntries(matchEdition(old, now).partners)).toMatchObject({ b: "a", c: "c" });
});

/** Files of a zip as `path: title | text`; without a title they are called after their file. */
const zip = (files: Readonly<Record<string, string>>): EditionPage[] =>
  Object.entries(files).map(([path, said]) => {
    const [title, text] = said.includes(" | ") ? said.split(" | ") : [undefined, said];
    return {
      ...{ key: path, parent: null, title: title ?? path, textHash: text ?? "", isNamed: true },
      isCalledAfterFile: title === undefined,
    };
  });
const partnersOf = (old: Readonly<Record<string, string>>, now: Readonly<Record<string, string>>) =>
  Object.fromEntries([...matchEdition(zip(old), zip(now)).partners].sort());
const itself = (...paths: readonly string[]) =>
  Object.fromEntries(paths.map((path) => [path, path]));

test("a file with the path and the title it had is the same page, wherever its old text stands now", () => {
  const old = { a: "Buchen | eins", b: "Prüfen | zwei", c: "Senden | drei" };
  expect(partnersOf(old, { a: "Buchen | neu", b: "Prüfen | eins", c: "Senden | drei" })).toEqual(
    itself("a", "b", "c"),
  );
  // Two that swap their texts, and a new page that gets the words another one had until it was written.
  expect(partnersOf(old, { a: "Buchen | zwei", b: "Prüfen | eins" })).toEqual(itself("a", "b"));
  expect(partnersOf(old, { a: "Buchen | neu", d: "Ablegen | eins" })).toEqual(itself("a"));
});

test.each<[string, (title: string, at: number) => string]>([
  ["with titles of their own", (title) => `${title} | Text ${title}`],
  ["without titles", (title) => `Text ${title}`],
  ["with the title of the whole manual on each", (title) => `Handbuch | Text ${title}`],
  ["with titles that count", (title, at) => `Kapitel ${at} | Text ${title}`],
  ["with titles that count in steps", (title, at) => `Teil 2.${at}: | Text ${title}`],
  [
    "with a number from the second one on",
    (title, at) => `Übersicht${at > 1 ? ` (${at})` : ""} | Text ${title}`,
  ],
  [
    "with titles that count in words",
    (title, at) =>
      `${["Erster", "Zweiter", "Dritter", "Vierter", "Fünfter"][at - 1]} Teil | Text ${title}`,
  ],
  ["with letters", (title, at) => `Anhang ${"ABCDE"[at - 1]} | Text ${title}`],
  [
    "with Roman numbers",
    (title, at) => `${["I", "II", "III", "IV", "V"][at - 1]}. Teil | Text ${title}`,
  ],
])("numbered files %s go along with their text when one is put in at the front", (_, said) => {
  const files = (titles: readonly string[]) =>
    Object.fromEntries(titles.map((title, at) => [`0${at + 1}`, said(title, at + 1)]));
  const chapters = ["Buchen", "Prüfen", "Senden", "Ablegen"];
  const moved = { "02": "01", "03": "02", "04": "03", "05": "04" };
  expect(partnersOf(files(chapters), files(["Vorwort", ...chapters]))).toEqual(moved);
  // And back, when the first one is taken out.
  expect(partnersOf(files(["Vorwort", ...chapters]), files(chapters))).toEqual(
    Object.fromEntries(Object.entries(moved).map(([now, before]) => [before, now])),
  );
});

test("a numbered file whose text changed takes no address from one that only moved", () => {
  // The last chapter moved and changed: what stands at its old place now is the one before it.
  const old = { "01": "Kapitel 1 | a", "02": "Kapitel 2 | b", "03": "Kapitel 3 | c" };
  const now = { "01": "Kapitel 1 | neu", "02": "Kapitel 2 | a", "03": "Kapitel 3 | b" };
  expect(partnersOf(old, { ...now, "04": "Kapitel 4 | c, geändert" })).toMatchObject({
    "02": "01",
    "03": "02",
  });
});

test("a title that waits at another path goes before the path, when it stands there once", () => {
  // A chapter is put in at the front, and everything was written anew: only the titles tell.
  const old = { "01": "Buchen | a", "02": "Prüfen | b", "03": "Senden | c" };
  const now = {
    "01": "Vorwort | v",
    "02": "Buchen | a'",
    "03": "Prüfen | b'",
    "04": "Senden | c'",
  };
  expect(partnersOf(old, now)).toEqual({ "02": "01", "03": "02", "04": "03" });
  // „Übersicht“ in every folder says nothing against the path of a page that has another title now.
  const folders = { "a/i": "Übersicht | a", "b/i": "Übersicht | b", "c/i": "Lager | c" };
  expect(
    partnersOf(folders, {
      "a/i": "Überblick | a'",
      "b/i": "Übersicht | b'",
      "c/i": "Übersicht | c'",
    }),
  ).toEqual(itself("a/i", "b/i", "c/i"));
});

test("a title that stands there twice is at the same path by chance when everything moved on", () => {
  // The second „Übersicht“ got another title and moved on; at its path stands a new page that is called so, too.
  const old = { "1": "Übersicht | a", "2": "Übersicht | b", "3": "Lager | c" };
  const now = {
    "1": "Übersicht | a",
    "2": "Übersicht | neu",
    "3": "Bestand | b",
    "4": "Lager | c",
  };
  expect(partnersOf(old, now)).toEqual({ "1": "1", "3": "2", "4": "3" });
  // The other way round: the text at its path came from a page that has its title now, and moved on.
  const came = { "1": "Vorwort | v", "2": "Übersicht | a", "3": "Lager | c" };
  expect(
    partnersOf({ "1": "Lager | a", "2": "Übersicht | b", "3": "Übersicht | d" }, came),
  ).toMatchObject({
    "2": "1",
  });
  // Here the page that has its text now stayed where it was, so this one did, too.
  expect(partnersOf(old, { ...old, "2": "Übersicht | neu", "3": "Lager | b" })).toEqual(
    itself("1", "2", "3"),
  );
});

test("words that stood on several pages find nobody, also when all but one of them are found", () => {
  const old = { a: "Buchen | leer", b: "Prüfen | leer", c: "Senden | c" };
  const now = { a: "Buchen | leer", c: "Senden | c", z: "Ablegen | leer" };
  expect(partnersOf(old, now)).toEqual(itself("a", "c"));
});

test("the page of the file is found first, whatever it is called now: the titles below it count only then", () => {
  const manual = (title: string, below: readonly string[], text: string): EditionPage[] => [
    { key: "h.pdf", parent: null, title, textHash: null, isNamed: true },
    ...below.map((name, at) => ({
      ...{ key: `h.pdf#${at + 1}`, parent: "h.pdf", title: name, number: at + 1 },
      textHash: `${text} ${name}`,
    })),
  ];
  // The file is called as its first page was before.
  const { partners } = matchEdition(
    manual("m", ["Anleitung ERP", "Buchen", "Prüfen", "Senden"], "alt"),
    manual("Anleitung ERP", ["Titel", "Neu", "Buchen", "Prüfen", "Auch neu", "Senden"], "neu"),
  );
  expect(Object.fromEntries(partners)).toMatchObject({
    ...{ "h.pdf": "h.pdf", "h.pdf#3": "h.pdf#2", "h.pdf#4": "h.pdf#3", "h.pdf#6": "h.pdf#4" },
  });
});

test("a renamed file keeps its address, also when a new one has its old name", () => {
  const old = { a: "Buchen | eins", b: "Alt | zwei" };
  expect(partnersOf(old, { c: "Buchen | eins", b: "Alt | zwei" })).toEqual({ b: "b", c: "a" });
  expect(partnersOf(old, { a: "Neu | drei", b: "Buchen | eins" })).toMatchObject({ b: "a" });
});

test("20,000 pages, also when every one needs its place, take no time worth naming", () => {
  const all = names(20_000);
  const old = edition("o", texts(all));
  // Every second page changed: each stands between two that are found.
  const now = edition(
    "n",
    texts(["Neu", ...all.map((text, at) => (at % 2 ? `${text} neu` : text))]),
  );
  const start = performance.now();
  expect(counts(matchEdition(old, now))).toEqual([10_000, 10_000, 1, 0]);
  expect(performance.now() - start).toBeLessThan(2000);
});
