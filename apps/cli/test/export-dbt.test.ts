// `c4visual export dbt`: the dbt file of `packages/context-pack`, byte for byte,
// from a folder or a git ref, for one DWH system, in either language and with the prefixes. The
// web's „Exportieren“ menu builds the same bytes (apps/web/test/export-dbt.test.tsx).
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { exportDbt } from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import { FolderWorkspace, GitWorkspace } from "@c4visual/workspace";
import { expect, test } from "vitest";
import { parseCommandLine } from "../src/args";
import { importHistory } from "./git-fixture";
import { CLEAN_FILES, EXAMPLE, EXAMPLE_ARG, runCli, tempDir, tempWorkspace } from "./helpers";

const folder = new FolderWorkspace(EXAMPLE);
const files = folder.readFiles();
const example = files.then(compile);

test("the file on stdout is the package's text for the system, in the workspace's language", async () => {
  const result = await runCli(["export", "dbt", EXAMPLE_ARG, "--system", "erp"]);
  expect(result.code).toBe(0);
  const { model } = await example;
  // The example's defaultLocale is de; a folder has no commit. Its DWH lives on the ERP.
  const expected = exportDbt(model, { system: "element:erp", locale: "de" });
  expect(result.stdout).toBe(expected);
  expect(result.stdout).toContain("version: 2");
  expect(result.stderr).toContain("0 Fehler");
  // The key names the same system.
  const byKey = await runCli(["export", "dbt", EXAMPLE_ARG, "--system", "element:erp"]);
  expect(byKey.stdout).toBe(expected);
});

test("files in both languages and with the prefixes are byte-identical to the package's", async () => {
  const dir = await tempDir();
  const { model } = await example;
  for (const locale of ["de", "en"] as const) {
    const out = join(dir, "models", `_c4visual-${locale}.yml`);
    const args = ["export", "dbt", EXAMPLE_ARG, "--system", "erp", "--lang", locale];
    const prefixes = ["--prefix", "acme_", "--metric-prefix=c4v_"];
    const result = await runCli([...args, ...prefixes, "--out", out]);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain(
      locale === "de" ? "dbt-Datei geschrieben:" : "dbt file written:",
    );
    const text = (await readFile(out)).toString("utf8");
    expect(text).toBe(
      exportDbt(model, { system: "element:erp", locale, prefix: "acme_", metricPrefix: "c4v_" }),
    );
    expect(text).toContain(`name: "acme_erp_dbo"`);
    expect((await runCli([...args, ...prefixes])).stdout).toBe(text);
  }
  // An empty prefix is a valid one: the names without any.
  const bare = await runCli(["export", "dbt", EXAMPLE_ARG, "--system", "erp", "--prefix", ""]);
  expect(bare.code).toBe(0);
  expect(bare.stdout).toBe(exportDbt(model, { system: "element:erp", locale: "de", prefix: "" }));
});

test("a git ref's file names that commit, as the web's download does", async () => {
  const dir = await tempDir();
  const git = await GitWorkspace.init(join(dir, "company.git"));
  // With the texts of its documents: without one the workspace has an error and exports nothing.
  const upsert = Object.fromEntries(await files);
  for (const { path } of await folder.listDocuments()) {
    upsert[path] = (await folder.readDocumentText(path)) ?? "";
  }
  const ids = await importHistory(git, { base: { branch: "main", parent: null, upsert } });
  const result = await runCli([
    "export",
    "dbt",
    git.gitDir,
    "--ref",
    "main",
    "--system",
    "erp",
    "--lang",
    "en",
  ]);
  expect(result.code).toBe(0);
  const compiled = await compile(await git.readFiles(ids.base));
  expect(result.stdout).toBe(
    exportDbt(compiled.model, { system: "element:erp", locale: "en", commit: ids.base }),
  );
  expect(result.stdout).toContain(ids.base);
});

test("a system that is no DWH system, a bad prefix or another option is refused", async () => {
  const run = (...args: string[]) =>
    runCli(["export", "dbt", EXAMPLE_ARG, ...args, "--lang", "en"]);
  for (const args of [
    [],
    ["--system", "wms"],
    ["--system", "erp.db"],
    ["--system", "nichts"],
    ["--system", "erp", "--prefix", "1x"],
    ["--system", "erp", "--metric-prefix", "a-b"],
    ["--system", "erp", "--format", "yaml"],
    ["--system", "erp", "--theme", "dark"],
    ["--system", "erp", "--focus", "element:erp"],
    ["--system", "erp", "--today", "2026-11-30"],
    ["--system", "erp", "--json"],
  ]) {
    const result = await run(...args);
    expect(result.code, args.join(" ")).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain("Unexpected");
  }
  expect((await run()).stderr).toContain(
    "export dbt needs --system <id>: the DWH system the file is for.",
  );
  expect((await run("--system", "wms")).stderr).toContain(
    "--system needs one of the workspace's DWH systems (erp), not “wms”.",
  );
  expect((await run("--system", "erp", "--metric-prefix", "a-b")).stderr).toContain(
    "--metric-prefix takes letters, digits and _, not starting with a digit, or nothing; not “a-b”.",
  );
  expect((await run("--system", "erp", "--format", "yaml")).stderr).toContain(
    "--format is not available for view dbt.",
  );
  // The dbt options belong to dbt alone.
  expect((await runCli(["export", "context", "--prefix", "x", "--lang", "en"])).stderr).toContain(
    "--prefix is not available for view context.",
  );
  expect(
    (await runCli(["export", "landscape", "--system", "erp", "--lang", "en"])).stderr,
  ).toContain("--system is not available for view landscape.");
  expect((await runCli(["export", "--lang", "en"])).stderr).toContain(
    "export needs a view: landscape, processJourney, masterDataMap, capabilityHeatmap, data-model, lineage, process-map, context, dbt.",
  );
});

test("a workspace without a DWH system says so; compiler errors write no file", async () => {
  const clean = await tempWorkspace(CLEAN_FILES);
  const none = await runCli(["export", "dbt", clean, "--system", "acme", "--lang", "en"]);
  expect(none.code).toBe(2);
  expect(none.stderr).toContain("The workspace has no DWH system");
  const dir = await tempWorkspace({ ...CLEAN_FILES, "catalog/bad.c4v": "system {" });
  const out = join(dir, "_c4visual.yml");
  expect((await runCli(["export", "dbt", dir, "--system", "x", "--out", out])).code).toBe(1);
  await expect(stat(out)).rejects.toMatchObject({ code: "ENOENT" });
});

test("export dbt parses to the dbt arguments and keeps --ref and the folder", () => {
  expect(
    parseCommandLine([
      "export",
      "dbt",
      "workspace-dir",
      "--ref",
      "main",
      "--system",
      "bi",
      "--prefix=",
      "--metric-prefix",
      "m_",
    ]),
  ).toEqual({
    kind: "run",
    command: "export",
    dir: "workspace-dir",
    options: {
      json: false,
      ref: "main",
      exportView: { view: "dbt", system: "bi", prefix: "", metricPrefix: "m_" },
    },
  });
  // Only the prefixes may be empty.
  expect(parseCommandLine(["export", "dbt", "--system="])).toMatchObject({
    kind: "error",
    error: { key: "cli.error.missingValue" },
  });
});
