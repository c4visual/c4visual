import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BuildJson } from "@c4visual/cli";
import { type CompileResult, compile } from "@c4visual/engine";
import { FolderWorkspace } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import { CLEAN_FILES, EXAMPLE, EXAMPLE_ARG, runCli, tempDir, tempWorkspace } from "./helpers";

const exampleResult: Promise<CompileResult> = new FolderWorkspace(EXAMPLE)
  .readFiles()
  .then(compile);

describe("build", () => {
  test("--out writes the CompileResult as JSON and reports the diagnostics", async () => {
    const dir = await tempDir();
    const out = join(dir, "nested", "model.json");
    const { code, stdout, stderr } = await runCli([
      "build",
      EXAMPLE_ARG,
      "--out",
      out,
      "--lang",
      "en",
    ]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    const written = await readFile(out, "utf8");
    expect(JSON.parse(written)).toStrictEqual(JSON.parse(JSON.stringify(await exampleResult)));
    expect(written.endsWith("}\n")).toBe(true);
    const lines = stdout.trimEnd().split("\n");
    expect(lines.slice(-2, -1)).toEqual(["0 errors, 15 warnings, 12 infos"]);
    expect(lines.at(-1)).toMatch(/^Wrote “.+model\.json”: 195 elements from 19 files\.$/);
  });

  test("the same folder gives the same bytes", async () => {
    const dir = await tempDir();
    const a = join(dir, "a.json");
    const b = join(dir, "b.json");
    await runCli(["build", EXAMPLE_ARG, "-o", a]);
    await runCli(["build", EXAMPLE_ARG, "-o", b]);
    expect(await readFile(a, "utf8")).toBe(await readFile(b, "utf8"));
  });

  test("without --out (or with -) the result goes to stdout and the report to stderr", async () => {
    for (const argv of [
      ["build", EXAMPLE_ARG, "--lang", "en"],
      ["build", EXAMPLE_ARG, "--out", "-", "--lang", "en"],
    ]) {
      const { code, stdout, stderr } = await runCli(argv);
      expect(code).toBe(0);
      expect(JSON.parse(stdout)).toStrictEqual(JSON.parse(JSON.stringify(await exampleResult)));
      expect(stderr.trimEnd().split("\n").at(-1)).toBe("0 errors, 15 warnings, 12 infos");
    }
  });

  test("--json without --out: stdout is the result, stderr stays empty", async () => {
    const { stdout, stderr } = await runCli(["build", EXAMPLE_ARG, "--json"]);
    expect(JSON.parse(stdout)).toHaveProperty("stats.elements", 195);
    expect(stderr).toBe("");
  });

  test("--json with --out prints the validation document and the written path", async () => {
    const out = join(await tempDir(), "model.json");
    const { code, stdout, stderr } = await runCli(["build", EXAMPLE_ARG, "-o", out, "--json"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    const document = JSON.parse(stdout) as BuildJson;
    expect(document).toMatchObject({
      workspace: EXAMPLE,
      out,
      locale: "de",
      valid: true,
      counts: { error: 0, warning: 15, info: 12 },
    });
    expect(document.diagnostics).toHaveLength(27);
  });

  test("a workspace with errors is still written, with exit code 1", async () => {
    const root = await tempWorkspace({ ...CLEAN_FILES, "catalog/broken.c4v": "system {\n" });
    const out = join(root, "model.json");
    const { code } = await runCli(["build", root, "-o", out]);
    expect(code).toBe(1);
    const result = JSON.parse(await readFile(out, "utf8")) as CompileResult;
    expect(result.stats.diagnostics.error).toBeGreaterThan(0);
  });

  test("--max-warnings applies as in validate", async () => {
    const out = join(await tempDir(), "model.json");
    const { code } = await runCli(["build", EXAMPLE_ARG, "-o", out, "--max-warnings", "2"]);
    expect(code).toBe(1);
  });

  test("an output path that cannot be written exits with 2", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "file"), "not a folder");
    const { code, stdout, stderr } = await runCli(
      ["build", EXAMPLE, "-o", join(dir, "file", "model.json"), "--lang", "en"],
      { cwd: dir },
    );
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toMatch(/^c4visual: Could not write “file(\/model\.json)?”: E[A-Z]+\n$/);
  });
});
