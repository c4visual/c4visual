import { parseBpmn } from "@c4visual/bpmn";
import { expect, test } from "vitest";
import { exchangeNames } from "../src/exchange-names";

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<!-- name="Bleibt" -->
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="http://a.example">
  <bpmn:process id="name" name="Bleibt nicht" isExecutable="false">
    <bpmn:task id="Task_1" name="Prüfen &amp; buchen&#10;am &quot;Platz&quot;">
      <bpmn:documentation>Mit
        Beleg</bpmn:documentation>
    </bpmn:task>
    <bpmn:task name='a > b' id="Task_2" />
    <bpmn:task id="Task_3" name="" />
    <bpmn:textAnnotation id="T"><bpmn:text>Zettel</bpmn:text></bpmn:textAnnotation>
  </bpmn:process>
</bpmn:definitions>
`;

test("names, notes and descriptions are exchanged, by their place", async () => {
  const seen: string[] = [];
  const next = exchangeNames(XML, (words, place) => {
    if (place === "comment") return undefined;
    seen.push(words);
    return `<${words}>`;
  });
  expect(seen).toEqual(
    expect.arrayContaining(["Bleibt nicht", 'Prüfen & buchen am "Platz"', "Mit Beleg", "Zettel"]),
  );
  expect(seen).not.toContain("Bleibt");
  expect(next).toContain('<!-- name="Bleibt" -->');
  expect(next).toContain('<bpmn:task id="Task_3" name="" />');
  const read = await parseBpmn(next);
  expect(read.ok).toBe(true);
  expect(JSON.stringify(read)).toContain('<Prüfen & buchen am \\"Platz\\">');
  expect(JSON.stringify(read)).toContain("<a > b>");
  expect(next).toContain("<bpmn:text>&#60;Zettel&#62;</bpmn:text>");
});

test("what has no other words stays byte for byte", () => {
  expect(exchangeNames(XML, () => undefined)).toBe(XML);
  expect(exchangeNames(XML, (words) => words)).toBe(XML);
});

test("a name inside another attribute's value is none, and words behind a comment or in CDATA are words", () => {
  const seen: string[] = [];
  const mark = (xml: string) =>
    exchangeNames(xml, (words) => {
      seen.push(words);
      return `${words}!`;
    });
  expect(mark(`<t d='say name="Foo" now' name="Bar"/>`)).toBe(
    `<t d='say name="Foo" now' name="Bar!"/>`,
  );
  expect(mark(`<t x="a name='Foo'" name="Bar"/>`)).toBe(`<t x="a name='Foo'" name="Bar!"/>`);
  expect(mark("<text><![CDATA[Zettel </b> & mehr]]></text><t/>")).toBe(
    "<text>Zettel &#60;/b&#62; &amp; mehr!</text><t/>",
  );
  expect(mark("<text>Eins<!-- c --> zwei</text>")).toBe("<text>Eins zwei!</text>");
  expect(seen).toEqual(["Bar", "Bar", "Zettel </b> & mehr", "Eins zwei"]);
});

test("a comment is handed over line by line, as one", () => {
  const xml = "<!-- Eins, zwei\r\n     drei -->\n<t/>";
  const seen: string[] = [];
  const next = exchangeNames(xml, (words, place) => {
    seen.push(`${place}: ${words}`);
    return words === "drei" ? "three" : undefined;
  });
  expect(seen).toEqual(["comment: Eins, zwei", "comment: drei"]);
  expect(next).toBe("<!-- Eins, zwei\r\n     three -->\n<t/>");
  // Two hyphens would end the comment for a strict reader.
  expect(() => exchangeNames(xml, () => "a -- b")).toThrow('"a -- b" cannot stand in a comment');
});
