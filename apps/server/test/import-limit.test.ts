import { CommitImportResponse, IMPORT_LIMITS, ImportPreview } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { table, xlsx } from "../../../packages/import/test/import-fixtures.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { EXAMPLE_UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The import's limit (ADR-0032): an import of exactly 500 operations is previewed and committed
// as one commit, well inside the test timeout on the CI runners (four of them share one machine,
// ADR-0020). Each request plans the 500 operations once in the compile pool: the preview, then
// the commit's re-plan. Both together took about 6 s on an idle machine (7.6 s before the
// `dsl` planners cached their declaration lookups per syntax tree), a fifth of the timeout of the
// example's upload, which this test shares. One test, one server.

const SYSTEMS = 250;

const seeded = useSeededRepository(
  [
    {
      ref: "main",
      parent: null,
      files: {
        "c4visual.json": WORKSPACE_CONFIG,
        "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
        "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n  owner it\n}\n',
        "departments/it/it.c4v": 'department it "IT" {}\n',
      },
    },
  ],
  { answerRepeats: true, followRefs: true },
);

const startServer = useTestServer({ warm: true, compiles: true });

/** 250 new systems and an interface from each to the ERP: 500 operations. */
const FILE = xlsx([
  {
    name: "Systeme",
    data: table([
      ["ID", "Name", "Kategorie", "Hersteller", "Verantwortlich"],
      ...Array.from({ length: SYSTEMS }, (_, i) => [
        `system_${i + 1}`,
        `System ${i + 1}`,
        "other",
        "Beispiel AG",
        "IT",
      ]),
    ]),
  },
  {
    name: "Schnittstellen",
    data: table([
      ["Name", "Quelle", "Ziel", "Protokoll"],
      ...Array.from({ length: SYSTEMS }, (_, i) => [
        `System ${i + 1} an ERP`,
        `system_${i + 1}`,
        "erp",
        "rest",
      ]),
    ]),
  },
]);

describe("the import's operation limit", () => {
  test(
    "500 operations are previewed and committed as one commit",
    async () => {
      const { repoPath, workspace } = await seeded().copy();
      const server = await startServer({ config: { repoPath }, deps: { workspace } });
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const file = { name: "inventar.xlsx", data: Buffer.from(FILE).toString("base64") };
      const url = "/api/v1/refs/main/import";

      const answer = await server.app.inject({
        method: "POST",
        url: `${url}/preview`,
        headers: { cookie },
        payload: { file },
      });
      expect(answer.statusCode).toBe(200);
      const preview = ImportPreview.parse(answer.json());
      expect(preview).toMatchObject({ operations: IMPORT_LIMITS.maxOperations, canSubmit: true });
      const committed = await server.app.inject({
        method: "POST",
        url,
        headers: { cookie },
        payload: { file, expectedHead: preview.baseCommit, planHash: preview.plan?.planHash },
      });
      expect(committed.statusCode).toBe(200);
      expect(CommitImportResponse.parse(committed.json()).operations).toBe(500);
    },
    EXAMPLE_UPLOAD_TIMEOUT,
  );
});
