import { compile } from "@c4visual/engine";
import { createInterviewDraftTools, type InterviewDraftHost } from "@c4visual/mcp";
import { expect, test } from "vitest";

// The interview gives no documents (spec 1.6, ADR-0049): its search neither an own one nor one of the
// catalog, its file tools no text of one, so an existing install sends its provider no new kind of
// element (ADR-0017). `get_file` still returns the department's own `.c4v` files whole, as the notice says.

const FILES = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  ["catalog/org.c4v", 'company c "Company" {}'],
  [
    "catalog/systems.c4v",
    'system erp "ERP" {}\ndocument erp_guide "CATALOG_DOCUMENT" { kind system_guide url "https://dms.example/a/1" describes erp }',
  ],
  [
    "departments/d/d.c4v",
    'department d "Own" {\n  process order "Order" {}\n  document order_doc "OWN_DOCUMENT" { kind test_case url "https://x.example" describes order }\n}\n',
  ],
]);

async function interviewTools(files: ReadonlyMap<string, string>) {
  const result = await compile(FILES);
  expect(result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(result.model.elements["document:d.order_doc"]?.name).toBe("OWN_DOCUMENT");
  const host: InterviewDraftHost = {
    department: "org:d",
    locale: "de",
    authorize: () => true,
    snapshot: async () => ({ compiled: { ref: "main", result }, files }),
    applyOperation: async () => ({ ok: true }),
    applyOperations: async () => ({ ok: true }),
    plannedDeclarations: async (operations) => ({ ok: true, declared: operations.map(() => []) }),
    setProcess: async () => ({ ok: true }),
    drawProcessDiagram: async () => ({ ok: true }),
    noteOpenPoint: async () => ({ ok: true }),
    resolveOpenPoint: async () => ({ ok: true }),
  };
  const tools = createInterviewDraftTools(host);
  return async (name: string, input: object) => {
    const tool = tools.find((candidate) => candidate.name === name);
    if (tool === undefined) throw new Error(`no ${name}`);
    return JSON.stringify(await tool.run(input));
  };
}

test("search_elements answers no document, by query, kind or list", async () => {
  const run = await interviewTools(FILES);
  const answers = await Promise.all(
    [{ query: "order", limit: 50 }, { kinds: ["document"], limit: 50 }, { limit: 50 }].map(
      (input) => run("search_elements", input),
    ),
  );
  expect(answers[0]).toContain("process:order");
  for (const answer of answers) {
    expect(answer).toContain('"ok":true');
    expect(answer).not.toContain("document:");
    expect(answer).not.toContain("_DOCUMENT");
  }
});

test("list_files and get_file give no text of a document, also when the snapshot holds one", async () => {
  const path = "departments/d/anleitung.md";
  const run = await interviewTools(new Map([...FILES, [path, "OWN_TEXT\n"]]));
  expect(JSON.parse(await run("list_files", {}))).toMatchObject({
    ok: true,
    data: { total: 1, files: [{ path: "departments/d/d.c4v" }] },
  });
  expect(await run("list_files", { prefix: path })).toContain('"total":0');
  const answer = await run("get_file", { path });
  expect(answer).toContain('"code":"forbidden"');
  expect(answer).not.toContain("OWN_TEXT");
});
