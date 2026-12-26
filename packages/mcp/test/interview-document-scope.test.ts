import { compile } from "@c4visual/engine";
import { createInterviewDraftTools, type InterviewDraftHost } from "@c4visual/mcp";
import { expect, test } from "vitest";

// The interview's read tools know no documents (spec 1.6, ADR-0049): an existing install sends its
// provider no more than its notice says (ADR-0017), neither an own document nor one of the catalog.

const FILES = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  ["catalog/org.c4v", 'company c "Company" {}'],
  [
    "catalog/systems.c4v",
    'system erp "ERP" {}\ndocument erp_guide "CATALOG_DOCUMENT" { kind system_guide describes erp }',
  ],
  [
    "departments/d/d.c4v",
    'department d "Own" {\n  process order "Order" {}\n  document order_doc "OWN_DOCUMENT" { kind test_case url "https://x.example" describes order }\n}\n',
  ],
]);

test("search_elements answers no document, by query, kind or list", async () => {
  const result = await compile(FILES);
  expect(result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(result.model.elements["document:d.order_doc"]?.name).toBe("OWN_DOCUMENT");
  const host: InterviewDraftHost = {
    department: "org:d",
    locale: "de",
    authorize: () => true,
    snapshot: async () => ({ compiled: { ref: "main", result }, files: FILES }),
    applyOperation: async () => ({ ok: true }),
    applyOperations: async () => ({ ok: true }),
    plannedDeclarations: async (operations) => ({ ok: true, declared: operations.map(() => []) }),
    setProcess: async () => ({ ok: true }),
    drawProcessDiagram: async () => ({ ok: true }),
    noteOpenPoint: async () => ({ ok: true }),
    resolveOpenPoint: async () => ({ ok: true }),
  };
  const search = createInterviewDraftTools(host).find((tool) => tool.name === "search_elements");
  if (search === undefined) throw new Error("no search_elements");
  const answers = await Promise.all(
    [{ query: "order", limit: 50 }, { kinds: ["document"], limit: 50 }, { limit: 50 }].map(
      async (input) => JSON.stringify(await search.run(input)),
    ),
  );
  expect(answers[0]).toContain("process:order");
  for (const answer of answers) {
    expect(answer).toContain('"ok":true');
    expect(answer).not.toContain("document:");
    expect(answer).not.toContain("_DOCUMENT");
  }
});
