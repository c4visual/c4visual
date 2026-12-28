// What is left of a text that is pasted from Word, Google Docs or a web page: the rules of the editor's schema are the
// only filter between the clipboard and the text that is saved. Each case is the HTML of a clipboard and the Markdown
// that comes of it.
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { expect, test } from "vitest";
import { editorPlugins } from "../src/features/document-editor/commands";
import { docOf, treeOf } from "../src/features/document-editor/schema";
import { type Block, parseMarkdown } from "../src/features/documents/markdown-tree";
import { writeMarkdown } from "../src/features/documents/write-markdown";
import recording from "./word-clipboard.txt?raw";

const HASH = "ab".repeat(32);

/** `behind`: the words of `tree` the cursor stands behind. */
function pasted(html: string, tree: readonly Block[] = [], behind?: string): string {
  const view = new EditorView(null, {
    state: EditorState.create({ doc: docOf(tree), plugins: editorPlugins() }),
  });
  try {
    if (behind !== undefined) {
      let at = 0;
      view.state.doc.descendants((node, pos) => {
        if (node.text === behind) at = pos + behind.length;
      });
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
    }
    // jsdom has no `ClipboardEvent`.
    view.pasteHTML(html, new Event("paste") as ClipboardEvent);
    view.state.doc.check();
    return writeMarkdown(treeOf(view.state.doc));
  } finally {
    view.destroy();
  }
}

test("Word: headings, bold and italic, a table and nothing of its styles", () => {
  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head><meta name=Generator content="Microsoft Word 15"><style><!-- p.MsoNormal {margin:0cm; font-size:11.0pt;} --></style></head>
<body lang=DE style='tab-interval:35.4pt'><!--StartFragment-->
<h1>Ware annehmen<o:p></o:p></h1>
<p class=MsoNormal><span style='mso-fareast-language:EN-US'>Menge <b>genau</b> und <i>sofort</i> prüfen.<o:p></o:p></span></p>
<p class=MsoNormal><b style='mso-bidi-font-weight:normal'><span style='color:red'>Achtung</span></b></p>
<table class=MsoTableGrid border=1 style='border-collapse:collapse'><tr style='mso-yfti-irow:0'>
<td width=302 valign=top style='width:226.55pt'><p class=MsoNormal>Schritt<o:p></o:p></p></td>
<td width=302 valign=top><p class=MsoNormal align=center style='text-align:center'>Ergebnis<o:p></o:p></p></td></tr>
<tr><td><p class=MsoNormal>Scannen</p></td><td><p class=MsoNormal>Grün</p></td></tr></table>
<!--EndFragment--></body></html>`;
  expect(pasted(html)).toBe(
    "# Ware annehmen\n\nMenge **genau** und *sofort* prüfen.\n\n**Achtung**\n\n" +
      "| Schritt | Ergebnis |\n| --- | --- |\n| Scannen | Grün |\n",
  );
});

test("Google Docs: the bold element around everything makes nothing bold", () => {
  const span = (text: string, style = "font-weight:400;font-style:normal") =>
    `<span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;${style};text-decoration:none;white-space:pre-wrap;">${text}</span>`;
  const entry = (text: string) =>
    `<li dir="ltr" style="list-style-type:disc;font-weight:400" aria-level="1"><p dir="ltr" role="presentation">${span(text)}</p></li>`;
  const html = `<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-1">
<h2 dir="ltr">${span("Wofür")}</h2><p dir="ltr">${span("Menge ")}${span("genau", "font-weight:700;font-style:normal")}${span(" und ")}${span("sofort", "font-weight:400;font-style:italic")}${span(" prüfen")}</p><ul>${entry("eins")}${entry("zwei")}</ul></b><br class="Apple-interchange-newline">`;
  expect(pasted(html)).toBe("## Wofür\n\nMenge **genau** und *sofort* prüfen\n\n- eins\n- zwei\n");
});

test("a link leads to the web or to a mailbox only; the words of any other stay", () => {
  expect(
    pasted(
      `<p><a href="https://a.example/b">Seite</a>, <a href="mailto:it@a.example">Mail</a>, <a href="javascript:alert(1)">Falle</a>, <a href=" JaVaScRiPt:alert(1)">noch eine</a>, <a href="data:text/html,x">Daten</a>, <a href="file:///C:/x.docx">Datei</a>, <a href="/hier">hier</a></p>`,
    ),
  ).toBe(
    "[Seite](https://a.example/b), [Mail](mailto:it@a.example), Falle, noch eine, Daten, Datei, hier\n",
  );
});

test("a picture from elsewhere is left out, one of the store stays", () => {
  expect(
    pasted(
      `<p>vor <img src="https://foreign.example/track.png" alt="fremd">nach</p><p><img src="data:image/png;base64,AAAA" alt="Daten"></p><p><img data-picture="${HASH}" src="https://foreign.example/x.png" alt="Maske"></p>`,
    ),
  ).toBe(`vor nach\n\n![Maske](picture:${HASH})\n`);
});

test("a picture of the store is one by its hash only: any other word would become an address of this app", () => {
  const picture = (hash: string) => `<p>vor <img data-picture="${hash}" alt="Maske">nach</p>`;
  for (const hash of ["../../../auth/logout?x", "", HASH.slice(1), `${HASH}0`])
    expect(pasted(picture(hash)), hash).toBe("vor nach\n");
  expect(pasted(picture(HASH.toUpperCase()))).toBe(`vor ![Maske](picture:${HASH})nach\n`);
});

test("a list goes on with its number, and a start that is none is 1", () => {
  const list = (start: string) => `<ol start="${start}"><li><p>vier</p></li><li>fünf</li></ol>`;
  expect(pasted(list("4"))).toBe("4. vier\n5. fünf\n");
  for (const start of ["-3", "x", "1.5", "99999999999"])
    expect(pasted(list(start)), start).toBe("1. vier\n2. fünf\n");
});

test("scripts and styles are not text", () => {
  expect(
    pasted(`<style>p { color: red }</style><script>alert(1)</script><p onclick="x()">Text</p>`),
  ).toBe("Text\n");
});

// ------------------------------------------------------------------------------- lists from Word

/** An entry as Word writes it: the mark is text in a span of its own, the list only a word in the style. */
const entry = (mark: string, text: string, place = "l0 level1 lfo1") =>
  `<p class=MsoListParagraph style='text-indent:-18.0pt;mso-list:${place}'><![if !supportLists]><span style='mso-list:Ignore'>${mark}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span><![endif]>${text}<o:p></o:p></p>\n`;
const line = (text: string) => `<p class=MsoNormal>${text}<o:p></o:p></p>\n`;

const recorded = pasted(recording)
  .split(/Trenner\n+/)
  .slice(0, -1);

/** The cases of the recording in their order, and the text that comes of each; Word has „Trenner“ between two of them. */
const RECORDED: readonly (readonly [string, string])[] = [
  ["bullets", "Vorher\n\n- eins\n- zwei\n- drei\n\nNachher"],
  ["numbers", "Vorher\n\n1. eins\n2. zwei\n3. drei\n\nNachher"],
  [
    "numbers on three levels",
    "1. Ware annehmen\n2. Menge zaehlen\n   1. Karton oeffnen\n   2. Teile zaehlen\n      1. einzeln\n3. Ware einlagern",
  ],
  ["bullets on three levels", "- eins\n  - eins eins\n    - eins eins eins\n- zwei"],
  ["a list that starts at 4", "4. vier\n5. fuenf"],
  [
    "a line break and a second paragraph in a step",
    "4. Lieferschein pruefen\n\n5. Ware scannen\\\n   mit dem Handscanner\n\n   Ein zweiter Absatz zum Scannen.\n\n6. Ware buchen",
  ],
  ["bold words", "- **Achtung:** nur mit Handschuhen\n- **ganz fett**"],
  [
    "Word's own styles for lists",
    "- Aufzaehlung mit Formatvorlage\n\n1. Nummer mit Formatvorlage\n2. zweite Nummer",
  ],
  ["1, 1.1, 1.2, 2", "1. Wareneingang\n   1. Annahme\n   2. Pruefung\n2. Lager"],
  // As before: a heading is no entry of a list, and its number stays text.
  ["numbered headings", "# 1 Zweck\n\n## 1.1 Geltung\n\nText darunter"],
  ["a number and a dot that somebody typed", "1\\. getippt\n\n· getippt"],
  ["a step, then a list of its own", "1. Schritt\n\n- Punkt"],
];

test("the recording of Word's clipboard has these cases", () => {
  expect(recorded).toHaveLength(RECORDED.length);
});

test.each(RECORDED.map(([name, text], at) => [name, text, recorded[at]] as const))(
  "Word's clipboard: %s",
  (_, text, found) => {
    expect(found?.replace(/\u00a0+ ?/g, " ").trim()).toBe(text);
  },
);

test("the issue's example", () => {
  expect(
    pasted(
      line("Vorher") +
        entry("·", "eins") +
        entry("·", "zwei") +
        entry("1.", "drei", "l1 level1 lfo1") +
        entry("2.", "vier", "l1 level1 lfo1"),
    ),
  ).toBe("Vorher\n\n- eins\n- zwei\n\n1. drei\n2. vier\n");
});

test("levels, a list that starts at 4, and one that goes on after another", () => {
  expect(
    pasted(
      entry("4.", "vier") +
        entry("a.", "eins", "l0 level2 lfo1") +
        entry("i.", "ganz unten", "l0 level3 lfo1") +
        entry("b.", "zwei", "l0 level2 lfo1") +
        entry("5.", "fünf") +
        entry("o", "Punkt", "l3 level1 lfo2") +
        entry("6.", "sechs") +
        entry("1.", "neue Zählung", "l0 level1 lfo3"),
    ),
  ).toBe(
    "4. vier\n   1. eins\n      1. ganz unten\n   2. zwei\n5. fünf\n   - Punkt\n6. sechs\n\n1) neue Zählung\n",
  );
});

test("what stands between two steps belongs to the step, behind the last one it does not", () => {
  const steps = entry("1.", "Öffnen") + line("Mehr dazu") + line("&nbsp;") + entry("2.", "Zählen");
  expect(pasted(steps + line("Nachher"))).toBe(
    "1. Öffnen\n\n   Mehr dazu\n\n2. Zählen\n\nNachher\n",
  );
  // A heading ends the list, whose number goes on behind it.
  expect(pasted(`${entry("1.", "eins")}<h2>Teil</h2>${entry("2.", "zwei")}`)).toBe(
    "1. eins\n\n## Teil\n\n2. zwei\n",
  );
});

test("a paragraph that only looks like an entry stays one", () => {
  expect(pasted(line("1. getippt") + line("· getippt"))).toBe("1\\. getippt\n\n· getippt\n");
  // Word says of some paragraphs that they are in no list.
  expect(pasted("<p class=MsoNormal style='mso-list:none'>1. getippt</p>")).toBe("1\\. getippt\n");
});

test("the style of a level says how it counts", () => {
  const levels = `<style><!-- @list l0 {mso-list-id:1;} @list l0:level1
{mso-level-number-format:roman-lower; mso-level-text:"%1\\.";} @list l0:level2 {mso-level-number-format:alpha-lower;}
@list l1:level1 {mso-level-number-format:bullet;} --></style>`;
  expect(
    pasted(
      `<html><head>${levels}</head><body>${entry("iv.", "vier")}${entry("c)", "drei", "l0 level2 lfo1")}${entry("v.", "fünf")}${entry("1", "ein Zeichen", "l1 level1 lfo2")}</body></html>`,
    ),
  ).toBe("4. vier\n\n   3. drei\n\n5. fünf\n\n- ein Zeichen\n");
});

test("what a copy takes that begins or ends inside a list", () => {
  // Word marks the words of an entry that is not copied to its end as no entry.
  expect(pasted(`${entry("1.", "ns")}${entry("2.", "zwei")}<span>dr</span>`)).toBe(
    "1. ns\n2. zwei\n\ndr\n",
  );
  // Without its step, a part of one stands beside the next step, as in a Word file that is brought in.
  expect(pasted(entry("a.", "eins", "l0 level2 lfo1") + entry("2.", "zwei"))).toBe(
    "1. eins\n2. zwei\n",
  );
});

test("the number of an entry is its own: not that of the level above, nor one in the words behind it", () => {
  const styles = `<style>@list l0:level2 {mso-level-number-format:alpha-lower;} @list l0:level3 {mso-level-number-format:roman-lower;}</style>`;
  expect(
    pasted(
      styles +
        entry("1.", "eins") +
        entry("1.a", "A", "l0 level2 lfo1") +
        entry("1.b", "B", "l0 level2 lfo1") +
        entry("1.b.i", "ganz unten", "l0 level3 lfo1") +
        entry("1.b.ii", "noch einer", "l0 level3 lfo1") +
        entry("2.", "zwei"),
    ),
  ).toBe("1. eins\n   1. A\n   2. B\n      1. ganz unten\n      2. noch einer\n2. zwei\n");
  expect(pasted(entry("Schritt 1 (V2)", "eins") + entry("Schritt 2 (V2)", "zwei"))).toBe(
    "1. eins\n2. zwei\n",
  );
});

test("letters without their styles begin anew under each step", () => {
  const letters = entry("a.", "A", "l0 level2 lfo1") + entry("b.", "B", "l0 level2 lfo1");
  expect(pasted(entry("1.", "eins") + letters + entry("2.", "zwei") + letters)).toBe(
    "1. eins\n   1. A\n   2. B\n2. zwei\n   1. A\n   2. B\n",
  );
});

test("a picture as the mark is a bullet; a level without a number is no list", () => {
  const styles = `<style>@list l0:level1 {mso-level-number-format:none;}</style>`;
  expect(pasted(entry('<img src="x.gif">', "eins", "l1 level1 lfo2"))).toBe("- eins\n");
  expect(pasted(styles + entry("", "eins") + entry("Hinweis:", "zwei"))).toMatch(
    /^eins\n\nHinweis:\s+zwei\n$/,
  );
});

test("a heading in a box ends a step, and a space between two words stays", () => {
  expect(pasted(`${entry("1.", "eins")}<div><h2>Teil</h2></div>${entry("2.", "zwei")}`)).toBe(
    "1. eins\n\n## Teil\n\n2. zwei\n",
  );
  expect(pasted(`${entry("1.", "eins")}<b>zwei</b>&nbsp;<i>drei</i>`)).toBe(
    "1. eins\n\n**zwei**\u00a0*drei*\n",
  );
});

test("in the cell of a table an entry keeps its mark: a cell is one line", () => {
  const table = parseMarkdown("| A | B |\n| --- | --- |\n| vor | |\n");
  expect(
    pasted(entry("1.", "eins") + entry("2.", "zwei"), table, "vor").replace(/\u00a0+ ?/g, " "),
  ).toBe("| A | B |\n| --- | --- |\n| vor1. eins 2. zwei |  |\n");
});

test("an entry of a list goes through the same rules as any other text", () => {
  const evil = `<a href="javascript:alert(1)">Falle</a><img src="https://foreign.example/x.png" onerror="x()"><script>alert(1)</script><b>fett</b>`;
  expect(pasted(entry("1.", evil))).toBe("1. Falle**fett**\n");
});
