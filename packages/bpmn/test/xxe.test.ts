import { parseBpmn } from "@c4visual/bpmn";
import { BpmnModdle } from "bpmn-moddle";
import { describe, expect, test } from "vitest";
import { declaresDoctype } from "../src/parse";
import { bpmnXml, documentOf } from "./helpers";

// External entities (file and network), a parameter entity and nested entities (billion laughs).
const DTD = `<!DOCTYPE bpmn:definitions [
  <!ENTITY xxe SYSTEM "file:///etc/passwd">
  <!ENTITY remote SYSTEM "http://127.0.0.1:9/evil">
  <!ENTITY % param SYSTEM "http://127.0.0.1:9/evil.dtd">
  %param;
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
]>`;

const BODY = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D">
  <bpmn:process id="P"><bpmn:task id="T" name="&xxe;|&remote;|&lol3;" /></bpmn:process>
</bpmn:definitions>`;

const HOSTILE = `<?xml version="1.0" encoding="UTF-8"?>\n${DTD}\n${BODY}`;

describe("external entities are never resolved", () => {
  test("parseBpmn refuses a document that declares a DOCTYPE", async () => {
    expect(await parseBpmn(HOSTILE)).toEqual({
      ok: false,
      error: { reason: "doctype", message: "BPMN files must not declare a document type" },
      warnings: [],
    });
  });

  // The parser (saxen) searches a comment's `-->` and a processing instruction's `?>` from the
  // `<` itself, so `<!-->`, `<!--->` and `<?>` are complete: the DOCTYPE after one is in the prolog.
  test.each([
    ["an empty processing instruction `<?>`", "<?>", "<?x ?>"],
    ["the comment `<!-->`", "<!-->", "<!-- -->"],
    ["the comment `<!--->`", "<!--->", "<!-- -->"],
    ["text", "text", ""],
    ["another declaration", "<!x>", ""],
    ["a CDATA section", "<![CDATA[x]]>", ""],
  ])("parseBpmn refuses a DOCTYPE behind %s", async (_label, before, after) => {
    for (const declaration of [`<?xml version="1.0"?>`, ""]) {
      const result = await parseBpmn(`${declaration}${before}${DTD}\n${BODY}${after}`);
      expect(!result.ok && result.error.reason, declaration).toBe("doctype");
    }
  });

  test("entity references without a DTD stay literal text", async () => {
    const document = documentOf(await parseBpmn(BODY));
    expect(document.flowNodes[0]?.name).toBe("&xxe;|&remote;|&lol3;");
  });

  test("predefined and numeric character references are decoded as usual", async () => {
    const document = documentOf(
      await parseBpmn(
        bpmnXml(`<bpmn:task id="T" name="Prüfen &amp; Freigeben &#228; &#x2192;" />`),
      ),
    );
    expect(document.flowNodes[0]?.name).toBe("Prüfen & Freigeben ä →");
  });

  // Defense in depth: even without the DOCTYPE guard, bpmn-moddle's XML parser (saxen) skips
  // the DTD and expands no declared entity, so nothing is read and nothing is multiplied.
  test("bpmn-moddle itself ignores the DTD and expands no entity", async () => {
    const { rootElement } = await BpmnModdle().fromXML(HOSTILE);
    const [process] = rootElement.rootElements as { flowElements: { name: string }[] }[];
    expect(process?.flowElements[0]?.name).toBe("&xxe;|&remote;|&lol3;");
  });
});

describe("declaresDoctype", () => {
  test.each([
    ["at the start", "<!DOCTYPE x><x/>"],
    ["after the XML declaration", `<?xml version="1.0"?>\n<!DOCTYPE x SYSTEM "x.dtd"><x/>`],
    ["after a byte order mark", `${String.fromCharCode(0xfeff)}<!DOCTYPE x><x/>`],
    [
      "after comments and processing instructions",
      "<?xml version='1.0'?><!-- a --><?pi b?>\n\t<!-- c -->\r\n<!DOCTYPE x><x/>",
    ],
    ["in lower case", "<!doctype x><x/>"],
    ["after `<?>`, before a later processing instruction", "<?><!DOCTYPE x><x/><?pi ?>"],
    ["after `<!-->`, before a later comment", "<!--><!DOCTYPE x><x/><!-- -->"],
    ["after `<!--->`, before a later comment", "<!---><!DOCTYPE x><x/><!-- -->"],
    ["after a declaration with a quoted `>`", `<!x ">"><!DOCTYPE x><x/>`],
    ["after a declaration with a lone quote", `<!x "><!DOCTYPE x><x/>`],
    ["after text", "text<!DOCTYPE x><x/>"],
    ["that is not closed", "<!DOCTYPE x"],
  ])("finds a DOCTYPE %s", (_label, xml) => {
    expect(declaresDoctype(xml)).toBe(true);
  });

  test.each([
    ["a plain document", BODY],
    [
      "the text inside the document",
      `<x><documentation><![CDATA[<!DOCTYPE x>]]></documentation></x>`,
    ],
    ["the text inside a comment", "<!-- <!DOCTYPE x> --><x/>"],
    ["an unterminated comment", "<!-- <!DOCTYPE x>"],
    ["the text inside a processing instruction", "<?pi <!DOCTYPE x> ?><x/>"],
    ["the text inside a quoted value of a declaration", `<!x "<!DOCTYPE x>"><x/>`],
    ["a declaration after the root's start tag", "<x><!DOCTYPE x></x>"],
    ["a declaration after an end tag", "</x><!DOCTYPE x>"],
    ["an empty string", ""],
  ])("ignores %s", (_label, xml) => {
    expect(declaresDoctype(xml)).toBe(false);
  });
});
