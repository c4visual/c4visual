import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { InitJson, ValidationJson } from "@c4visual/cli";
import { identifierOf } from "@c4visual/engine";
import { isPortableWorkspacePath } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { EXAMPLE, expectedDiagnostics, runCli, tempDir, writeFiles } from "./helpers";

const SCAFFOLD = [
  "c4visual.json",
  "catalog/organization.c4v",
  "catalog/systems.c4v",
  "departments/it/it.c4v",
];

async function read(root: string, path: string): Promise<string> {
  return readFile(join(root, ...path.split("/")), "utf8");
}

async function validateJson(root: string): Promise<ValidationJson> {
  const { stdout } = await runCli(["validate", root, "--json"]);
  return JSON.parse(stdout) as ValidationJson;
}

describe("init", () => {
  test("creates the folder and a workspace that validates without findings", async () => {
    const parent = await tempDir();
    const { code, stdout, stderr } = await runCli(["init", "new/ws", "--lang", "en"], {
      cwd: parent,
    });
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toBe(
      [
        "Created a workspace in “new/ws”:",
        ...SCAFFOLD.map((path) => `  ${path}`),
        "Check it with: c4visual validate new/ws",
        "",
      ].join("\n"),
    );
    const root = join(parent, "new", "ws");
    expect(JSON.parse(await read(root, "c4visual.json"))).toEqual({
      dslVersion: "0",
      defaultLocale: "en",
    });
    expect(await read(root, "catalog/organization.c4v")).toBe(
      "// The company with its legal entities and sites. Departments declare themselves in departments/<id>/.\n" +
        "\n" +
        'company my_company "My company" {\n' +
        "}\n",
    );
    expect(await read(root, "departments/it/it.c4v")).toContain('department it "IT" {\n}\n');

    const result = await validateJson(root);
    expect(result).toMatchObject({ valid: true, counts: { error: 0, warning: 0, info: 0 } });
    expect(result.diagnostics).toEqual([]);
  });

  test("the commented system example in catalog/systems.c4v is valid DSL", async () => {
    const root = await tempDir();
    await runCli(["init", root, "--lang", "en"]);
    const systems = await read(root, "catalog/systems.c4v");
    const uncommented = systems
      .split("\n")
      .filter((line) => line.startsWith("// ") && line.slice(3).match(/^(system| {2}|\})/))
      .map((line) => line.slice(3))
      .join("\n");
    expect(uncommented).toBe('system erp "ERP" {\n  category erp\n  owner it\n}');
    await writeFiles(root, { "catalog/systems.c4v": `${uncommented}\n` });
    const result = await validateJson(root);
    // Only "not used yet" remains: the example is syntactically and semantically fine.
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["C4V-SYS-002"]);
  });

  test("German by default on a German system, with German comments", async () => {
    const root = await tempDir();
    const { stdout } = await runCli(["init", "."], { cwd: root, systemLocale: "de-DE" });
    expect(stdout.split("\n").at(-2)).toBe("Prüfen Sie ihn mit: c4visual validate");
    expect(JSON.parse(await read(root, "c4visual.json"))).toMatchObject({ defaultLocale: "de" });
    expect(await read(root, "catalog/organization.c4v")).toContain(
      'company mein_unternehmen "Mein Unternehmen" {',
    );
    expect(await read(root, "departments/it/it.c4v")).toMatch(/^\/\/ Eine Abteilung: /);
  });

  test("--name sets the company; the identifier is transliterated, the name escaped", async () => {
    const root = await tempDir();
    await runCli(["init", root, "--name", '  Müller & Söhne "Präzision" GmbH ']);
    expect(await read(root, "catalog/organization.c4v")).toContain(
      'company mueller_soehne_praezision_gmbh "Müller & Söhne \\"Präzision\\" GmbH" {',
    );
    const { stdout } = await runCli(["build", root]);
    expect(JSON.parse(stdout).model.elements["org:mueller_soehne_praezision_gmbh"]).toMatchObject({
      kind: "company",
      name: 'Müller & Söhne "Präzision" GmbH',
    });
    expect((await validateJson(root)).diagnostics).toEqual([]);
  });

  test("a name whose identifier would be a keyword keeps the placeholder identifier", async () => {
    const root = await tempDir();
    await runCli(["init", root, "--name", "System", "--lang", "en"]);
    expect(await read(root, "catalog/organization.c4v")).toContain('company my_company "System" {');
    expect((await validateJson(root)).diagnostics).toEqual([]);
  });

  test("--json lists the created files", async () => {
    const root = await tempDir();
    const { code, stdout, stderr } = await runCli(["init", root, "--json", "--lang", "de"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout) as InitJson).toEqual({
      workspace: root,
      locale: "de",
      files: SCAFFOLD,
    });
  });

  test("never overwrites: one existing file and nothing is written (exit code 2)", async () => {
    const root = await tempDir();
    await writeFiles(root, { "catalog/systems.c4v": "// mine\n" });
    const { code, stdout, stderr } = await runCli(["init", ".", "--lang", "en"], { cwd: root });
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toBe(
      "c4visual: “catalog/systems.c4v” already exists. init never overwrites files.\n",
    );
    expect(await read(root, "catalog/systems.c4v")).toBe("// mine\n");
    expect((await readdir(root)).sort()).toEqual(["catalog"]);

    const existing = await tempDir();
    await runCli(["init", existing]);
    const again = await runCli(["init", ".", "--lang", "en"], { cwd: existing });
    expect(again.code).toBe(2);
    expect(again.stderr).toContain("“c4visual.json” already exists");
  });

  test("a folder argument that is a file exits with 2", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "file"), "x");
    const { code, stderr } = await runCli(["init", "file", "--lang", "en"], { cwd: dir });
    expect(code).toBe(2);
    // ENOTDIR for file/c4visual.json (POSIX) or EEXIST for the folder `file` (Windows).
    expect(stderr).toMatch(/^c4visual: Could not write “file(\/c4visual\.json)?”: E[A-Z]+\n$/);
    expect((await stat(join(dir, "file"))).isFile()).toBe(true);
  });

  test("an empty name is a usage error", async () => {
    const root = await tempDir();
    const { code, stderr } = await runCli(["init", root, "--name", " ", "--lang", "en"]);
    expect(code).toBe(2);
    expect(stderr).toBe(
      "c4visual: The company name must not be empty or contain control characters.\n" +
        "For help, run “c4visual init --help”.\n",
    );
    expect(await readdir(root)).toEqual([]);
  });
});

/** Every file below `root`, POSIX paths relative to it, in path order. */
async function listFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
}

describe("init --example", () => {
  test("writes the example; validate reports exactly the golden README's diagnostics", async () => {
    const parent = await tempDir();
    const exampleFiles = await listFiles(EXAMPLE);
    expect(exampleFiles).toEqual(expect.arrayContaining(["README.md", "c4visual.json"]));
    const { code, stdout, stderr } = await runCli(["init", "--example", "demo", "--lang", "en"], {
      cwd: parent,
    });
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toBe(
      [
        "Created the example company Muster Fertigung GmbH in “demo”:",
        ...exampleFiles.map((path) => `  ${path}`),
        "Check it with: c4visual validate demo",
        "The example has findings on purpose: its README.md lists them.",
        "",
      ].join("\n"),
    );
    const root = join(parent, "demo");
    expect(await listFiles(root)).toEqual(exampleFiles);
    for (const path of exampleFiles) {
      expect(await read(root, path), path).toBe(
        (await read(EXAMPLE, path)).replaceAll("\r\n", "\n"),
      );
    }

    const validated = await runCli(["validate", "demo", "--json", "--lang", "en"], { cwd: parent });
    expect(validated.code).toBe(0);
    const document = JSON.parse(validated.stdout) as ValidationJson;
    expect(document).toMatchObject({
      workspace: root,
      counts: { error: 0, warning: 15, info: 12 },
    });
    expect(
      document.diagnostics
        .map((diagnostic) => `${diagnostic.severity} ${diagnostic.code} ${diagnostic.target}`)
        .sort(),
    ).toEqual(await expectedDiagnostics());
  });

  test("German messages on a German system; --json names the example's language", async () => {
    const parent = await tempDir();
    const human = await runCli(["init", "--example", "beispiel"], {
      cwd: parent,
      systemLocale: "de-DE",
    });
    const lines = human.stdout.split("\n");
    expect(lines[0]).toBe("Beispielunternehmen Muster Fertigung GmbH in „beispiel“ angelegt:");
    expect(lines.slice(-3)).toEqual([
      "Prüfen Sie ihn mit: c4visual validate beispiel",
      "Das Beispiel enthält absichtlich Befunde: Seine README.md listet sie auf.",
      "",
    ]);

    const root = await tempDir();
    const json = await runCli(["init", root, "--example", "--json", "--lang", "en"]);
    expect(json.code).toBe(0);
    expect(json.stderr).toBe("");
    expect(JSON.parse(json.stdout) as InitJson).toEqual({
      workspace: root,
      locale: "de",
      files: await listFiles(EXAMPLE),
    });
  });

  test("never overwrites: one existing file and nothing is written (exit code 2)", async () => {
    for (const lang of ["en", "de"] as const) {
      const root = await tempDir();
      await writeFiles(root, { "catalog/systems.c4v": "// mine\n" });
      const { code, stdout, stderr } = await runCli(["init", ".", "--example", "--lang", lang], {
        cwd: root,
      });
      expect(code).toBe(2);
      expect(stdout).toBe("");
      expect(stderr).toBe(
        lang === "en"
          ? "c4visual: “catalog/systems.c4v” already exists. init never overwrites files.\n"
          : "c4visual: „catalog/systems.c4v“ gibt es bereits. init überschreibt keine Dateien.\n",
      );
      expect(await read(root, "catalog/systems.c4v")).toBe("// mine\n");
      expect(await listFiles(root)).toEqual(["catalog/systems.c4v"]);
    }

    const scaffolded = await tempDir();
    await runCli(["init", scaffolded]);
    const again = await runCli(["init", scaffolded, "--example", "--lang", "en"]);
    expect(again.code).toBe(2);
    expect(again.stderr).toContain("already exists");
  });

  test("--name is a usage error with --example, in both languages", async () => {
    const root = await tempDir();
    const en = await runCli(["init", root, "--example", "--name", "Acme", "--lang", "en"]);
    expect(en).toEqual({
      code: 2,
      stdout: "",
      stderr:
        "c4visual: --name cannot be combined with --example: the example company has its own name.\n" +
        "For help, run “c4visual init --help”.\n",
    });
    const de = await runCli(["init", root, "--example", "--name", "Acme", "--lang", "de"]);
    expect(de.stderr).toBe(
      "c4visual: --name lässt sich nicht mit --example kombinieren: Das Beispielunternehmen hat " +
        "seinen eigenen Namen.\nHilfe zeigt „c4visual init --help“.\n",
    );
    expect(await readdir(root)).toEqual([]);
  });

  test("init --help explains --example in both languages", async () => {
    const en = await runCli(["init", "--help", "--lang", "en"]);
    expect(en.stdout).toMatch(
      /^ {2}--example +Write the example company Muster Fertigung GmbH instead \(German content, findings on purpose\); --lang then only sets the language of the messages\.$/m,
    );
    const de = await runCli(["init", "--help", "--lang", "de"]);
    expect(de.stdout).toMatch(
      /^ {2}--example +Schreibt stattdessen das Beispielunternehmen Muster Fertigung GmbH \(deutsche Inhalte, absichtlich mit Befunden\); --lang wählt dann nur die Sprache der Meldungen\.$/m,
    );
  });
});

test("identifierOf transliterates display names to lower_snake_case", () => {
  expect(identifierOf("Muster Fertigung GmbH")).toBe("muster_fertigung_gmbh");
  expect(identifierOf("Größe & Übermaß AG")).toBe("groesse_uebermass_ag");
  expect(identifierOf("Café Crème")).toBe("cafe_creme");
  expect(identifierOf("  ---ACME---  ")).toBe("acme");
  expect(identifierOf("3D Druck")).toBeUndefined();
  expect(identifierOf("株式会社")).toBeUndefined();
});

test.each(["Con", "AUX", "NUL", "COM1"])(
  "init company name %s keeps the fixed IT department and portable output paths",
  async (name) => {
    const root = await tempDir();
    const outcome = await runCli(["init", root, "--name", name, "--lang", "en", "--json"]);
    expect(outcome.code, outcome.stderr).toBe(0);
    const result = JSON.parse(outcome.stdout) as InitJson;
    expect(result.files).toEqual(SCAFFOLD);
    expect(result.files.every(isPortableWorkspacePath)).toBe(true);
    expect(await read(root, "departments/it/it.c4v")).toContain('department it "IT"');
    expect(await read(root, "catalog/organization.c4v")).toContain(`"${name}"`);
  },
);
