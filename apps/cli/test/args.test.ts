import { describe, expect, test } from "vitest";
import { parseCommandLine } from "../src/args";

describe("parseCommandLine", () => {
  test("command, folder and options in any order", () => {
    expect(
      parseCommandLine(["--lang", "de", "validate", "--json", "ws", "--max-warnings=3"]),
    ).toEqual({
      kind: "run",
      command: "validate",
      dir: "ws",
      options: { json: true, lang: "de", maxWarnings: 3 },
    });
  });

  test("the folder is optional and kept as typed (backslashes included)", () => {
    expect(parseCommandLine(["validate"])).toEqual({
      kind: "run",
      command: "validate",
      options: { json: false },
    });
    expect(parseCommandLine(["validate", "examples\\muster-fertigung"])).toMatchObject({
      dir: "examples\\muster-fertigung",
    });
  });

  test("build takes --out / -o, `-` included; init takes --name", () => {
    expect(parseCommandLine(["build", "-o", "out/model.json"])).toMatchObject({
      options: { out: "out/model.json" },
    });
    expect(parseCommandLine(["build", "--out", "-"])).toMatchObject({ options: { out: "-" } });
    expect(parseCommandLine(["init", "ws", "--name", "Müller GmbH"])).toMatchObject({
      dir: "ws",
      options: { name: "Müller GmbH" },
    });
  });

  test("init takes --example, a flag, before or after the folder", () => {
    for (const argv of [
      ["init", "--example", "demo"],
      ["init", "demo", "--example"],
    ]) {
      expect(parseCommandLine(argv)).toEqual({
        kind: "run",
        command: "init",
        dir: "demo",
        options: { example: true, json: false },
      });
    }
    expect(parseCommandLine(["init", "demo"])).not.toHaveProperty("options.example");
  });

  test("assess takes --stream and --ref; other commands refuse --stream", () => {
    expect(parseCommandLine(["assess", "ws", "--stream", "o2c", "--ref", "main"])).toEqual({
      kind: "run",
      command: "assess",
      dir: "ws",
      options: { json: false, ref: "main", stream: "o2c" },
    });
    expect(parseCommandLine(["validate", "--stream", "o2c"])).toMatchObject({
      kind: "error",
      error: { key: "cli.error.unknownOption", params: { option: "--stream" } },
    });
  });

  test("validate, build and mcp take --ref <rev>, kept as typed", () => {
    expect(parseCommandLine(["validate", "repo.git", "--ref", "origin/main"])).toEqual({
      kind: "run",
      command: "validate",
      dir: "repo.git",
      options: { json: false, ref: "origin/main" },
    });
    expect(parseCommandLine(["build", "--ref=main~1"])).toMatchObject({
      options: { ref: "main~1" },
    });
    expect(parseCommandLine(["mcp", "--ref", "snapshot/ist-2026"])).toMatchObject({
      options: { ref: "snapshot/ist-2026" },
    });
    expect(parseCommandLine(["validate", "--ref"])).toMatchObject({
      kind: "error",
      error: { key: "cli.error.missingValue", params: { option: "--ref" } },
    });
    expect(parseCommandLine(["init", "--ref", "main"])).toMatchObject({
      kind: "error",
      error: { key: "cli.error.unknownOption", params: { option: "--ref" } },
    });
  });

  test("diff takes two revisions, then the folder", () => {
    expect(parseCommandLine(["diff", "main", "scenario/erp-2027", "repo.git", "--json"])).toEqual({
      kind: "run",
      command: "diff",
      dir: "repo.git",
      options: { json: true, revisions: ["main", "scenario/erp-2027"] },
    });
    expect(parseCommandLine(["diff", "--lang", "de", "main~1", "main"])).toEqual({
      kind: "run",
      command: "diff",
      options: { json: false, lang: "de", revisions: ["main~1", "main"] },
    });
    expect(parseCommandLine(["validate", "ws"])).not.toHaveProperty("options.revisions");
  });

  test("import takes the file, then the folder", () => {
    expect(
      parseCommandLine(["import", "inventar.xlsx", "ws", "--apply", "--content", "systems"]),
    ).toEqual({
      kind: "run",
      command: "import",
      dir: "ws",
      options: { apply: true, content: "systems", json: false, file: "inventar.xlsx" },
    });
    expect(parseCommandLine(["import", "--content=interfaces", "liste.csv"])).toEqual({
      kind: "run",
      command: "import",
      options: { content: "interfaces", json: false, file: "liste.csv" },
    });
    expect(parseCommandLine(["validate", "ws"])).not.toHaveProperty("options.file");
    // The Kennzahlenhandbuch as a CSV file.
    expect(parseCommandLine(["import", "kennzahlen.csv", "--content", "measures"])).toEqual({
      kind: "run",
      command: "import",
      options: { content: "measures", json: false, file: "kennzahlen.csv" },
    });
    // The fields as a CSV file.
    expect(parseCommandLine(["import", "felder.csv", "--content", "fields"])).toEqual({
      kind: "run",
      command: "import",
      options: { content: "fields", json: false, file: "felder.csv" },
    });
    // A filtered schema list as a CSV file.
    expect(parseCommandLine(["import", "spalten.csv", "--content", "tables"])).toEqual({
      kind: "run",
      command: "import",
      options: { content: "tables", json: false, file: "spalten.csv" },
    });
  });

  test("`--` ends the options", () => {
    expect(parseCommandLine(["validate", "--", "--json"])).toMatchObject({
      dir: "--json",
      options: { json: false },
    });
  });

  test("help, version and missing commands", () => {
    expect(parseCommandLine([])).toEqual({ kind: "help", missingCommand: true });
    expect(parseCommandLine(["--help"])).toEqual({ kind: "help" });
    expect(parseCommandLine(["-h", "--lang", "en"])).toEqual({ kind: "help", lang: "en" });
    expect(parseCommandLine(["help", "build"])).toEqual({ kind: "help", command: "build" });
    expect(parseCommandLine(["mcp", "--help"])).toEqual({ kind: "help", command: "mcp" });
    // --help wins over a bad option, so users can always get help.
    expect(parseCommandLine(["validate", "--bogus", "-h"])).toEqual({
      kind: "help",
      command: "validate",
    });
    expect(parseCommandLine(["--version"])).toEqual({ kind: "version" });
    expect(parseCommandLine(["validate", "-v"])).toEqual({ kind: "version" });
  });

  test.each([
    [["bogus"], "cli.error.unknownCommand", { command: "bogus" }],
    [["help", "bogus"], "cli.error.unknownCommand", { command: "bogus" }],
    [["validate", "--bogus"], "cli.error.unknownOption", { option: "--bogus" }],
    [["validate", "--json=yes"], "cli.error.unknownOption", { option: "--json=yes" }],
    [["mcp", "--json"], "cli.error.unknownOption", { option: "--json" }],
    [["validate", "--out", "x"], "cli.error.unknownOption", { option: "--out" }],
    [["init", "--max-warnings", "1"], "cli.error.unknownOption", { option: "--max-warnings" }],
    [["validate", "--example"], "cli.error.unknownOption", { option: "--example" }],
    [["init", "--example=yes"], "cli.error.unknownOption", { option: "--example=yes" }],
    [["validate", "--lang"], "cli.error.missingValue", { option: "--lang" }],
    [["validate", "--lang", "--json"], "cli.error.missingValue", { option: "--lang" }],
    [["build", "--out="], "cli.error.missingValue", { option: "--out" }],
    [["validate", "--lang", "fr"], "cli.error.lang", { value: "fr" }],
    [["validate", "--max-warnings", "-1"], "cli.error.maxWarnings", { value: "-1" }],
    [["validate", "--max-warnings", "1.5"], "cli.error.maxWarnings", { value: "1.5" }],
    [["validate", "a", "b"], "cli.error.tooManyArguments", { value: "b" }],
    [["diff"], "cli.error.diffRevisions", {}],
    [["diff", "main"], "cli.error.diffRevisions", {}],
    [["diff", "a", "b", "repo", "extra"], "cli.error.tooManyArguments", { value: "extra" }],
    [["diff", "a", "b", "--ref", "main"], "cli.error.unknownOption", { option: "--ref" }],
    [["import"], "cli.error.importFile", {}],
    [["import", "a.csv", "ws", "extra"], "cli.error.tooManyArguments", { value: "extra" }],
    [["import", "a.csv", "--ref", "main"], "cli.error.unknownOption", { option: "--ref" }],
    [["validate", "--apply"], "cli.error.unknownOption", { option: "--apply" }],
    [
      ["import", "a.csv", "--content", "roles"],
      "cli.error.content",
      {
        value: "roles",
        kinds: "systems, masterData, interfaces, capabilities, measures, fields, tables",
      },
    ],
  ])("%j is a usage error", (argv, key, params) => {
    expect(parseCommandLine(argv)).toMatchObject({ kind: "error", error: { key, params } });
  });

  test("a usage error keeps a valid --lang and the command for the hint", () => {
    expect(parseCommandLine(["validate", "--bogus", "--lang", "de"])).toEqual({
      kind: "error",
      error: { key: "cli.error.unknownOption", params: { option: "--bogus" } },
      command: "validate",
      lang: "de",
    });
  });
});
