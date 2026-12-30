// The text side of the search in documents (#566, #624) as tables: what of a Markdown text is searched, how it is folded,
// which forms a searched word has, and the passage a hit shows. No server and no database;
// `document-search.test.ts` holds the ranking, the index and the privacy, and compares `levelOf` with its SQL twin.
import { describe, expect, test } from "vitest";
import {
  fold,
  foldSearched,
  isHit,
  levelInName,
  levelOf,
  markWords,
  passageOf,
  SEARCH_WORDS_MAX,
  type SearchPiece,
  type SearchWord,
  searchableText,
  searchWords,
} from "../src/documents/search-text.ts";
import { WORD_FORMS } from "./document-search-fixture.ts";

const textOf = (pieces: readonly SearchPiece[] | null) =>
  (pieces ?? []).map(({ text }) => text).join("");
const foundIn = (pieces: readonly SearchPiece[] | null) =>
  (pieces ?? []).filter(({ found }) => found).map(({ text }) => text);
const wordOf = (query: string) => searchWords(query)[0] as SearchWord;
const even = (words: readonly SearchWord[]) => words.map(() => 1);
const passage = (markdown: string, query: string) => {
  const words = searchWords(query);
  return passageOf(searchableText(markdown), words, even(words));
};

describe("fold", () => {
  test.each([
    ["", " "],
    ["Stückliste", " stuckliste "],
    ["  Größe,  Maß! ", " grosse mass "],
    ["Ærø", " aro "],
    ["C_ORDER_ID", " c_order_id "],
    // A sign counts only inside a word, and one of them.
    ["ORA-00942.", " ora-00942 "],
    ["-x- a -- b", " x a b "],
    ["a_-b", " a b "],
    // Any dash is a hyphen, a soft one is none.
    ["E\u2013Mail", " e-mail "],
    ["Gro\u00ADße", " grosse "],
    ["da\u0308nn", " dann "],
  ])("„%s“ is compared as „%s“", (line, text) => {
    expect(fold(line).text).toBe(text);
  });

  test("says of every character where it stood", () => {
    const { text, at } = fold("Gro\u00ADße \u{1D400}b");
    expect(text).toBe(" grosse ab ");
    expect(at).toEqual([0, 0, 1, 2, 4, 4, 5, 7, 7, 9, 10]);
    expect(at).toHaveLength(text.length);
  });

  test.each([
    ["E-Mail und Not-Halt", " e-mail und not-halt email nothalt "],
    ["Ab 5.000 Euro", " ab 5.000 euro 5000 "],
    // Neither a version nor a code is written in one word.
    ["1.2.3 A-1", " 1.2.3 a-1 "],
  ])("„%s“ is searched as „%s“", (line, text) => {
    const folded = foldSearched(line);
    expect(folded.text).toBe(text);
    expect(folded.at).toHaveLength(text.length);
  });
});

describe("searchableText", () => {
  test.each<[what: string, markdown: string, plain: string[], headings: string]>([
    ["a paragraph is one line", "Ein\nAbsatz\r\n\r\nzwei\n", ["Ein Absatz", "zwei"], ""],
    [
      "headings",
      "# Eins\n## Zwei\nText\n#keiner",
      ["Eins", "Zwei", "Text #keiner"],
      " eins \n zwei ",
    ],
    [
      "headings by the line below",
      "Eins\n===\nZwei\nZeilen\n---\nText",
      ["Eins", "Zwei Zeilen", "Text"],
      " eins \n zwei zeilen ",
    ],
    ["a line of dashes alone", "---\n\nText", ["Text"], ""],
    [
      "code keeps its lines and its signs, and a # in it is no heading",
      "Vor\n```sql\nselect * from C_ORDER\n# Hinweis\n```\nNach",
      ["Vor", "select * from C_ORDER", "# Hinweis", "Nach"],
      "",
    ],
    [
      "another fence inside code",
      "~~~\na\n```\nb\n~~~\n# Nach",
      ["a", "```", "b", "Nach"],
      " nach ",
    ],
    ["code nobody closed", "```\noffen\n# auch", ["offen", "# auch"], ""],
    [
      "quotes",
      "> Zitat\n> weiter\n>> tiefer\n\n> # Titel",
      ["Zitat weiter tiefer", "Titel"],
      " titel ",
    ],
    ["lists", "- eins\n- [x] zwei\n  weiter\n1. drei", ["eins", "zwei weiter", "drei"], ""],
    ["tables", "| A | B |\n|---|:-:|\n| eins | **zwei** |", ["A · B", "eins · zwei"], ""],
    [
      "a link by its words",
      "Das [Portal](https://dms.example/geheim) öffnen, siehe [1]",
      ["Das Portal öffnen, siehe [1]"],
      "",
    ],
    [
      "a picture by its description",
      `![Maske im ERP](picture:${"a".repeat(64)}) prüfen`,
      ["Maske im ERP prüfen"],
      "",
    ],
    [
      "emphasis",
      "**fett** _kursiv_ `code` ~~weg~~ C_ORDER_ID 3 * 4 \\*Stern\\*",
      ["fett kursiv code weg C_ORDER_ID 3 * 4 *Stern*"],
      "",
    ],
    [
      "entities",
      "A &amp; B &lt;C&gt; &quot;D&quot;&nbsp;&#228;&#xE4; &auml; &#0;",
      ['A & B <C> "D" ää &auml; &#0;'],
      "",
    ],
    ["a NUL", "a\0b", ["a b"], ""],
    ["nothing", " \n\n", [""], ""],
  ])("%s", (_, markdown, plain, headings) => {
    const text = searchableText(markdown);
    expect(text.plain.split("\n")).toEqual(plain);
    expect(text.headings).toBe(headings);
    // Line n of one is line n of the other.
    expect(text.words).toBe(
      text.plain === "" ? "" : plain.map((line) => foldSearched(line).text).join("\n"),
    );
  });
});

describe("searchWords", () => {
  test.each<[query: string, forms: string[], stems: string[]]>([
    ["Bestellungen", ["bestellungen"], ["bestell"]],
    ["angelegt", ["angelegt"], ["angeleg", "anleg", "anzuleg"]],
    ["genehmigt", ["genehmigt"], ["nehmig"]],
    ["schließen", ["schliessen"], ["schliess", "schluss", "schloss"]],
    // Umlauts either way.
    ["Überprüfung", ["uberprufung", "ueberpruefung"], ["uberpruf", "ueberpruef"]],
    ["ueber", ["ueber", "uber"], ["ueber", "uber"]],
    // Codes as typed.
    ["ORA-00942", ["ora-00942"], ["ora-00942"]],
    ["5.000", ["5.000", "5000"], ["5.000", "5000"]],
    [
      "SAP-System",
      ["sap-system", "sapsystem", "sap system"],
      ["sap-system", "sapsys", "sap system"],
    ],
    // A single digit only where it stands alone.
    ["3", [" 3 "], [" 3 "]],
  ])("the forms and stems of „%s“", (query, forms, stems) => {
    expect(searchWords(query)).toEqual([{ forms, stems }]);
  });

  test.each<[what: string, query: string, words: string[]]>([
    [
      "stop words do not count beside others",
      "Wie buche ich den Wareneingang?",
      ["buche", "wareneingang"],
    ],
    ["stop words alone do", "wie der die", ["wie", "der", "die"]],
    ["codes come first", "Fehler im Beleg ORA-00942", ["ora-00942", "fehler", "beleg"]],
    ["a word counts once", "Fehler FEHLER, fehler", ["fehler"]],
    ["single letters say nothing", "a b", []],
    ["signs say nothing", "% -- ''", []],
    [
      "eight words at most, codes among them wherever they stand",
      "eins zwei drei vier sechs sieben acht neun zehn ME21N",
      ["me21n", "eins", "zwei", "drei", "vier", "sechs", "sieben", "acht"],
    ],
  ])("%s", (_, query, words) => {
    expect(searchWords(query).map(({ forms }) => forms[0])).toEqual(words);
    expect(words.length).toBeLessThanOrEqual(SEARCH_WORDS_MAX);
  });
});

describe("how well a text has a word", () => {
  test.each(WORD_FORMS)("„%s“ in „%s“: %i", (query, text, level) => {
    const { words: folded, plain } = searchableText(text);
    const words = searchWords(query);
    const levels = words.map((word) => levelOf(folded, word, plain));
    expect(Math.min(...levels)).toBe(level);
    expect(foundIn(passage(`${text}\n`, query)).length > 0).toBe(
      levels.some((one, at) => isHit(one, words[at] as SearchWord)),
    );
    expect(words.map((word) => levelOf(" etwas anderes ", word, "Etwas anderes"))).toEqual(
      words.map(() => 0),
    );
  });

  test.each([
    // Another form of a word counts in a name nearly like the word, a shared beginning little.
    ["Bestellungen", "Bestellung anlegen", 4],
    ["stell", "Bestellung anlegen", 3],
    ["Stellen", "Bestellung anlegen", 1],
    ["Bestellung", "Bestellung anlegen", 5],
    ["Inventur", "Bestellung anlegen", 0],
  ])("„%s“ in the name „%s“: %i", (query, name, level) => {
    expect(levelInName(foldSearched(name).text, wordOf(query), name)).toBe(level);
  });
});

describe("the passage", () => {
  test("is the line with most of the words, the first of several, and marks whole words", () => {
    const text =
      "# Buchen\n\nDie Bewegungsart wählen.\n\nMIGO starten, Bewegungsart 101 wählen, dann die Menge erfassen und buchen.\n\nBewegungsart 101 noch einmal.\n";
    const found = passage(text, "Bewegungsart 101");
    expect(textOf(found)).toBe(
      "MIGO starten, Bewegungsart 101 wählen, dann die Menge erfassen und buchen. Bewegungsart 101 noch einmal.",
    );
    expect(foundIn(found)).toEqual(["Bewegungsart", "101", "Bewegungsart", "101"]);
    expect(foundIn(passage("Ohne Bestellfreigabe.", "freigabe"))).toEqual(["Bestellfreigabe"]);
    expect(passage(text, "Inventur")).toBeNull();
  });

  test("a word worth more decides which line it is", () => {
    const words = searchWords("Beleg Menge");
    const text = searchableText("Der Beleg.\n\nDie Menge.\n");
    const long = searchableText(`Der Beleg ${"x ".repeat(60)}\n\nDie Menge ${"y ".repeat(60)}\n`);
    expect(foundIn(passageOf(long, words, [2, 1]))).toEqual(["Beleg"]);
    expect(foundIn(passageOf(long, words, [1, 2]))).toEqual(["Menge"]);
    // A short line is followed by the next ones.
    expect(textOf(passageOf(text, words, [2, 1]))).toBe("Der Beleg. Die Menge.");
  });

  test("of a long line it is the part with the words, cut between words", () => {
    const found = passage(
      `${"vorher ".repeat(100)}der Gabelstapler ${"nachher ".repeat(100)}`,
      "Gabelstapler",
    );
    const text = textOf(found);
    expect(text).toMatch(/^… vorher .*der Gabelstapler nachher .*nachher …$/);
    expect(text.length).toBeLessThan(240);
    expect(foundIn(found)).toEqual(["Gabelstapler"]);
  });

  test("the marks keep every character whole", () => {
    const text = "Vor \u{1D400}\u{1D401}\u{1D402} da\u0308nn Gro\u00ADße.";
    expect(foundIn(passage(text, "abc"))).toEqual(["\u{1D400}\u{1D401}\u{1D402}"]);
    expect(foundIn(passage(text, "große"))).toEqual(["Gro\u00ADße"]);
    expect(foundIn(passage(text, "dann"))).toEqual(["da\u0308nn"]);
    expect(markWords("Große Übersicht", searchWords("uebersicht"))).toEqual([
      { text: "Große ", found: false },
      { text: "Übersicht", found: true },
    ]);
  });
});
