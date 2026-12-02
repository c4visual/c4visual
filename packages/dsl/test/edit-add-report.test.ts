import type { AddReport } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { type LinkedWorkspace, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { EINKAUF, example, GESCHAEFTSFUEHRUNG, planned, reportOf } from "./kpi-edit-helpers.js";
import { link } from "./link-helpers.js";

// `addReport` (ADR-0022 update 2026-11-28, spec §12): a department's report in its own
// folder, through the round-trip harness (idempotent: a second plan changes nothing). The
// example is linked once per file.

function add(
  files: Readonly<Record<string, string>>,
  operation: Omit<AddReport, "op">,
  linked?: LinkedWorkspace,
) {
  return roundTrip(
    files,
    planned({ op: "addReport", ...operation }),
    linked === undefined ? {} : { linked },
  );
}

describe("addReport on the example", () => {
  let linkedExample: LinkedWorkspace;
  beforeAll(async () => {
    linkedExample = await link(example);
  });

  test("every field, references written from the department, after its id neighbour", async () => {
    const { files, linked } = await add(
      example,
      {
        department: "org:geschaeftsfuehrung",
        name: "Quartalsbericht",
        description: "Kennzahlen des Quartals.",
        aliases: ["Quartalsreport"],
        system: "element:erp",
        measures: ["measure:nettoumsatz", "measure:umsatz"],
        recipients: ["role:geschaeftsfuehrung.gf", "role:vertrieb.innendienst", "org:vertrieb"],
        schedule: "quartalsweise",
      },
      linkedExample,
    );
    expect(files[GESCHAEFTSFUEHRUNG]).toContain(
      [
        '    trigger schedule "monatlich, 3. Werktag"',
        "  }",
        "",
        '  report quartalsbericht "Quartalsbericht" {',
        '    description "Kennzahlen des Quartals."',
        '    aliases "Quartalsreport"',
        "    system erp",
        "    measures nettoumsatz, umsatz",
        "    recipients gf, vertrieb.innendienst, vertrieb",
        '    trigger schedule "quartalsweise"',
        "  }",
        "}",
      ].join("\n"),
    );
    expect(reportOf(linked, "report:quartalsbericht")).toMatchObject({
      department: "org:geschaeftsfuehrung",
      system: "element:erp",
      measures: ["measure:nettoumsatz", "measure:umsatz"],
      recipients: ["role:geschaeftsfuehrung.gf", "role:vertrieb.innendienst", "org:vertrieb"],
      trigger: { kind: "schedule", schedule: "quartalsweise" },
      aliases: ["Quartalsreport"],
    });
  });

  test("the department's local system by its bare id (C4V-KPI-010), after its processes", async () => {
    const { files, linked } = await add(
      example,
      {
        department: "org:einkauf",
        name: "Einkaufsbericht",
        system: "element:einkauf.lieferantenbewertung",
      },
      linkedExample,
    );
    expect(files[EINKAUF]).toMatch(
      / {2}}\n\n {2}report einkaufsbericht "Einkaufsbericht" \{\n {4}system lieferantenbewertung\n {2}}\n}\n$/,
    );
    expect(reportOf(linked, "report:einkaufsbericht").system).toBe(
      "element:einkauf.lieferantenbewertung",
    );
  });

  test("an applied operation is no edit", () => {
    expect(
      planOperation(linkedExample, {
        op: "addReport",
        department: "org:produktion",
        name: "Schichtbericht",
        system: "element:produktion.schichtplan",
        recipients: ["role:produktion.fertigungsplaner", "org:geschaeftsfuehrung"],
        schedule: "wöchentlich",
      }),
    ).toMatchObject({ files: [], creates: [], deletes: [] });
  });

  test("references of another kind or none refuse the whole plan", () => {
    const base = { op: "addReport", department: "org:einkauf", name: "Bericht" } as const;
    expect(planOperation(linkedExample, { ...base, system: "element:erp.pps" })).toEqual({
      reason: "wrong_kind",
      params: { element: "element:erp.pps" },
    });
    expect(planOperation(linkedExample, { ...base, measures: ["measure:fehlt"] })).toEqual({
      reason: "not_found",
      params: { element: "measure:fehlt" },
    });
    expect(planOperation(linkedExample, { ...base, recipients: ["element:erp"] })).toEqual({
      reason: "wrong_kind",
      params: { element: "element:erp" },
    });
    expect(
      planOperation(linkedExample, { ...base, name: "Monatsbericht", id: "monatsbericht" }),
    ).toEqual({
      reason: "id_taken",
      params: { id: "monatsbericht", suggestion: "monatsbericht_2" },
    });
  });
});

describe("addReport on small workspaces", () => {
  test("never the catalog: a department block outside its folder is not_department_owned", async () => {
    const linked = await link({
      "catalog/organization.c4v": 'department controlling "Controlling" {}\n',
    });
    expect(
      planOperation(linked, { op: "addReport", department: "org:controlling", name: "Bericht" }),
    ).toEqual({ reason: "not_department_owned", params: { element: "org:controlling" } });
  });

  test("brace-less, after the department's measures, keeping comments", async () => {
    const file = "departments/controlling/controlling.c4v";
    const { files } = await add(
      {
        [file]:
          'department controlling "Controlling" {\n  measure dso "DSO" // Tage\n\n  // Berichte folgen\n}\n',
      },
      { department: "org:controlling", name: "Monatsbericht" },
    );
    expect(files[file]).toBe(
      'department controlling "Controlling" {\n  measure dso "DSO" // Tage\n\n  report monatsbericht "Monatsbericht"\n\n  // Berichte folgen\n}\n',
    );
  });
});
