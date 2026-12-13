import { COMMAND_OPTIONS, COMMANDS } from "@c4visual/cli";
import { describe, expect, test } from "vitest";
import packageJson from "../../../package.json" with { type: "json" };
import { OPTIONS } from "../src/args";
import { runCli } from "./helpers";

describe("help", () => {
  test("--help lists every command on stdout and exits with 0", async () => {
    const { code, stdout, stderr } = await runCli(["--help", "--lang", "en"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toBe(
      [
        `c4visual ${packageJson.version}`,
        "Checks and compiles C4visual workspaces: the company architecture as code.",
        "",
        "Usage: c4visual <command> [folder] [options]",
        "",
        "Commands:",
        "  validate [folder]            Check a workspace folder and print its diagnostics.",
        "  build [folder]               Compile a workspace and write the result (model, diagnostics, analyses) as JSON.",
        "  assess [folder]              Print the maturity of each value stream (1.0 to 10.0) with its dimensions, computed by fixed rules from the model.",
        "  export <view> [folder]       Export a view as SVG, the AI context pack as Markdown or JSON, or the dbt file of a DWH system (folder or Git ref).",
        "  diff <base> <head> [folder]  Compare two revisions of a git repository: the elements added, removed and changed between them, and the value scales that differ.",
        "  import <file> [folder]       Import a spreadsheet (.xlsx, .xls, .ods or .csv) of systems, master data, interfaces, capabilities, KPIs, fields or database tables into a workspace folder: a preview, written with --apply.",
        "  init [folder]                Create a new workspace: c4visual.json, catalog/ and departments/.",
        "  mcp [folder]                 Serve the C4visual MCP tools over stdio for a local workspace folder.",
        "",
        "Options:",
        "  --lang de|en   Output language (default: defaultLocale in c4visual.json, then the system language).",
        "  -h, --help     Show this help.",
        "  -v, --version  Show the version.",
        "",
        "Run “c4visual <command> --help” for the options of a command.",
        "Exit codes: 0 no errors, 1 errors found (or more warnings than --max-warnings), 2 usage or IO failure.",
        "",
      ].join("\n"),
    );
  });

  test("no command prints the help on stderr and exits with 2", async () => {
    const { code, stdout, stderr } = await runCli([], { systemLocale: "de-DE" });
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toContain("Aufruf: c4visual <Befehl> [Ordner] [Optionen]");
  });

  test.each(COMMANDS)("%s --help lists its options in both languages", async (command) => {
    for (const lang of ["de", "en"] as const) {
      const { code, stdout } = await runCli([command, "--help", "--lang", lang]);
      expect(code).toBe(0);
      expect(stdout).toMatch(new RegExp(`^(Usage|Aufruf): c4visual ${command} `));
      for (const option of [...COMMAND_OPTIONS[command], "help" as const]) {
        expect(stdout).toContain(OPTIONS[option].flag);
      }
      expect(stdout).not.toContain("{{");
      expect(await runCli(["help", command, "--lang", lang])).toEqual({ code, stdout, stderr: "" });
    }
  });

  test("assess --help explains --stream for the assessment", async () => {
    const { stdout } = await runCli(["assess", "--help", "--lang", "en"]);
    expect(stdout).toContain("Only this value stream, by id (maschinenauftrag)");
  });

  test("mcp --help says that there is no sign-in", async () => {
    const { stdout } = await runCli(["mcp", "--help", "--lang", "en"]);
    expect(stdout).toContain(
      "There is no sign-in: every MCP tool may read the folder (with --ref: every ref of the " +
        "repository).",
    );
  });

  test("--ref <rev> on validate, build and mcp, with mcp's own text", async () => {
    const validate = await runCli(["validate", "--help", "--lang", "en"]);
    const mcp = await runCli(["mcp", "--help", "--lang", "de"]);
    expect(validate.stdout).toMatch(/^ {2}--ref <rev> +Read the commit <rev> \(a branch, tag/m);
    expect(mcp.stdout).toMatch(/^ {2}--ref <Revision> +Stellt das Git-Repository im Ordner/m);
    expect((await runCli(["init", "--ref", "main"])).code).toBe(2);
  });

  test("diff --help names its two revisions and the repository", async () => {
    const en = await runCli(["diff", "--help", "--lang", "en"]);
    expect(en.stdout).toMatch(/^Usage: c4visual diff <base> <head> \[folder\] \[options\]\n/);
    expect(en.stdout).toContain("<base> and <head> are any git revisions.");
    const de = await runCli(["help", "diff", "--lang", "de"]);
    expect(de.stdout).toMatch(/^Aufruf: c4visual diff <Basis> <Ziel> \[Ordner\] \[Optionen\]\n/);
    expect(de.stdout).not.toContain("Exit-Codes");
  });

  test("import --help names the file, the folder and its exit codes", async () => {
    const en = await runCli(["import", "--help", "--lang", "en"]);
    expect(en.stdout).toMatch(/^Usage: c4visual import <file> \[folder\] \[options\]\n/);
    expect(en.stdout).toMatch(/^ {2}--content <content> +What a CSV file contains/m);
    expect(en.stdout).toContain("Exit codes: 0 previewed or written");
    const de = await runCli(["help", "import", "--lang", "de"]);
    expect(de.stdout).toMatch(/^Aufruf: c4visual import <Datei> \[Ordner\] \[Optionen\]\n/);
    expect(de.stdout).toMatch(/^ {2}--content <Inhalt> +Was eine CSV-Datei enthält/m);
  });

  test("import --content names every content kind, fields and tables too", async () => {
    const en = await runCli(["import", "--help", "--lang", "en"]);
    expect(en.stdout).toContain(
      "What a CSV file contains: systems, masterData, interfaces, capabilities, measures, fields or tables (default: from its columns).",
    );
    const de = await runCli(["import", "--help", "--lang", "de"]);
    expect(de.stdout).toContain(
      "Was eine CSV-Datei enthält: systems, masterData, interfaces, capabilities, measures, fields oder tables (Standard: aus ihren Spalten).",
    );
  });

  test("export --help names dbt, --system and the two prefixes", async () => {
    const en = await runCli(["export", "--help", "--lang", "en"]);
    expect(en.stdout).toContain("dbt writes the dbt file models/_c4visual.yml for the DWH system");
    expect(en.stdout).toMatch(/^ {2}--system <id> +dbt: the DWH system the file is for/m);
    expect(en.stdout).toMatch(/^ {2}--prefix <text> +dbt: prefix of the source, exposure/m);
    expect(en.stdout).toMatch(/^ {2}--metric-prefix <text> +dbt: prefix of the metric/m);
    const de = await runCli(["help", "export", "--lang", "de"]);
    expect(de.stdout).toContain("dbt schreibt die dbt-Datei models/_c4visual.yml");
    expect(de.stdout).toMatch(/^ {2}--system <ID> +dbt: das DWH-System, für das die Datei ist/m);
    expect(de.stdout).toMatch(/^ {2}--prefix <Text> +dbt: Präfix der Namen von Quellen/m);
    expect(de.stdout).toMatch(/^ {2}--metric-prefix <Text> +dbt: Präfix der Namen von Metriken/m);
  });

  test("--version prints the version", async () => {
    expect(await runCli(["--version"])).toEqual({
      code: 0,
      stdout: `c4visual ${packageJson.version}\n`,
      stderr: "",
    });
  });

  test("an unknown command is a usage error", async () => {
    expect(await runCli(["lint", "--lang", "en"])).toEqual({
      code: 2,
      stdout: "",
      stderr: "c4visual: Unknown command “lint”.\nFor help, run “c4visual --help”.\n",
    });
  });
});

test.each(["de", "en"] as const)(
  "export --out describes SVG and stdout truthfully in %s",
  async (lang) => {
    const { code, stdout } = await runCli(["export", "--help", "--lang", lang]);
    expect(code).toBe(0);
    const out = stdout.split("\n").find((line) => line.startsWith("  -o, --out "));
    expect(out).toContain("SVG");
    expect(out).toContain("stdout");
    expect(out).not.toContain("JSON");
  },
);
