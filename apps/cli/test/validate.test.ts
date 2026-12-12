import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ValidationJson } from "@c4visual/cli";
import { describe, expect, test } from "vitest";
import {
  CLEAN_FILES,
  EXAMPLE,
  EXAMPLE_ARG,
  expectedDiagnostics,
  runCli,
  tempDir,
  tempWorkspace,
  writeFiles,
} from "./helpers";

function rows(document: ValidationJson): string[] {
  return document.diagnostics
    .map((diagnostic) => `${diagnostic.severity} ${diagnostic.code} ${diagnostic.target}`)
    .sort();
}

describe("validate examples/muster-fertigung", () => {
  test("prints exactly the README's expected diagnostics and exits with 0", async () => {
    const { code, stdout, stderr } = await runCli(["validate", EXAMPLE_ARG, "--lang", "en"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    const lines = stdout.trimEnd().split("\n");
    const expected = await expectedDiagnostics();
    expect(lines).toHaveLength(expected.length + 2);
    expect(lines.at(-2)).toBe("");
    expect(lines.at(-1)).toBe("0 errors, 15 warnings, 13 infos");
    expect(lines).toContain(
      "examples/muster-fertigung/departments/vertrieb/vertrieb.c4v:41:10  Warning  C4V-PR-003  " +
        "Manual handover (Medienbruch) in the process “o2c”: “angebot” passes from “crm” (step “Task_Angebot”) " +
        "to “erp” (step “Task_Auftrag”), but no interface carries it. The data is handed over by hand.",
    );
    // `path:line:column  severity  code  message`, element keys as DSL paths.
    for (const line of lines.slice(0, -2)) {
      expect(line).toMatch(
        /^examples\/muster-fertigung\/\S+\.c4v:\d+:\d+ {2}(Warning|Info) {2}C4V-[A-Z]+-\d{3} {2}\S/,
      );
      expect(line).not.toMatch(/(element|data|interface|process|capability):[a-z]/);
    }
  });

  test("--json prints one document with the README's diagnostics, nothing on stderr", async () => {
    const { code, stdout, stderr } = await runCli([
      "validate",
      EXAMPLE_ARG,
      "--json",
      "--lang",
      "en",
    ]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    const document = JSON.parse(stdout) as ValidationJson;
    expect(document).toMatchObject({
      workspace: EXAMPLE,
      locale: "en",
      valid: true,
      counts: { error: 0, warning: 15, info: 13 },
    });
    expect(document).not.toHaveProperty("tooManyWarnings");
    expect(rows(document)).toEqual(await expectedDiagnostics());
    expect(document.diagnostics).toContainEqual({
      code: "C4V-PR-003",
      severity: "warning",
      message: expect.stringContaining("Manual handover (Medienbruch) in the process “o2c”"),
      target: "process:o2c",
      file: "departments/vertrieb/vertrieb.c4v",
      line: 41,
      column: 10,
      endLine: expect.any(Number),
      endColumn: expect.any(Number),
      params: expect.objectContaining({ process: "process:o2c", data: "data:angebot" }),
    });
  });

  test("the output language: --lang, else defaultLocale of c4visual.json, else the environment", async () => {
    // The example sets "defaultLocale": "de"; it beats the English environment.
    const german = await runCli(["validate", EXAMPLE_ARG], { env: { LANG: "en_US.UTF-8" } });
    expect(german.stdout.trimEnd().split("\n").at(-1)).toBe("0 Fehler, 15 Warnungen, 13 Hinweise");
    expect(german.stdout).toContain("Warnung  C4V-PR-003  Medienbruch im Prozess „o2c“");

    const english = await runCli(["validate", EXAMPLE_ARG, "--lang", "en"], {
      env: { LANG: "de_DE.UTF-8" },
    });
    expect(english.stdout).toContain("0 errors, 15 warnings, 13 infos");

    const root = await tempWorkspace(CLEAN_FILES, { dslVersion: "0" });
    expect((await runCli(["validate", root], { env: { LANG: "de_DE.UTF-8" } })).stdout).toBe(
      "0 Fehler, 0 Warnungen, 0 Hinweise\n",
    );
    expect((await runCli(["validate", root], { systemLocale: "de-DE" })).stdout).toBe(
      "0 Fehler, 0 Warnungen, 0 Hinweise\n",
    );
    expect((await runCli(["validate", root], { systemLocale: "en-US" })).stdout).toBe(
      "0 errors, 0 warnings, 0 infos\n",
    );
  });

  test("the folder defaults to the cwd; paths are printed relative to it", async () => {
    const { code, stdout } = await runCli(["validate", "--lang", "en"], { cwd: EXAMPLE });
    expect(code).toBe(0);
    expect(stdout).toContain("departments/vertrieb/vertrieb.c4v:41:10  Warning  C4V-PR-003");
    expect(stdout).not.toContain("examples/");
  });

  test.runIf(process.platform === "win32")("accepts Windows paths with backslashes", async () => {
    const slash = await runCli(["validate", EXAMPLE_ARG, "--lang", "en"]);
    const backslash = await runCli(["validate", "examples\\muster-fertigung", "--lang", "en"]);
    expect(backslash).toEqual(slash);
    const absolute = await runCli(["validate", EXAMPLE, "--lang", "en"]);
    expect(absolute).toEqual(slash);
  });
});

describe("--max-warnings", () => {
  test("more warnings than allowed exit with 1", async () => {
    const { code, stdout } = await runCli([
      "validate",
      EXAMPLE_ARG,
      "--lang",
      "en",
      "--max-warnings",
      "5",
    ]);
    expect(code).toBe(1);
    expect(stdout.trimEnd().split("\n").slice(-2)).toEqual([
      "0 errors, 15 warnings, 13 infos",
      "Too many warnings: 15, at most 5 allowed.",
    ]);
  });

  test("as many warnings as allowed exit with 0", async () => {
    const { code, stdout } = await runCli(["validate", EXAMPLE_ARG, "--max-warnings", "15"]);
    expect(code).toBe(0);
    expect(stdout).not.toContain("Zu viele Warnungen");
  });

  test("--json reports the limit", async () => {
    const { code, stdout } = await runCli(["validate", EXAMPLE_ARG, "--json", "--max-warnings=0"]);
    expect(code).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject({
      valid: true,
      maxWarnings: 0,
      tooManyWarnings: true,
    });
  });
});

describe("workspaces with errors exit with 1", () => {
  test("a syntax error", async () => {
    const root = await tempWorkspace({ ...CLEAN_FILES, "catalog/broken.c4v": "system erp {\n" });
    const { code, stdout, stderr } = await runCli(["validate", root, "--lang", "en"], {
      cwd: root,
    });
    expect(code).toBe(1);
    expect(stderr).toBe("");
    expect(stdout).toMatch(/^catalog\/broken\.c4v:1:\d+ {2}Error {2}C4V-SYN-001 {2}Syntax error/m);
    expect(stdout).toMatch(/^[1-9]\d* errors?, \d+ warnings?, \d+ infos?$/m);
  });

  test("no c4visual.json: C4V-FILE-005 at the workspace itself", async () => {
    const root = await tempDir();
    await writeFiles(root, CLEAN_FILES);
    const { code, stdout } = await runCli(["validate", ".", "--lang", "en"], { cwd: root });
    expect(code).toBe(1);
    expect(stdout).toBe(
      ".  Error  C4V-FILE-005  “c4visual.json” is missing or does not set a supported DSL version " +
        "(“dslVersion”: “”; supported: 0). Nothing else is checked until it does.\n" +
        "\n1 error, 0 warnings, 0 infos\n",
    );
    const json = await runCli(["validate", root, "--json"]);
    expect(JSON.parse(json.stdout)).toMatchObject({
      valid: false,
      diagnostics: [{ code: "C4V-FILE-005", severity: "error", params: { file: "c4visual.json" } }],
    });
  });
});

describe("usage and IO failures exit with 2", () => {
  test("a missing folder", async () => {
    const { code, stdout, stderr } = await runCli(["validate", "nowhere", "--lang", "en"]);
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toBe("c4visual: Workspace folder not found: “nowhere”.\n");
  });

  test("--json keeps stdout empty on failure", async () => {
    const { code, stdout, stderr } = await runCli(["validate", "nowhere", "--json"]);
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toContain("nowhere");
  });

  test("a file that is not UTF-8", async () => {
    const root = await tempWorkspace(CLEAN_FILES);
    await writeFile(join(root, "catalog", "latin1.c4v"), Buffer.from([0x2f, 0x2f, 0xe4, 0x0a]));
    const { code, stderr } = await runCli(["validate", root, "--lang", "en"], { cwd: root });
    expect(code).toBe(2);
    expect(stderr).toBe("c4visual: “catalog/latin1.c4v” is not valid UTF-8.\n");
  });

  test("a usage error names the help of the command, in the chosen language", async () => {
    const { code, stdout, stderr } = await runCli(["validate", "--bogus", "--lang", "de"]);
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toBe(
      "c4visual: Unbekannte Option --bogus.\nHilfe zeigt „c4visual validate --help“.\n",
    );
  });
});
