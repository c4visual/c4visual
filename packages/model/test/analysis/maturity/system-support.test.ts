import { describe, expect, test } from "vitest";
import type { StepSequence } from "../../../src/analysis/journey";
import { iface, process, system } from "../../builders";
import { counts, dimensionOf, withStream } from "./fixture";

// System support (#396): steps linked to a system (manual steps not counted), handovers without a
// Medienbruch (C4V-PR-003), local systems and interfaces (shadow IT) the steps use.

const SYSTEMS = [
  system("crm"),
  system("erp"),
  system("vertrieb.liste", { local: true }),
  iface("crm_erp", "crm", "erp", { carries: ["kundenauftrag"] }),
  iface("vertrieb.export", "erp", "vertrieb.liste", { local: true, carries: ["angebot"] }),
];

describe("maturity: system support", () => {
  test("counts linked steps, Medienbrüche and shadow IT", () => {
    const support = dimensionOf(
      withStream(
        ...SYSTEMS,
        process("erfassen", {
          department: "vertrieb",
          stages: ["o2c.auftrag"],
          steps: [
            { id: "anlegen", system: "crm", writes: ["kundenauftrag"] },
            // Read on another system: carried by crm_erp, no Medienbruch.
            { id: "pruefen", system: "erp", reads: ["kundenauftrag"], via: ["vertrieb.export"] },
            // Read on the local list: nothing carries it from crm, a Medienbruch.
            { id: "planen", system: "vertrieb.liste", reads: ["kundenauftrag"] },
            { id: "telefonieren", manual: true },
            { id: "notieren" },
          ],
        }),
      ),
      "systemSupport",
    );
    expect(counts(support)).toEqual([
      ["stepsWithSystem", 3, 4],
      ["handoversWithoutMedienbruch", 1, 2],
      // crm, erp, vertrieb.liste, vertrieb.export
      ["systemsNotLocal", 2, 4],
    ]);
    expect(support.losses).toEqual([
      { reason: "stepWithoutSystem", key: "process:erfassen", step: "notieren" },
      {
        reason: "medienbruch",
        key: "process:erfassen",
        step: "planen",
        related: ["data:kundenauftrag", "element:crm", "element:vertrieb.liste"],
      },
      { reason: "localSystem", key: "element:vertrieb.liste" },
      { reason: "localInterface", key: "interface:vertrieb.export" },
    ]);
  });

  test("Medienbrüche follow the BPMN step order of the context", () => {
    const model = withStream(
      system("crm"),
      system("erp"),
      process("erfassen", {
        department: "vertrieb",
        stages: ["o2c.auftrag"],
        steps: [
          { id: "lesen", system: "erp", reads: ["kundenauftrag"] },
          { id: "schreiben", system: "crm", writes: ["kundenauftrag"] },
        ],
      }),
    );
    // Written order: the read comes first, nothing hands over.
    expect(counts(dimensionOf(model, "systemSupport"))[1]).toEqual([
      "handoversWithoutMedienbruch",
      0,
      0,
    ]);
    const sequence: StepSequence = { order: ["schreiben", "lesen"] };
    const ordered = dimensionOf(model, "systemSupport", {
      stepSequences: { "process:erfassen": sequence },
    });
    expect(counts(ordered)[1]).toEqual(["handoversWithoutMedienbruch", 0, 1]);
  });

  test("a stream whose processes have no steps has nothing to count and scores 0", () => {
    const support = dimensionOf(
      withStream(process("erfassen", { department: "vertrieb", stages: ["o2c.auftrag"] })),
      "systemSupport",
    );
    expect(support.empty).toBe(true);
    expect(support.score).toBe(0);
  });
});
