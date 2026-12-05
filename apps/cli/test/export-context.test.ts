// `c4visual export context`: the AI context pack of `packages/context-pack`, byte for byte,
// from a folder or a git ref, in Markdown or JSON and either language.
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { contextPack, contextPackJson, contextPackMarkdown } from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import { FolderWorkspace, GitWorkspace } from "@c4visual/workspace";
import { expect, test } from "vitest";
import { parseCommandLine } from "../src/args";
import { importHistory } from "./git-fixture";
import { CLEAN_FILES, EXAMPLE, EXAMPLE_ARG, runCli, tempDir, tempWorkspace } from "./helpers";

const example = new FolderWorkspace(EXAMPLE).readFiles().then(compile);

test("Markdown on stdout is the package's text in the workspace's language, the report on stderr", async () => {
  const result = await runCli(["export", "context", EXAMPLE_ARG]);
  expect(result.code).toBe(0);
  const { model } = await example;
  // The example's defaultLocale is de; a folder has no commit.
  expect(result.stdout).toBe(contextPackMarkdown(contextPack(model, { locale: "de" })));
  expect(result.stdout).toContain("`measure:");
  expect(result.stderr).toContain("0 Fehler");
});

test("JSON and Markdown files in both languages are byte-identical to the package's and stable", async () => {
  const dir = await tempDir();
  const { model } = await example;
  for (const locale of ["de", "en"] as const)
    for (const format of ["json", "markdown"] as const) {
      const out = join(dir, "nested", `pack-${locale}.${format === "json" ? "json" : "md"}`);
      const args = ["export", "context", EXAMPLE_ARG, "--format", format, "--lang", locale];
      const result = await runCli([...args, "--out", out]);
      expect(result.code).toBe(0);
      expect(result.stderr).toBe("");
      expect(result.stdout).toContain(
        locale === "de" ? "Kontextpaket geschrieben:" : "Context pack written:",
      );
      const pack = contextPack(model, { locale });
      const bytes = await readFile(out);
      expect(bytes.toString("utf8")).toBe(
        format === "json" ? contextPackJson(pack) : contextPackMarkdown(pack),
      );
      expect(
        (await runCli(["export", "context", EXAMPLE_ARG, "--format", format, "--lang", locale]))
          .stdout,
      ).toBe(bytes.toString("utf8"));
    }
});

test("a git ref's pack names that commit, as MCP's get_context_pack does", async () => {
  const dir = await tempDir();
  const git = await GitWorkspace.init(join(dir, "company.git"));
  const ids = await importHistory(git, {
    base: {
      branch: "main",
      parent: null,
      upsert: { "c4visual.json": '{"dslVersion":"0","defaultLocale":"en"}', ...CLEAN_FILES },
    },
  });
  const result = await runCli([
    "export",
    "context",
    git.gitDir,
    "--ref",
    "main",
    "--format",
    "json",
  ]);
  expect(result.code).toBe(0);
  const compiled = await compile(await git.readFiles(ids.base));
  expect(result.stdout).toBe(
    contextPackJson(contextPack(compiled.model, { locale: "en", commit: ids.base })),
  );
  expect(JSON.parse(result.stdout).chunks[0].data.commit).toBe(ids.base);
});

test("view options, --today and other formats are refused; compiler errors write no pack", async () => {
  for (const args of [
    ["--format", "svg"],
    ["--format", "md"],
    ["--theme", "dark"],
    ["--focus", "data:kunde"],
    ["--audience", "expert"],
    ["--color-by", "lifecycle"],
    ["--today", "2026-11-15"],
    ["--json"],
  ]) {
    const result = await runCli(["export", "context", EXAMPLE_ARG, ...args, "--lang", "en"]);
    expect(result.code, args.join(" ")).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain("Unexpected");
  }
  expect((await runCli(["export", "context", "--theme", "dark", "--lang", "en"])).stderr).toContain(
    "--theme is not available for view context.",
  );
  expect((await runCli(["export", "--lang", "en"])).stderr).toContain(
    "export needs a view: landscape, processJourney, masterDataMap, capabilityHeatmap, data-model, lineage, process-map, context, dbt.",
  );
  const dir = await tempWorkspace({ ...CLEAN_FILES, "catalog/bad.c4v": "system {" });
  const out = join(dir, "pack.md");
  expect((await runCli(["export", "context", dir, "--out", out])).code).toBe(1);
  await expect(stat(out)).rejects.toMatchObject({ code: "ENOENT" });
});

test("export context parses to the context arguments and keeps --ref and the folder", () => {
  expect(
    parseCommandLine(["export", "context", "workspace-dir", "--ref", "main", "--format", "json"]),
  ).toEqual({
    kind: "run",
    command: "export",
    dir: "workspace-dir",
    options: { json: false, ref: "main", exportView: { view: "context", format: "json" } },
  });
  expect(parseCommandLine(["export", "context"])).toMatchObject({
    kind: "run",
    options: { exportView: { view: "context" } },
  });
});
