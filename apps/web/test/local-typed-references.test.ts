// The mapping preview of a local element (#440): it lists the typed references to it (a usage, a
// step's system), never free text that happens to spell its key or a part's key (a description,
// a tag, a property).
import { compile } from "@c4visual/engine";
import type { ElementKey } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { localReviewQueue } from "../src/features/proposals/local-elements";
import { rewrittenReferences } from "../src/features/proposals/map-local";

const TOOL = "element:vertrieb.tool" as ElementKey;

const SYSTEMS = [
  'system erp "ERP" {',
  "  category erp",
  `  description "Ersetzt ${TOOL}, früher auch ${TOOL}.export"`,
  `  tags "${TOOL}"`,
  `  properties { note "${TOOL}.export" }`,
  "}",
  "",
].join("\n");

const VERTRIEB = [
  'department vertrieb "Vertrieb" {',
  '  role innendienst "Innendienst" {',
  "    uses tool",
  "  }",
  '  local system tool "Angebotstool.xlsx" {',
  "    category spreadsheet",
  "  }",
  "}",
  "",
].join("\n");

const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }\n'],
  ["catalog/systems.c4v", SYSTEMS],
  ["departments/vertrieb/vertrieb.c4v", VERTRIEB],
]);

describe("a local element's references", () => {
  test("a real usage counts; a description, tag or property that spells its key does not", async () => {
    const { model, diagnostics } = await compile(FILES);
    const queue = localReviewQueue(model, diagnostics, "de");
    const item = queue.groups.flatMap((group) => group.items).find((i) => i.element.key === TOOL);
    expect(item).toBeDefined();
    if (item === undefined) return;
    expect(item.references.map((element) => element.key)).toEqual(["role:vertrieb.innendienst"]);
    const rows = rewrittenReferences(item, "element:erp" as ElementKey);
    expect(rows.map((row) => [row.element.key, row.path.join("."), row.part ?? null])).toEqual([
      ["role:vertrieb.innendienst", "uses", null],
    ]);
  });
});
