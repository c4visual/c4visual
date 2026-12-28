// Which page of a new edition is which page of the old one (#663).
import { expect, test } from "vitest";
import {
  addressesOf,
  type EditionMatch,
  type EditionPage,
  matchEdition,
} from "../src/knowledge/editions.ts";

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

test("an old address never leads to another page", () => {
  // References carry the page number, so both sides have the same keys.
  const old = edition("p", texts(["a", "b", "c"]));
  const now = edition("p", texts(["Neu", "a", "c", "Neu am Ende", "Noch eine"]));
  const { partners, gone } = matchEdition(old, now);
  expect(gone).toEqual(["p2"]);
  const taken = new Set([...old.map(({ key }) => key), "p5"]);
  const addresses = addressesOf(now, partners, taken, (key) => `anders-${key}`);
  expect([...addresses.values()]).toEqual(["anders-p1", "p1", "p3", "p4", "anders-p5"]);
  expect(new Set(addresses.values()).size).toBe(now.length);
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
