// What is left of a text that is pasted from Word, Google Docs or a web page: the rules of the editor's schema are the
// only filter between the clipboard and the text that is saved. Each case is the HTML of a clipboard and the Markdown
// that comes of it.
import { DOMParser as Reader } from "prosemirror-model";
import { expect, test } from "vitest";
import { schema, treeOf } from "../src/features/document-editor/schema";
import { writeMarkdown } from "../src/features/documents/write-markdown";

const HASH = "ab".repeat(32);

function pasted(html: string): string {
  const page = new DOMParser().parseFromString(html, "text/html");
  const doc = Reader.fromSchema(schema).parse(page.body);
  doc.check();
  return writeMarkdown(treeOf(doc));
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
