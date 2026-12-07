import { access, chmod, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { FolderWorkspace } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import type { ImportJson } from "../src/commands/import";
import { CliError } from "../src/errors";
import {
  changeSetOf,
  changeSetProblem,
  treeCaseTwin,
  writePlannedFiles,
} from "../src/import-write";
import { messagesFor } from "../src/messages";
import { CLEAN_FILES, runCli, tempDir, tempWorkspace } from "./helpers";

// `import --apply` passes the server's path rules and writes all or nothing, onto files as they
// were when the import was planned.

const show = (path: string) => path;

/** Every file below `root` (POSIX paths), with its text. */
async function tree(root: string): Promise<Record<string, string>> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files: Record<string, string> = {};
  for (const entry of entries.filter((item) => item.isFile())) {
    const path = join(entry.parentPath, entry.name);
    files[path.slice(root.length + 1).replaceAll("\\", "/")] = await readFile(path, "utf8");
  }
  return files;
}

async function refusal(write: Promise<void>): Promise<CliError> {
  const error = await write.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CliError);
  return error as CliError;
}

describe("the server's path rules", () => {
  test("a new file whose name differs from an existing one only in letter case is refused", async () => {
    // The folder keeps its systems in a hand-named `catalog/Systems.c4v`; a new system goes to
    // `catalog/systems.c4v`, which Windows and macOS would open as the existing file.
    const root = await tempWorkspace({ ...CLEAN_FILES, "catalog/Systems.c4v": "// Systeme\n" });
    const csv = join(await tempDir(), "systeme.csv");
    await writeFile(csv, "ID;Name\ncaq;CAQ\n");
    const before = await tree(root);
    const outcome = await runCli(["import", csv, root, "--apply", "--json"]);
    const json = JSON.parse(outcome.stdout) as ImportJson;
    expect([outcome.code, json.status, json.files]).toEqual([
      1,
      "unsafePath",
      [{ path: "catalog/systems.c4v", change: "added" }],
    ]);
    expect(json.pathProblem).toEqual({
      reason: "unsafe-path",
      path: "catalog/systems.c4v",
      twin: "catalog/Systems.c4v",
    });
    expect(await tree(root)).toEqual(before);
    const human = await runCli(["import", csv, root, "--apply", "--lang", "en"], { cwd: root });
    expect(human.code).toBe(1);
    expect(human.stdout.trimEnd().split("\n").at(-1)).toBe(
      "Windows and macOS treat catalog/systems.c4v and catalog/Systems.c4v as the same file or folder name. Rename one of them before merging or saving. Nothing was written.",
    );
    expect(await tree(root)).toEqual(before);
  });

  test("checkFileChanges' path rules, without its size limits", () => {
    const plan = (files: Record<string, string>, deleted: string[] = []) =>
      changeSetOf({ files: new Map(Object.entries(files)), deleted });
    expect(changeSetProblem(plan({ "catalog/schemas/nul.c4v": "" }))).toEqual({
      reason: "unsafe-path",
      path: "catalog/schemas/nul.c4v",
    });
    expect(changeSetProblem(plan({ "catalog/a.c4v": "", "catalog/A.c4v": "" }))).toMatchObject({
      reason: "unsafe-path",
      twin: expect.any(String),
    });
    // A deleted path is not judged, so a file with such a name can go.
    expect(changeSetProblem(plan({ "catalog/a.c4v": "" }, ["catalog/con.c4v"]))).toBeUndefined();
    const many = Object.fromEntries(
      Array.from({ length: 2500 }, (_, index) => [`catalog/s${index}.c4v`, "x".repeat(10_000)]),
    );
    expect(changeSetProblem(plan(many))).toBeUndefined();
  });

  test("a case twin in a folder of the tree; a twin the change deletes is none", () => {
    const changes = changeSetOf({ files: new Map([["catalog/schemas/sap.c4v", ""]]), deleted: [] });
    expect(treeCaseTwin(changes, ["catalog/Schemas/erp.c4v"])).toEqual({
      path: "catalog/schemas/sap.c4v",
      twin: "catalog/Schemas/erp.c4v",
    });
    const moved = changeSetOf({
      files: new Map([["catalog/schemas/sap.c4v", ""]]),
      deleted: ["catalog/schemas/SAP.c4v"],
    });
    expect(treeCaseTwin(moved, ["catalog/schemas/SAP.c4v"])).toBeUndefined();
  });
});

describe("writePlannedFiles", () => {
  const FILES = {
    ...CLEAN_FILES,
    "catalog/systems.c4v": 'system erp "ERP" {\n}\n',
  };

  test("a file saved after planning is not overwritten; nothing is written", async () => {
    const root = await tempWorkspace(FILES);
    const snapshot = await new FolderWorkspace(root).readFiles();
    await writeFile(join(root, "catalog", "systems.c4v"), 'system erp "ERP neu" {\n}\n');
    const before = await tree(root);
    const error = await refusal(
      writePlannedFiles(
        root,
        snapshot,
        {
          files: new Map([
            ["catalog/organization.c4v", 'company acme "Acme AG" {\n}\n'],
            ["catalog/systems.c4v", 'system erp "ERP" {\n}\nsystem crm "CRM" {\n}\n'],
          ]),
          deleted: [],
        },
        show,
      ),
    );
    expect([error.key, error.params]).toEqual([
      "cli.error.importChanged",
      { path: join(root, "catalog", "systems.c4v") },
    ]);
    expect(await tree(root)).toEqual(before);
  });

  test("a planned new file that exists meanwhile refuses the write", async () => {
    const root = await tempWorkspace(FILES);
    const snapshot = await new FolderWorkspace(root).readFiles();
    await writeFile(join(root, "catalog", "neu.c4v"), "// meanwhile\n");
    const before = await tree(root);
    const error = await refusal(
      writePlannedFiles(
        root,
        snapshot,
        { files: new Map([["catalog/neu.c4v", "// planned\n"]]), deleted: [] },
        show,
      ),
    );
    expect(error.key).toBe("cli.error.importExists");
    expect(await tree(root)).toEqual(before);
  });

  test("a failure while writing undoes what was written: every file as it was", async () => {
    const root = await tempWorkspace(FILES);
    // `zz` is a file, so the new file below it cannot be written (after the others, by path).
    await writeFile(join(root, "zz"), "not a folder");
    const snapshot = await new FolderWorkspace(root).readFiles();
    const before = await tree(root);
    const error = await refusal(
      writePlannedFiles(
        root,
        snapshot,
        {
          files: new Map([
            ["catalog/new/folder/a.c4v", "// new\n"],
            ["catalog/systems.c4v", 'system erp "ERP" {\n}\nsystem crm "CRM" {\n}\n'],
            ["zz/b.c4v", "// new\n"],
          ]),
          deleted: ["departments/it/it.c4v"],
        },
        show,
      ),
    );
    expect(error.key).toBe("cli.error.importWrite");
    expect(await tree(root)).toEqual(before);
    expect(await readdir(join(root, "catalog"))).toEqual(["organization.c4v", "systems.c4v"]);
  });

  test("writes, deletes and creates folders when every file is as planned", async () => {
    const root = await tempWorkspace(FILES);
    const snapshot = await new FolderWorkspace(root).readFiles();
    await writePlannedFiles(
      root,
      snapshot,
      {
        files: new Map([
          ["catalog/new/a.c4v", "// new\n"],
          ["catalog/systems.c4v", 'system crm "CRM" {\n}\n'],
        ]),
        deleted: ["departments/it/it.c4v"],
      },
      show,
    );
    expect(await tree(root)).toEqual({
      "c4visual.json": expect.any(String),
      "catalog/new/a.c4v": "// new\n",
      "catalog/organization.c4v": CLEAN_FILES["catalog/organization.c4v"],
      "catalog/systems.c4v": 'system crm "CRM" {\n}\n',
    });
  });

  describe("line endings of a rewritten file", () => {
    /** Writes `planned` (LF) over a file that holds `onDisk`; the file's text afterwards. */
    async function rewrite(onDisk: string, planned: string, path = "catalog/systems.c4v") {
      const root = await tempWorkspace({ ...CLEAN_FILES, [path]: "" });
      const file = join(root, ...path.split("/"));
      await writeFile(file, onDisk, "utf8");
      const snapshot = await new FolderWorkspace(root).readFiles();
      expect(snapshot.get(path)).toBe(onDisk.replace(/^﻿/, "").replaceAll("\r\n", "\n"));
      const plan = { files: new Map([[path, planned]]), deleted: [] };
      await writePlannedFiles(root, snapshot, plan, show);
      return readFile(file, "utf8");
    }

    test("an LF file stays LF", async () => {
      expect(
        await rewrite(
          'system erp "ERP" {\n}\n',
          'system erp "ERP" {\n  vendor "SAP"\n}\nsystem crm "CRM" {\n}\n',
        ),
      ).toBe('system erp "ERP" {\n  vendor "SAP"\n}\nsystem crm "CRM" {\n}\n');
    });

    test("a CRLF file stays CRLF, with its byte order mark", async () => {
      expect(
        await rewrite(
          '﻿system erp "ERP" {\r\n}\r\n',
          'system erp "ERP" {\n  vendor "SAP"\n}\nsystem crm "CRM" {\n}\n',
        ),
      ).toBe('﻿system erp "ERP" {\r\n  vendor "SAP"\r\n}\r\nsystem crm "CRM" {\r\n}\r\n');
    });

    test("a mixed file with an edit in the middle: every other line keeps its terminator", async () => {
      // An LF file with one line pasted from a Windows editor (#318).
      expect(
        await rewrite(
          '// Systeme\r\nsystem erp "ERP" {\n  vendor "SAP"\n}\nsystem crm "CRM" {\n}\n',
          '// Systeme\nsystem erp "ERP" {\n  vendor "SAP"\n  hosting "cloud"\n}\nsystem crm "CRM" {\n}\n',
        ),
      ).toBe(
        '// Systeme\r\nsystem erp "ERP" {\n  vendor "SAP"\n  hosting "cloud"\n}\nsystem crm "CRM" {\n}\n',
      );
    });

    test("a mixed file: a new or changed line takes the ending of most lines, LF on a tie", async () => {
      // Three CRLF lines and one LF line: the changed line and the new one get CRLF.
      expect(
        await rewrite(
          '// a\r\nsystem erp "ERP" {\n  vendor "SAP"\r\n}\r\n',
          '// a\nsystem erp "ERP" {\n  vendor "SAP SE"\n  hosting "cloud"\n}\n',
        ),
      ).toBe('// a\r\nsystem erp "ERP" {\n  vendor "SAP SE"\r\n  hosting "cloud"\r\n}\r\n');
      // One of each: LF.
      expect(await rewrite("// a\r\n// b\n", "// a\n// b\n// c\n")).toBe("// a\r\n// b\n// c\n");
    });

    test("a mixed file with an appended element, and edits in two places", async () => {
      expect(
        await rewrite(
          'system erp "ERP" {\r\n}\nsystem crm "CRM" {\n}\r\n// Ende\n',
          'system erp "ERP" {\n  vendor "SAP"\n}\nsystem crm "CRM" {\n  vendor "X"\n}\n// Ende\nsystem caq "CAQ" {\n}\n',
        ),
      ).toBe(
        'system erp "ERP" {\r\n  vendor "SAP"\n}\nsystem crm "CRM" {\n  vendor "X"\n}\r\n// Ende\nsystem caq "CAQ" {\n}\n',
      );
    });

    test("a file without a trailing newline", async () => {
      // The last line had no terminator: appended to, it takes the file's ending.
      expect(
        await rewrite('system erp "ERP" {\r\n}', 'system erp "ERP" {\n}\nsystem crm "CRM" {\n}\n'),
      ).toBe('system erp "ERP" {\r\n}\r\nsystem crm "CRM" {\r\n}\r\n');
      expect(await rewrite("// a\r\n// b\n// c\n// d", "// a\n// b\n// c\n// d\n// e")).toBe(
        "// a\r\n// b\n// c\n// d\n// e",
      );
      expect(await rewrite("// a\r\n// b\n// c", "// a\n// x\n// b\n// c")).toBe(
        "// a\r\n// x\n// b\n// c",
      );
    });

    test("a mixed .bpmn keeps its lines' terminators too", async () => {
      expect(
        await rewrite(
          '<?xml version="1.0"?>\r\n<definitions>\n</definitions>\n',
          '<?xml version="1.0"?>\n<definitions>\n  <process id="p"/>\n</definitions>\n',
          "departments/it/processes/p.bpmn",
        ),
      ).toBe('<?xml version="1.0"?>\r\n<definitions>\n  <process id="p"/>\n</definitions>\n');
    });
  });

  test("an edit saved while the import writes stops it; what was replaced gets its old text", async () => {
    const root = await tempWorkspace(FILES);
    const snapshot = await new FolderWorkspace(root).readFiles();
    const systems = join(root, "catalog", "systems.c4v");
    const edited = 'system erp "ERP (saved meanwhile)" {\n}\n';
    // An editor saves catalog/systems.c4v while the import stages catalog/organization.c4v.
    const saveMeanwhile: typeof writeFile = async (file, data, options) => {
      await writeFile(file, data, options);
      if (String(file).includes("organization.c4v.import-")) await writeFile(systems, edited);
    };
    const error = await refusal(
      writePlannedFiles(
        root,
        snapshot,
        {
          files: new Map([
            ["catalog/organization.c4v", 'company acme "Acme AG" {\n}\n'],
            ["catalog/systems.c4v", 'system erp "ERP" {\n}\nsystem crm "CRM" {\n}\n'],
          ]),
          deleted: [],
        },
        show,
        { writeFile: saveMeanwhile },
      ),
    );
    expect([error.key, error.params]).toEqual(["cli.error.importChanged", { path: systems }]);
    expect(await tree(root)).toEqual({
      "c4visual.json": expect.any(String),
      ...FILES,
      "catalog/systems.c4v": edited,
    });
  });

  test("a write that fails halfway leaves no partial file and no new folder", async () => {
    const root = await tempWorkspace(FILES);
    const snapshot = await new FolderWorkspace(root).readFiles();
    const before = await tree(root);
    const diskFull: typeof writeFile = async (file, data, options) => {
      if (!String(file).includes("a.c4v.import-")) return writeFile(file, data, options);
      await writeFile(file, String(data).slice(0, 3), options);
      throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    };
    const error = await refusal(
      writePlannedFiles(
        root,
        snapshot,
        {
          files: new Map([
            ["catalog/new/a.c4v", "// a new file\n"],
            ["catalog/systems.c4v", 'system crm "CRM" {\n}\n'],
          ]),
          deleted: [],
        },
        show,
        { writeFile: diskFull },
      ),
    );
    expect([error.key, error.params.reason]).toEqual(["cli.error.importWrite", "ENOSPC"]);
    expect(await tree(root)).toEqual(before);
    expect(await readdir(join(root, "catalog"))).toEqual(["organization.c4v", "systems.c4v"]);
  });

  test.skipIf(process.platform === "win32")(
    "a replaced file keeps its permission bits; a new one gets the process's defaults",
    async () => {
      const root = await tempWorkspace(FILES);
      const systems = join(root, "catalog", "systems.c4v");
      await chmod(systems, 0o600);
      const snapshot = await new FolderWorkspace(root).readFiles();
      await writePlannedFiles(
        root,
        snapshot,
        {
          files: new Map([
            ["catalog/new.c4v", "// new\n"],
            ["catalog/systems.c4v", 'system crm "CRM" {\n}\n'],
          ]),
          deleted: [],
        },
        show,
      );
      expect((await stat(systems)).mode & 0o777).toBe(0o600);
      const fresh = join(root, "fresh.txt");
      await writeFile(fresh, "");
      expect((await stat(join(root, "catalog", "new.c4v"))).mode & 0o777).toBe(
        (await stat(fresh)).mode & 0o777,
      );
    },
  );

  test("the undo keeps a save made after the import replaced a file, and names it", async () => {
    const root = await tempWorkspace(FILES);
    const snapshot = await new FolderWorkspace(root).readFiles();
    const organization = join(root, "catalog", "organization.c4v");
    const systems = join(root, "catalog", "systems.c4v");
    const savedA = 'company acme "Acme (saved meanwhile)" {\n}\n';
    const savedB = 'system erp "ERP (saved meanwhile)" {\n}\n';
    // The import has replaced organization.c4v; an editor then saves both files.
    const saveBoth = async (file: string) => {
      if (file !== systems) return;
      await writeFile(organization, savedA);
      await writeFile(systems, savedB);
    };
    const error = await refusal(
      writePlannedFiles(
        root,
        snapshot,
        {
          files: new Map([
            ["catalog/organization.c4v", 'company acme "Acme AG" {\n}\n'],
            ["catalog/systems.c4v", 'system erp "ERP" {\n}\nsystem crm "CRM" {\n}\n'],
          ]),
          deleted: [],
        },
        show,
        { beforeApply: saveBoth },
      ),
    );
    expect([error.key, error.params]).toEqual([
      "cli.error.importChangedPartial",
      { path: systems, files: organization },
    ]);
    expect(await readFile(organization, "utf8")).toBe(savedA);
    expect(await readFile(systems, "utf8")).toBe(savedB);
    expect(await readdir(join(root, "catalog"))).toEqual(["organization.c4v", "systems.c4v"]);
  });

  test("the undo restores what still holds the import's bytes", async () => {
    const root = await tempWorkspace(FILES);
    const snapshot = await new FolderWorkspace(root).readFiles();
    const before = await tree(root);
    const systems = join(root, "catalog", "systems.c4v");
    // Only the later file is saved meanwhile: the replaced one and the new one are undone.
    const saveSystems = async (file: string) => {
      if (file === systems) await writeFile(systems, "// saved meanwhile\n");
    };
    const error = await refusal(
      writePlannedFiles(
        root,
        snapshot,
        {
          files: new Map([
            ["catalog/a-new.c4v", "// new\n"],
            ["catalog/organization.c4v", 'company acme "Acme AG" {\n}\n'],
            ["catalog/systems.c4v", 'system crm "CRM" {\n}\n'],
          ]),
          deleted: [],
        },
        show,
        { beforeApply: saveSystems },
      ),
    );
    expect([error.key, error.params]).toEqual(["cli.error.importChanged", { path: systems }]);
    expect(await tree(root)).toEqual({ ...before, "catalog/systems.c4v": "// saved meanwhile\n" });
  });

  test.skipIf(process.platform === "win32")(
    "a private file's staged replacement is never wider than the file",
    async () => {
      const root = await tempWorkspace(FILES);
      const systems = join(root, "catalog", "systems.c4v");
      await chmod(systems, 0o600);
      const snapshot = await new FolderWorkspace(root).readFiles();
      const modes: number[] = [];
      const watch: typeof writeFile = async (file, data, options) => {
        await writeFile(file, data, options);
        if (String(file).includes("systems.c4v.import-")) {
          modes.push((await stat(String(file))).mode & 0o777);
        }
      };
      await writePlannedFiles(
        root,
        snapshot,
        { files: new Map([["catalog/systems.c4v", 'system crm "CRM" {\n}\n']]), deleted: [] },
        show,
        { writeFile: watch },
      );
      expect(modes).toHaveLength(1);
      expect((modes[0] as number) & ~0o600).toBe(0);
      expect((await stat(systems)).mode & 0o777).toBe(0o600);
    },
  );

  /** The plan of the undo tests below: organization.c4v is replaced before systems.c4v. */
  const TWO_CHANGES = {
    files: new Map([
      ["catalog/organization.c4v", 'company acme "Acme AG" {\n}\n'],
      ["catalog/systems.c4v", 'system erp "ERP" {\n}\nsystem crm "CRM" {\n}\n'],
    ]),
    deleted: [],
  };
  const SAVED = "// saved meanwhile\n";

  test("the undo restores a replaced file it cannot open for writing", async () => {
    const root = await tempWorkspace(FILES);
    const snapshot = await new FolderWorkspace(root).readFiles();
    const before = await tree(root);
    const organization = join(root, "catalog", "organization.c4v");
    const systems = join(root, "catalog", "systems.c4v");
    // organization.c4v refuses to be opened for writing in place, as a read-only file does.
    const readOnly: typeof writeFile = async (file, data, options) => {
      if (file === organization) {
        throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      }
      return writeFile(file, data, options);
    };
    const saveSystems = async (file: string) => {
      if (file === systems) await writeFile(systems, SAVED);
    };
    const error = await refusal(
      writePlannedFiles(root, snapshot, TWO_CHANGES, show, {
        writeFile: readOnly,
        beforeApply: saveSystems,
      }),
    );
    expect([error.key, error.params]).toEqual(["cli.error.importChanged", { path: systems }]);
    expect(await tree(root)).toEqual({ ...before, "catalog/systems.c4v": SAVED });
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "the undo restores a replaced read-only file with its bytes and permission bits",
    async () => {
      const root = await tempWorkspace(FILES);
      const organization = join(root, "catalog", "organization.c4v");
      const systems = join(root, "catalog", "systems.c4v");
      await chmod(organization, 0o444);
      const snapshot = await new FolderWorkspace(root).readFiles();
      const before = await tree(root);
      const saveSystems = async (file: string) => {
        if (file === systems) await writeFile(systems, SAVED);
      };
      // The file passes the up-front check (made read-only after it, here: the check skipped).
      const error = await refusal(
        writePlannedFiles(root, snapshot, TWO_CHANGES, show, {
          access: async () => undefined,
          beforeApply: saveSystems,
        }),
      );
      expect([error.key, error.params]).toEqual(["cli.error.importChanged", { path: systems }]);
      expect(await tree(root)).toEqual({ ...before, "catalog/systems.c4v": SAVED });
      expect((await stat(organization)).mode & 0o777).toBe(0o444);
    },
  );

  test("a failure putting a file in place names the workspace file, not the temporary one", async () => {
    const root = await tempWorkspace(FILES);
    const snapshot = await new FolderWorkspace(root).readFiles();
    const before = await tree(root);
    const systems = join(root, "catalog", "systems.c4v");
    // The staged replacement of systems.c4v vanishes, so the rename onto it fails (ENOENT).
    const dropTemp = async (file: string) => {
      if (file !== systems) return;
      const temps = (await readdir(join(root, "catalog"))).filter((name) =>
        name.startsWith("systems.c4v.import-"),
      );
      for (const name of temps) await rm(join(root, "catalog", name));
    };
    const error = await refusal(
      writePlannedFiles(root, snapshot, TWO_CHANGES, show, { beforeApply: dropTemp }),
    );
    expect([error.key, error.params]).toEqual([
      "cli.error.importWrite",
      { path: systems, reason: "ENOENT" },
    ]);
    expect(await tree(root)).toEqual(before);
  });

  test.runIf(process.platform === "win32")(
    "a read-only file Windows cannot replace is named in the failure; nothing is written",
    async () => {
      const root = await tempWorkspace(FILES);
      const systems = join(root, "catalog", "systems.c4v");
      await chmod(systems, 0o444);
      try {
        const snapshot = await new FolderWorkspace(root).readFiles();
        const before = await tree(root);
        // Past the up-front check (skipped here), the rename onto it fails.
        const error = await refusal(
          writePlannedFiles(root, snapshot, TWO_CHANGES, show, { access: async () => undefined }),
        );
        expect([error.key, error.params]).toEqual([
          "cli.error.importWrite",
          { path: systems, reason: "EPERM" },
        ]);
        expect(await tree(root)).toEqual(before);
      } finally {
        await chmod(systems, 0o644);
      }
    },
  );

  test("a file to change or delete that cannot be written in place is refused; nothing is written", async () => {
    const root = await tempWorkspace(FILES);
    const snapshot = await new FolderWorkspace(root).readFiles();
    const before = await tree(root);
    const it = join(root, "departments", "it", "it.c4v");
    // departments/it/it.c4v is read-only, as `access` reports it.
    const readOnly: typeof access = async (file, mode) => {
      if (file === it) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      return access(file, mode);
    };
    const plan = { files: TWO_CHANGES.files, deleted: ["departments/it/it.c4v"] };
    const error = await refusal(
      writePlannedFiles(root, snapshot, plan, show, { access: readOnly }),
    );
    expect([error.key, error.params]).toEqual(["cli.error.importReadOnly", { path: it }]);
    expect(await tree(root)).toEqual(before);
    expect(await readdir(join(root, "catalog"))).toEqual(["organization.c4v", "systems.c4v"]);
  });

  test("the read-only refusal is translated", async () => {
    const root = await tempWorkspace(FILES);
    const snapshot = await new FolderWorkspace(root).readFiles();
    const organization = join(root, "catalog", "organization.c4v");
    const readOnly: typeof access = async () => {
      throw Object.assign(new Error("EPERM"), { code: "EPERM" });
    };
    const error = await refusal(
      writePlannedFiles(root, snapshot, TWO_CHANGES, show, { access: readOnly }),
    );
    expect([error.key, error.params]).toEqual(["cli.error.importReadOnly", { path: organization }]);
    expect(messagesFor("en").text(error.key, error.params)).toBe(
      `“${organization}” is read-only, so the import cannot change or delete it. Nothing was written: make the file writable or leave it out, then run the import again.`,
    );
    expect(messagesFor("de").text(error.key, error.params)).toContain("ist schreibgeschützt");
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a read-only file (0444) is refused before anything is written",
    async () => {
      const root = await tempWorkspace(FILES);
      const organization = join(root, "catalog", "organization.c4v");
      await chmod(organization, 0o444);
      const snapshot = await new FolderWorkspace(root).readFiles();
      const before = await tree(root);
      const error = await refusal(writePlannedFiles(root, snapshot, TWO_CHANGES, show));
      expect([error.key, error.params]).toEqual([
        "cli.error.importReadOnly",
        { path: organization },
      ]);
      expect(await tree(root)).toEqual(before);
      expect(await readdir(join(root, "catalog"))).toEqual(["organization.c4v", "systems.c4v"]);
    },
  );

  test.runIf(process.platform === "win32")(
    "a file with the read-only attribute is refused before anything is written",
    async () => {
      const root = await tempWorkspace(FILES);
      const systems = join(root, "catalog", "systems.c4v");
      await chmod(systems, 0o444);
      try {
        const snapshot = await new FolderWorkspace(root).readFiles();
        const before = await tree(root);
        const error = await refusal(writePlannedFiles(root, snapshot, TWO_CHANGES, show));
        expect([error.key, error.params]).toEqual(["cli.error.importReadOnly", { path: systems }]);
        expect(await tree(root)).toEqual(before);
      } finally {
        await chmod(systems, 0o644);
      }
    },
  );
});
