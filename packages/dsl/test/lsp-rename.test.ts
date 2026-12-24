import { DefaultRenameProvider } from "langium/lsp";
import { describe, expect, test } from "vitest";
import type { RenameFailure } from "../src/index.js";
import { C4visualRenameProvider, RenameRefusedError } from "../src/lsp/index.js";
import { lspWorkspace } from "./lsp-helpers.js";

// F2 in the editor: the language server's rename and prepareRename on renameTargetAt and
// renameDeclaration. `<|>` marks the cursor (langium/test markers).

const files = {
  "catalog/systems.c4v": `
system e<|>rp "ERP" {
  module pps "PPS"
}
system crm "CRM" {}`,
  "departments/einkauf/einkauf.c4v": `
department e<|>inkauf "Einkauf" {
  role einkaeufer "Einkäufer" { uses erp.p<|>ps, l<|>iste }
  local system liste "Liste.xlsx" {}
  process p2p "P2P" {
    step b<|>estellen "Bestellen" { system e<|>rp.pps }
  }
}`,
};

describe("rename", () => {
  test("is C4visual's provider, not Langium's (which rewrites whole dot paths)", async () => {
    const { services } = await lspWorkspace(files);
    const provider = services.C4visual.lsp.RenameProvider;
    expect(provider).toBeInstanceOf(C4visualRenameProvider);
    expect(provider).not.toBeInstanceOf(DefaultRenameProvider);
  });

  test("renames one segment in every file and returns the renamed keys", async () => {
    const workspace = await lspWorkspace(files);
    expect(await workspace.prepareRename("departments/einkauf/einkauf.c4v", 1)).toBe("pps");
    expect(await workspace.rename("departments/einkauf/einkauf.c4v", "planung", 1)).toEqual({
      changes: {
        "c4visual:/catalog/systems.c4v": [
          {
            range: { start: { line: 2, character: 9 }, end: { line: 2, character: 12 } },
            newText: "planung",
          },
        ],
        "c4visual:/departments/einkauf/einkauf.c4v": [
          {
            range: { start: { line: 2, character: 41 }, end: { line: 2, character: 44 } },
            newText: "planung",
          },
          {
            range: { start: { line: 5, character: 44 }, end: { line: 5, character: 47 } },
            newText: "planung",
          },
        ],
      },
      renamedKeys: { "element:erp.pps": "element:erp.planung" },
    });
  });

  test("from a declaration, with its parts", async () => {
    const workspace = await lspWorkspace(files);
    expect(await workspace.prepareRename("catalog/systems.c4v")).toBe("erp");
    const edit = await workspace.rename("catalog/systems.c4v", "sap");
    expect(edit).toMatchObject({
      renamedKeys: { "element:erp": "element:sap", "element:erp.pps": "element:sap.pps" },
    });
    const lines = Object.values((edit as { changes: Record<string, unknown[]> }).changes).flat();
    expect(lines).toHaveLength(3);
  });

  test("refuses with the failure: steps, departments, collisions, invalid ids", async () => {
    const workspace = await lspWorkspace(files);
    const failure = (error: unknown): RenameFailure | undefined =>
      error instanceof RenameRefusedError ? error.failure : undefined;
    const file = "departments/einkauf/einkauf.c4v";
    expect(failure(await workspace.prepareRename(file, 3))).toEqual({
      reason: "bpmn_id",
      params: { id: "bestellen" },
    });
    expect(failure(await workspace.prepareRename(file, 0))).toEqual({
      reason: "department_id",
      params: { key: "org:einkauf" },
    });
    expect(failure(await workspace.rename(file, "crm", 4))).toEqual({
      reason: "id_taken",
      params: { id: "crm", key: "element:crm" },
    });
    expect(failure(await workspace.rename(file, "1x", 2))).toEqual({
      reason: "invalid_id",
      params: { id: "1x" },
    });
    expect(await workspace.prepareRename(file, 0)).toHaveProperty("message", "department_id");
  });

  test("renameRefusal builds the error", async () => {
    const workspace = await lspWorkspace(files, {
      renameRefusal: (failure) => new Error(`nope: ${failure.reason}`),
    });
    const error = await workspace.prepareRename("departments/einkauf/einkauf.c4v", 3);
    expect(error).toBeInstanceOf(Error);
    expect(error).toHaveProperty("message", "nope: bpmn_id");
  });

  test("refuses while the host names a file it could not read, whose references it would miss", async () => {
    let unreadable: string | undefined = "departments/vertrieb/vertrieb.c4v";
    const workspace = await lspWorkspace(files, { unreadableFile: () => unreadable });
    const refused = {
      failure: { reason: "file_unreadable", params: { file: "departments/vertrieb/vertrieb.c4v" } },
    };
    expect(await workspace.prepareRename("catalog/systems.c4v")).toMatchObject(refused);
    expect(await workspace.rename("catalog/systems.c4v", "sap")).toMatchObject(refused);
    unreadable = undefined;
    expect(await workspace.rename("catalog/systems.c4v", "sap")).toHaveProperty("renamedKeys");
  });

  test("follows the documents the workspace session updates", async () => {
    const workspace = await lspWorkspace(files);
    await workspace.write("catalog/systems.c4v", `system e<|>rp "ERP" {}\nsystem crm "CRM" {}`);
    expect(await workspace.rename("catalog/systems.c4v", "sap")).toMatchObject({
      renamedKeys: { "element:erp": "element:sap" },
    });
  });
});
