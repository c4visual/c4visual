import type { ValidationJson } from "@c4visual/cli";
import { describe, expect, test } from "vitest";
import { runCli, tempWorkspace } from "./helpers";

// `validate --today <date>` (spec §5): the date-relative findings of the well-known
// properties (C4V-VAL-008, C4V-VAL-009) for a reference date. A compile never reads a clock; the
// command adds them, for the given date or the current one.

const FILES = {
  "catalog/organization.c4v": 'company acme "Acme" {\n}\n',
  "catalog/systems.c4v": [
    'system erp "ERP" {',
    "  owner vertrieb",
    "  properties {",
    '    vendor_support_until "2026-06-30"',
    '    contract_end "2027-03-31"',
    '    notice_period_months "6"',
    "  }",
    "}",
    "",
  ].join("\n"),
  "departments/vertrieb/vertrieb.c4v": [
    'department vertrieb "Vertrieb" {',
    '  process o2c "Order to Cash" {',
    '    step auftrag "Auftrag erfassen" { system erp }',
    "  }",
    "}",
    "",
  ].join("\n"),
};

async function validate(args: readonly string[], now?: Date): Promise<ValidationJson> {
  const workspace = await tempWorkspace(FILES);
  const { code, stdout, stderr } = await runCli(
    ["validate", workspace, "--json", ...args],
    now === undefined ? {} : { now },
  );
  expect(stderr).toBe("");
  expect(code).toBe(0);
  return JSON.parse(stdout) as ValidationJson;
}

const codes = (document: ValidationJson) => document.diagnostics.map((item) => item.code);

describe("validate --today", () => {
  test("the findings of the given date, named in the JSON", async () => {
    const before = await validate(["--today", "2026-06-30"]);
    expect(before.today).toBe("2026-06-30");
    expect(codes(before)).toEqual([]);
    const after = await validate(["--today", "2026-11-14"]);
    expect(codes(after)).toEqual(["C4V-VAL-008", "C4V-VAL-009"]);
    expect(after.counts).toEqual({ error: 0, warning: 0, info: 2 });
    expect(after.diagnostics.map((item) => item.message)).toEqual([
      "Vendor support for the system “erp” ended on 2026-06-30, but processes still use it.",
      "The contract for “erp” ends on 2027-03-31. The time to give notice ended on 2026-09-30.",
    ]);
    expect(after.diagnostics[0]).toMatchObject({
      severity: "info",
      target: "element:erp",
      file: "catalog/systems.c4v",
      line: 1,
      column: 8,
    });
    // In time: 90 days before the last day to give notice, while the vendor still supports it.
    const early = await validate(["--today", "2026-07-02"]);
    expect(codes(early)).toEqual(["C4V-VAL-008", "C4V-VAL-009"]);
    expect(early.diagnostics[1]?.message).toContain("You can give notice until 2026-09-30.");
    const ended = await validate(["--today=2027-04-01"]);
    expect(codes(ended)).toEqual(["C4V-VAL-008"]);
  });

  test("without the option: the clock's local date", async () => {
    const early = await validate([], new Date(2026, 5, 30, 23, 59));
    expect(early.today).toBe("2026-06-30");
    expect(codes(early)).toEqual([]);
    const late = await validate([], new Date(2026, 6, 1, 0, 1));
    expect(late.today).toBe("2026-07-01");
    expect(codes(late)).toEqual(["C4V-VAL-008"]);
  });

  test("the report lists them with the compile's findings and counts them", async () => {
    const workspace = await tempWorkspace(FILES);
    const { code, stdout } = await runCli(["validate", workspace, "--today", "2026-11-14"]);
    expect(code).toBe(0);
    const lines = stdout.trimEnd().split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/systems\.c4v:1:8 {2}Info {2}C4V-VAL-008 {2}Vendor support/);
    expect(lines[1]).toMatch(/systems\.c4v:1:8 {2}Info {2}C4V-VAL-009 {2}The contract/);
    expect(lines.at(-1)).toBe("0 errors, 0 warnings, 2 infos");
  });

  test("a value that is no date is a usage error; build has no such option", async () => {
    const workspace = await tempWorkspace(FILES);
    for (const value of ["14.11.2026", "2026-02-30", "heute"]) {
      const wrong = await runCli(["validate", workspace, "--today", value, "--lang", "en"]);
      expect(wrong.code).toBe(2);
      expect(wrong.stderr).toContain(`--today needs a date as YYYY-MM-DD, not “${value}”.`);
    }
    const build = await runCli(["build", workspace, "--today", "2026-11-14", "--lang", "en"]);
    expect(build.code).toBe(2);
    expect(build.stderr).toContain("Unknown option --today");
  });

  test("the help names the option", async () => {
    const help = await runCli(["validate", "--help", "--lang", "en"]);
    expect(help.stdout).toMatch(/^ {2}--today <date> +Reference date of the date-relative hints/m);
    const hilfe = await runCli(["validate", "--help", "--lang", "de"]);
    expect(hilfe.stdout).toMatch(/^ {2}--today <Datum> +Stichtag der datumsabhängigen Hinweise/m);
  });
});
