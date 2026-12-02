import type { SetReportField } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { type LinkedWorkspace, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { example, GESCHAEFTSFUEHRUNG, PRODUKTION, planned, reportOf } from "./kpi-edit-helpers.js";
import { link } from "./link-helpers.js";

// `setReportField` (ADR-0022 update 2026-11-28, spec §12): one field of a department's
// report, through the round-trip harness (idempotent: a second plan changes nothing). The
// example is linked once per file.

function set(
  files: Readonly<Record<string, string>>,
  operation: Omit<SetReportField, "op">,
  linked?: LinkedWorkspace,
) {
  return roundTrip(
    files,
    planned({ op: "setReportField", ...operation }),
    linked === undefined ? {} : { linked },
  );
}

describe("setReportField on the example", () => {
  let linkedExample: LinkedWorkspace;
  beforeAll(async () => {
    linkedExample = await link(example);
  });

  test("lists replace the list, keeping the kept items' spelling; references from the report", async () => {
    const { files, linked } = await set(
      example,
      {
        report: "report:monatsbericht",
        recipients: ["org:vertrieb", "role:geschaeftsfuehrung.gf", "role:einkauf.einkaeufer"],
      },
      linkedExample,
    );
    expect(files[GESCHAEFTSFUEHRUNG]).toContain(
      "    recipients vertrieb, gf, einkauf.einkaeufer\n",
    );
    expect(reportOf(linked, "report:monatsbericht").recipients).toEqual([
      "org:vertrieb",
      "role:geschaeftsfuehrung.gf",
      "role:einkauf.einkaeufer",
    ]);
    const measures = await set(
      example,
      { report: "report:monatsbericht", measures: [] },
      linkedExample,
    );
    expect(measures.files[GESCHAEFTSFUEHRUNG]).not.toContain("measures ");
    expect(reportOf(measures.linked, "report:monatsbericht").measures).toEqual([]);
  });

  test("system: a catalog or the department's local system; null removes it", async () => {
    const local = await set(
      example,
      { report: "report:monatsbericht", system: "element:crm" },
      linkedExample,
    );
    expect(local.files[GESCHAEFTSFUEHRUNG]).toContain("    system crm\n");
    const removed = await set(
      example,
      { report: "report:schichtbericht", system: null },
      linkedExample,
    );
    expect(removed.files[PRODUKTION]).toContain(
      '  report schichtbericht "Schichtbericht" {\n    recipients fertigungsplaner',
    );
    expect(reportOf(removed.linked, "report:schichtbericht").system).toBeUndefined();
    expect(
      planOperation(linkedExample, {
        op: "setReportField",
        report: "report:schichtbericht",
        system: "element:erp.pps",
      }),
    ).toEqual({ reason: "wrong_kind", params: { element: "element:erp.pps" } });
  });

  test("schedule: the trigger's schedule, null removes the trigger", async () => {
    const changed = await set(
      example,
      { report: "report:schichtbericht", schedule: "täglich" },
      linkedExample,
    );
    expect(changed.files[PRODUKTION]).toContain('    trigger schedule "täglich"\n');
    const removed = await set(
      example,
      { report: "report:schichtbericht", schedule: null },
      linkedExample,
    );
    expect(removed.files[PRODUKTION]).not.toContain("trigger");
    expect(reportOf(removed.linked, "report:schichtbericht").trigger).toBeUndefined();
  });

  test("description and aliases go first, in the example's order", async () => {
    const { files } = await set(
      example,
      { report: "report:schichtbericht", aliases: ["Schichtreport"] },
      linkedExample,
    );
    expect(files[PRODUKTION]).toContain(
      '  report schichtbericht "Schichtbericht" {\n    aliases "Schichtreport"\n    system schichtplan\n',
    );
  });

  test("refusals: no or several fields, an undeclared report", () => {
    expect(
      planOperation(linkedExample, {
        op: "setReportField",
        report: "report:monatsbericht",
        schedule: "x",
        description: "y",
      }),
    ).toEqual({
      reason: "wrong_kind",
      params: { element: "report:monatsbericht", fields: ["schedule", "description"] },
    });
    expect(
      planOperation(linkedExample, {
        op: "setReportField",
        report: "report:fehlt",
        schedule: "x",
      }),
    ).toEqual({ reason: "not_found", params: { element: "report:fehlt" } });
  });
});

describe("setReportField on small workspaces", () => {
  test("a schedule replaces trigger ondemand; a brace-less report gets a block", async () => {
    const file = "departments/qs/qs.c4v";
    const files = {
      [file]:
        'department qs "Qualität" {\n  report audit "Auditbericht" {\n    trigger ondemand // bei Bedarf\n  }\n  report kurz "Kurzbericht"\n}\n',
    };
    const schedule = await set(files, { report: "report:audit", schedule: "jährlich" });
    expect(schedule.files[file]).toContain('    trigger schedule "jährlich" // bei Bedarf\n');
    const description = await set(files, { report: "report:kurz", description: "Kurz." });
    expect(description.files[file]).toContain(
      '  report kurz "Kurzbericht" {\n    description "Kurz."\n  }\n',
    );
  });

  test("never the catalog: a report in a department block outside its folder", async () => {
    const linked = await link({
      "catalog/organization.c4v": 'department qs "Qualität" {\n  report audit "Audit"\n}\n',
    });
    expect(
      planOperation(linked, { op: "setReportField", report: "report:audit", schedule: "x" }),
    ).toEqual({ reason: "not_department_owned", params: { element: "report:audit" } });
  });
});
