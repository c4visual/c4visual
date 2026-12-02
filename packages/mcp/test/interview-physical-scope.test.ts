import { compile } from "@c4visual/engine";
import {
  createInterviewDraftTools,
  type InterviewDraftHost,
  type InterviewToolResult,
} from "@c4visual/mcp";
import { beforeAll, expect, test } from "vitest";

// The interview's read tools never reach the catalog's physical layer (ADR-0042): no `schema:`
// key and no physical name leaves through them, as in the host's catalog summary (ADR-0022 update
// 2026-11-29). A tiny fictional fixture, compiled once per file.

const BASE = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  ["catalog/org.c4v", 'company c "Company" {}'],
  ["catalog/systems.c4v", 'system erp "ERP" {}'],
  [
    "catalog/masterdata.c4v",
    'masterData auftrag "Auftrag" { group kopf "Auftragskopf" { leading erp field nummer "Auftragsnummer" { key } } }\n',
  ],
  [
    "catalog/schemas/erp.c4v",
    [
      'schema erp_dbo "dbo" {',
      "  system erp",
      "  dialect tsql",
      '  table auftrag "AUFTRAG_PHYS_SENTINEL" {',
      "    holds auftrag",
      '    column auftrag "AUFTRAG_COLUMN_SENTINEL" { key  maps auftrag.nummer }',
      '    column auftrag_text "AUFTRAG_TEXT_SENTINEL" {}',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
  ["departments/d/d.c4v", 'department d "Own" { role staff "Staff" }'],
]);
let base: ReturnType<typeof compile> | undefined;
beforeAll(async () => {
  base ??= compile(BASE);
  const compiled = await base;
  // The physical elements exist in the compiled model the host hands over.
  expect(Object.keys(compiled.model.elements).filter((key) => key.startsWith("schema:"))).toEqual(
    expect.arrayContaining(["schema:erp_dbo", "schema:erp_dbo.auftrag"]),
  );
});

async function searchTool() {
  base ??= compile(BASE);
  const current = await base;
  const host: InterviewDraftHost = {
    department: "org:d",
    locale: "de",
    authorize: () => true,
    snapshot: async () => ({ compiled: { ref: "main", result: current }, files: BASE }),
    applyOperation: async () => ({ ok: true }),
    applyOperations: async () => ({ ok: true }),
    plannedDeclarations: async (operations) => ({ ok: true, declared: operations.map(() => []) }),
    setProcess: async () => ({ ok: true }),
    drawProcessDiagram: async () => ({ ok: true }),
    noteOpenPoint: async () => ({ ok: true }),
    resolveOpenPoint: async () => ({ ok: true }),
  };
  const found = createInterviewDraftTools(host).find((entry) => entry.name === "search_elements");
  if (!found) throw new Error("No search_elements");
  return found;
}

function text(result: InterviewToolResult): string {
  expect(result.ok, JSON.stringify(result)).toBe(true);
  return JSON.stringify(result);
}

test("search_elements answers no schema, table or column, by query, kind or page", async () => {
  const search = await searchTool();
  const byQuery = text(await search.run({ query: "auftrag", limit: 50 }));
  expect(byQuery).toContain("data:auftrag");
  const byKind = text(await search.run({ kinds: ["schema", "table", "column"], limit: 50 }));
  expect(byKind).toContain('"total":0');
  const pages: string[] = [];
  let cursor: string | undefined;
  do {
    const result = await search.run({ limit: 1, ...(cursor === undefined ? {} : { cursor }) });
    pages.push(text(result));
    cursor =
      result.ok && typeof result.data.nextCursor === "string" ? result.data.nextCursor : undefined;
  } while (cursor !== undefined);
  for (const answer of [byQuery, byKind, ...pages]) {
    expect(answer).not.toContain("schema:");
    expect(answer).not.toMatch(/_SENTINEL/);
  }
});
