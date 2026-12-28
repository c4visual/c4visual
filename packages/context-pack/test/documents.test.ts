import {
  CONTEXT_PACK_DOCUMENTS_ID,
  contextPack,
  contextPackChunk,
  contextPackJson,
  contextPackMarkdown,
} from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import { locales } from "@c4visual/i18n";
import type { CompanyModel, FileSet } from "@c4visual/model";
import { beforeAll, expect, test } from "vitest";
import { compiledExample, EXAMPLE_FILES } from "./helpers";

// The one chunk that lists the documents (ADR-0013 update 2026-12-28): only when there are any, no texts, no state.

let model: CompanyModel;
beforeAll(async () => {
  ({ model } = await compiledExample());
});

test("lists the documents by key with their kind, department and what they describe", () => {
  const chunk = contextPackChunk(contextPack(model, { locale: "de" }), CONTEXT_PACK_DOCUMENTS_ID);
  expect(chunk?.data).toMatchObject({
    documents: [
      {
        document: "document:edi_stoerungen",
        kind: "system_guide",
        describes: [{ target: "element:edi" }, { target: "interface:erp_edi_bestellung" }],
      },
      {
        document: "document:logistik.lieferung_annehmen",
        kind: "work_instruction",
        department: "org:logistik",
        describes: [{ target: "process:ware_annehmen", step: "annehmen" }],
      },
      {
        document: "document:logistik.wareneingang_testen",
        kind: "test_case",
        department: "org:logistik",
        describes: [{ target: "process:ware_annehmen" }],
      },
    ],
  });
  expect(chunk?.markdown).toContain(
    "\n- Testfall: Wareneingang mit Mindermenge (`document:logistik.wareneingang_testen`) · Testfall · Logistik (`org:logistik`) · ",
  );
});

test("holds no content id, file or address: a new text alone changes nothing in it", () => {
  const renewed = structuredClone(model) as unknown as {
    elements: Record<string, { kind: string }>;
  };
  for (const element of Object.values(renewed.elements)) {
    if (element.kind === "document") Object.assign(element, { content: "f".repeat(40), file: "x" });
  }
  for (const locale of locales) {
    expect(contextPackJson(contextPack(renewed as unknown as CompanyModel, { locale }))).toBe(
      contextPackJson(contextPack(model, { locale })),
    );
  }
});

test("a pack without documents has no trace of them, and is otherwise the same", async () => {
  // The example without its documents: their declarations taken out of the files.
  const bare: FileSet = new Map(
    [...EXAMPLE_FILES].map(([path, text]) => [
      path,
      path.endsWith(".c4v")
        ? text.replace(/^ *document \w+ "[^"]*" \{[\s\S]*?^ *\}\n/gm, "")
        : text,
    ]),
  );
  const without = (await compile(bare)).model;
  for (const locale of locales) {
    const pack = contextPack(without, { locale });
    expect(contextPackMarkdown(pack)).not.toMatch(/documents|Dokumente:/i);
    expect(contextPackJson(pack)).not.toContain('"documents"');
    const full = contextPack(model, { locale });
    expect(full.chunks.slice(1, -1)).toEqual(pack.chunks.slice(1));
  }
});
