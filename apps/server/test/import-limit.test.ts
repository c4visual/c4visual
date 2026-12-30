import { CommitImportResponse, IMPORT_LIMITS, ImportPreview } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { table, xlsx } from "../../../packages/import/test/import-fixtures.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { EXAMPLE_UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The import's limit (ADR-0032): an import of exactly 500 operations is previewed and committed as one commit. One more is
// refused before anything is planned (test/import-routes.test.ts).
//
// Each request plans the 500 operations once in the compile pool, the preview and then the commit. After each operation the
// changed file is parsed again (notes/spreadsheet-import.md, "Speed"), so most rows change a system that has a small file of
// its own. With 250 new systems and 250 new interfaces, whose two files grew with each operation, the test took 16 to 30 s in
// CI; like this it takes 3.9 s there (#866). One test, one server.

/** Systems the catalog has already, each in a file of its own, and what the list changes of each. */
const EXISTING = 48;
const PROPERTIES = Array.from({ length: 10 }, (_, i) => `merkmal_${i + 1}`);
/** New systems, each with an interface to the ERP that names it. */
const NEW = 10;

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
        ...Object.fromEntries(
          Array.from({ length: EXISTING }, (_, i) => [
            `catalog/bestand/system_${i + 1}.c4v`,
            `system system_${i + 1} "System ${i + 1}" {\n  category other\n  properties {\n${PROPERTIES.map((key) => `    ${key} "alt"\n`).join("")}  }\n}\n`,
          ]),
        ),
      },
    },
  ],
  { answerRepeats: true, followRefs: true },
);

const startServer = useTestServer({ warm: true, compiles: true });

/** 480 changed properties, 10 new systems and an interface from each to the ERP: 500 operations. */
const FILE = xlsx([
  {
    name: "Systeme",
    data: table([
      ["ID", "Name", "Kategorie", ...PROPERTIES.map((key) => `Eigenschaft: ${key}`)],
      ...Array.from({ length: EXISTING }, (_, i) => [
        `system_${i + 1}`,
        `System ${i + 1}`,
        "other",
        ...PROPERTIES.map(() => "neu"),
      ]),
      ...Array.from({ length: NEW }, (_, i) => [`neu_${i + 1}`, `Neu ${i + 1}`, "other"]),
    ]),
  },
  {
    name: "Schnittstellen",
    data: table([
      ["Name", "Quelle", "Ziel", "Protokoll"],
      ...Array.from({ length: NEW }, (_, i) => [
        `Neu ${i + 1} an ERP`,
        `neu_${i + 1}`,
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
      expect(CommitImportResponse.parse(committed.json())).toMatchObject({
        operations: 500,
        parent: preview.baseCommit,
      });
    },
    EXAMPLE_UPLOAD_TIMEOUT,
  );
});
