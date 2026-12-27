// What a new document on a proposal's own version must not take (#620): it would meet it when both are merged.
import { type CompileResult, compile } from "@c4visual/engine";
import { documentFileOf, elementsOfKind } from "@c4visual/model";
import { expect, test } from "vitest";
import { besideQuery } from "../src/features/document-editor/beside";
import { createQueryClient } from "../src/lib/query-client";
import { apiCalls, json, mockApi } from "./helpers";
import { page, proposal } from "./proposal-fixtures";

const TEXT = "departments/lager/anleitungen/scannen.md";
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "departments/lager/lager.c4v",
    'department lager "Lager" {\n  document scannen "Scannen" { file "anleitungen/scannen.md" }\n}\n',
  ],
]);

test("the target's documents, and those of the other proposals for it", async () => {
  const result: CompileResult = await compile(FILES, [documentFileOf(TEXT, "x\n")]);
  const waiting = { proposal: 7, document: "document:lager.packen", name: "Packen" };
  const { fetchMock } = mockApi({
    workspace: {
      result,
      files: FILES,
      commit: "2".repeat(40),
      documents: new Map([[TEXT, "x\n"]]),
    },
    routes: ({ url }) => {
      if (url.startsWith("/api/v1/proposals?"))
        return json(200, page([proposal(12, { target: "scenario/umbau" })]));
      return url === "/api/v1/proposed-documents?target=scenario%2Fumbau"
        ? json(200, { documents: [waiting] })
        : undefined;
    },
  });
  const beside = await createQueryClient().fetchQuery(besideQuery("proposal/12"));
  expect(beside.proposed).toEqual([waiting]);
  expect(beside.paths).toContain(TEXT);
  expect(beside.models.flatMap((model) => elementsOfKind(model, "document"))).toMatchObject([
    { key: "document:lager.scannen" },
  ]);
  // Reading the proposal itself would mark it read.
  expect(apiCalls(fetchMock)).not.toContain("GET /api/v1/proposals/12");
});
