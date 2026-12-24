import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FolderWorkspace, WorkspaceError } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import { tempDir } from "./helpers";

async function write(root: string, path: string, content: string | Uint8Array): Promise<void> {
  const target = join(root, ...path.split("/"));
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, content);
}

describe("FolderWorkspace", () => {
  test("reads only workspace files, with POSIX paths sorted by path", async () => {
    const root = await tempDir();
    await write(root, "departments/vertrieb/vertrieb.c4v", "department vertrieb {}\n");
    await write(root, "departments/vertrieb/processes/o2c.bpmn", "<definitions/>\n");
    await write(root, "catalog/systems.c4v", "system erp {}\n");
    await write(root, "c4visual.json", '{ "dslVersion": "0" }\n');
    await write(root, "README.md", "# ignored\n");
    await write(root, "catalog/logo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff]));
    await write(root, "departments/vertrieb/c4visual.json", "{}\n");
    await write(root, ".git/objects/x.c4v", "ignored\n");
    await write(root, ".vscode/settings.c4v", "ignored\n");
    await write(root, "node_modules/pkg/x.c4v", "ignored\n");

    const files = await new FolderWorkspace(root).readFiles();

    // By default a folder with its own `c4visual.json` is read like any other (as GitWorkspace
    // reads it); only the root's `c4visual.json` is a workspace file.
    expect([...files.keys()]).toEqual([
      "c4visual.json",
      "catalog/systems.c4v",
      "departments/vertrieb/processes/o2c.bpmn",
      "departments/vertrieb/vertrieb.c4v",
    ]);
    expect(files.get("catalog/systems.c4v")).toBe("system erp {}\n");
  });

  test("with skipNestedWorkspaces, skips a folder below the root with its own c4visual.json", async () => {
    const root = await tempDir();
    await write(root, "c4visual.json", "{}\n");
    await write(root, "catalog/systems.c4v", "system erp {}\n");
    await write(root, "departments/vertrieb/vertrieb.c4v", "department vertrieb {}\n");
    // Nested roots: `examples/zweite` and, inside it, `examples/zweite/inner`.
    await write(root, "examples/zweite/c4visual.json", "{}\n");
    await write(root, "examples/zweite/catalog/systems.c4v", "system mes {}\n");
    await write(root, "examples/zweite/inner/c4visual.json", "{}\n");
    await write(root, "examples/zweite/inner/catalog/systems.c4v", "system plm {}\n");
    await write(root, "examples/beside.c4v", "beside the nested root\n");
    // A folder named c4visual.json does not mark a workspace.
    await mkdir(join(root, "departments", "einkauf", "c4visual.json"), { recursive: true });
    await write(root, "departments/einkauf/einkauf.c4v", "department einkauf {}\n");
    const workspace = new FolderWorkspace(root, { skipNestedWorkspaces: true });

    // By default (the CLI) a nested workspace is read like any other folder.
    const all = new FolderWorkspace(root);
    expect([...(await all.readFiles()).keys()]).toEqual([
      "c4visual.json",
      "catalog/systems.c4v",
      "departments/einkauf/einkauf.c4v",
      "departments/vertrieb/vertrieb.c4v",
      "examples/beside.c4v",
      "examples/zweite/catalog/systems.c4v",
      "examples/zweite/inner/catalog/systems.c4v",
    ]);
    expect(await all.readFile("examples/zweite/catalog/systems.c4v")).toBe("system mes {}\n");

    expect([...(await workspace.readFiles()).keys()]).toEqual([
      "c4visual.json",
      "catalog/systems.c4v",
      "departments/einkauf/einkauf.c4v",
      "departments/vertrieb/vertrieb.c4v",
      "examples/beside.c4v",
    ]);
    // A nested root reads its own files, and not those of a root nested in it.
    const nested = new FolderWorkspace(join(root, "examples", "zweite"), {
      skipNestedWorkspaces: true,
    });
    expect([...(await nested.readFiles()).keys()]).toEqual([
      "c4visual.json",
      "catalog/systems.c4v",
    ]);

    expect(await workspace.readFile("examples/beside.c4v")).toBe("beside the nested root\n");
    expect(await workspace.readFile("departments/einkauf/einkauf.c4v")).toBe(
      "department einkauf {}\n",
    );
    for (const skipped of [
      "examples/zweite/c4visual.json",
      "examples/zweite/catalog/systems.c4v",
      "examples/zweite/inner/catalog/systems.c4v",
    ]) {
      expect(await workspace.readFile(skipped), skipped).toBeUndefined();
    }
    expect(await nested.readFile("catalog/systems.c4v")).toBe("system mes {}\n");
    expect(await nested.readFile("inner/catalog/systems.c4v")).toBeUndefined();
  });

  test("decodes UTF-8 with umlauts, drops a BOM and normalizes CRLF to LF", async () => {
    const root = await tempDir();
    await write(root, "catalog/masterdata.c4v", '﻿masterData material "Stückliste" {\r\n}\r\n');

    const files = await new FolderWorkspace(root).readFiles();

    expect(files.get("catalog/masterdata.c4v")).toBe('masterData material "Stückliste" {\n}\n');
  });

  test("rejects files that are not valid UTF-8", async () => {
    const root = await tempDir();
    // "Stückliste" in Latin-1.
    await write(root, "catalog/latin1.c4v", new Uint8Array([0x53, 0x74, 0xfc, 0x63, 0x6b]));

    const error = await new FolderWorkspace(root).readFiles().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(WorkspaceError);
    expect(error).toMatchObject({
      code: "invalid-encoding",
      details: { path: "catalog/latin1.c4v" },
    });
  });

  test("readDecodableFiles leaves out the files that are not valid UTF-8 and names them", async () => {
    const root = await tempDir();
    await write(root, "catalog/systems.c4v", "system erp {}\n");
    await write(root, "catalog/latin1.c4v", Buffer.from([0x22, 0xfc, 0x22]));
    await write(root, "catalog/a.bpmn", Buffer.from([0xe4]));

    const { files, undecodable } = await new FolderWorkspace(root).readDecodableFiles();

    expect([...files]).toEqual([["catalog/systems.c4v", "system erp {}\n"]]);
    expect([...undecodable.keys()]).toEqual(["catalog/a.bpmn", "catalog/latin1.c4v"]);
    expect(undecodable.get("catalog/latin1.c4v")).toMatchObject({
      code: "invalid-encoding",
      details: { path: "catalog/latin1.c4v" },
    });
  });

  test("fails with not-found for a missing directory", async () => {
    const root = join(await tempDir(), "missing");

    await expect(new FolderWorkspace(root).readFiles()).rejects.toMatchObject({
      code: "not-found",
    });
  });

  test.skipIf(process.platform === "win32")("skips symbolic links", async () => {
    const root = await tempDir();
    const outside = await tempDir();
    await write(outside, "secret.c4v", "outside\n");
    await write(root, "catalog/systems.c4v", "system erp {}\n");
    await symlink(join(outside, "secret.c4v"), join(root, "catalog", "link.c4v"));
    await symlink(outside, join(root, "departments"));

    const files = await new FolderWorkspace(root).readFiles();

    expect([...files.keys()]).toEqual(["catalog/systems.c4v"]);
  });

  test("readFile reads one file as readFiles does, and nothing readFiles skips", async () => {
    const root = await tempDir();
    await write(root, "catalog/systems.c4v", "system erp {}\r\n");
    await write(root, "c4visual.json", "{}\n");
    await write(root, "departments/qualität und test/processes/prüfung.bpmn", "<definitions/>\n");
    await write(root, "departments/vertrieb/c4visual.json", "{}\n");
    await write(root, "README.md", "# ignored\n");
    await write(root, ".vscode/settings.c4v", "ignored\n");
    await write(root, "node_modules/pkg/x.c4v", "ignored\n");
    await write(root, "catalog/latin1.c4v", new Uint8Array([0x53, 0x74, 0xfc, 0x63, 0x6b]));
    const workspace = new FolderWorkspace(root);

    expect(await workspace.readFile("catalog/systems.c4v")).toBe("system erp {}\n");
    expect(await workspace.readFile("c4visual.json")).toBe("{}\n");
    expect(await workspace.readFile("departments/qualität und test/processes/prüfung.bpmn")).toBe(
      "<definitions/>\n",
    );
    for (const skipped of [
      "catalog/missing.c4v",
      "missing/folder.c4v",
      "catalog",
      "README.md",
      "departments/vertrieb/c4visual.json",
      ".vscode/settings.c4v",
      "node_modules/pkg/x.c4v",
      "catalog/../c4visual.json",
      "catalog\\systems.c4v",
    ]) {
      expect(await workspace.readFile(skipped), skipped).toBeUndefined();
    }
    await expect(workspace.readFile("catalog/latin1.c4v")).rejects.toMatchObject({
      code: "invalid-encoding",
    });
  });

  test.skipIf(process.platform === "win32")("readFile skips symbolic links", async () => {
    const root = await tempDir();
    const outside = await tempDir();
    await write(outside, "secret.c4v", "outside\n");
    await write(root, "catalog/systems.c4v", "system erp {}\n");
    await symlink(join(outside, "secret.c4v"), join(root, "catalog", "link.c4v"));
    await symlink(outside, join(root, "departments"));
    const workspace = new FolderWorkspace(root);

    expect(await workspace.readFile("catalog/systems.c4v")).toBe("system erp {}\n");
    expect(await workspace.readFile("catalog/link.c4v")).toBeUndefined();
    expect(await workspace.readFile("departments/secret.c4v")).toBeUndefined();
  });

  test("reads the example workspace deterministically", async () => {
    const example = fileURLToPath(new URL("../../../examples/muster-fertigung", import.meta.url));
    const workspace = new FolderWorkspace(example);

    const first = await workspace.readFiles();
    const second = await workspace.readFiles();

    expect(first.has("c4visual.json")).toBe(true);
    expect(first.has("catalog/systems.c4v")).toBe(true);
    expect([...first.keys()]).toEqual([...first.keys()].sort());
    expect([...first.keys()].every((path) => !path.includes("\\"))).toBe(true);
    expect([...second]).toEqual([...first]);
  });
});
