import { describe, expect, test } from "vitest";
import { processCallers } from "../../src/analysis/process-calls";
import type { ProcessKey } from "../../src/keys";
import { department, model, process, system } from "../builders";

// "Used by" (spec 1.5, ADR-0048 §1): the steps of other, active processes that call a process.

const ARCHIVED = { properties: { lifecycle: "end_of_life" } } as const;

describe("processCallers", () => {
  test("the calling steps with process, department and name, by process key, then step id", () => {
    const elements = [
      department("logistik"),
      department("qualitaet"),
      process("ware_pruefen", {
        department: "qualitaet",
        steps: [{ id: "befund", name: "Befund" }],
      }),
      process("wareneingang", {
        department: "logistik",
        steps: [
          { id: "z_pruefen", name: "Nachprüfen lassen", calls: "ware_pruefen" },
          { id: "annehmen", name: "Annehmen" },
          { id: "Task_1", calls: "ware_pruefen" },
        ],
      }),
      process("lohnarbeit", {
        department: "einkauf",
        steps: [{ id: "ruecklieferung", name: "Rücklieferung prüfen", calls: "ware_pruefen" }],
      }),
    ];
    const callers = processCallers(model(...elements));
    expect(callers).toStrictEqual({
      "process:lohnarbeit": [],
      "process:ware_pruefen": [
        {
          process: "process:lohnarbeit",
          department: "org:einkauf",
          step: "ruecklieferung",
          name: "Rücklieferung prüfen",
        },
        { process: "process:wareneingang", department: "org:logistik", step: "Task_1" },
        {
          process: "process:wareneingang",
          department: "org:logistik",
          step: "z_pruefen",
          name: "Nachprüfen lassen",
        },
      ],
      "process:wareneingang": [],
    });
    expect(Object.keys(callers)).toEqual([
      "process:lohnarbeit",
      "process:ware_pruefen",
      "process:wareneingang",
    ]);
    expect(JSON.stringify(processCallers(model(...[...elements].reverse())))).toBe(
      JSON.stringify(callers),
    );
  });

  test("a dangling target, another kind of element and a self call relate nothing", () => {
    const callers = processCallers(
      model(
        system("erp"),
        process("p", {
          department: "logistik",
          steps: [
            { id: "a", calls: "fehlt" },
            { id: "b", calls: "p" },
          ],
        }),
      ),
    );
    expect(callers).toStrictEqual({ "process:p": [] });
    // C4V-REF-002: the key names an element that is no process.
    const q = process("q", { department: "logistik", steps: [{ id: "a", calls: "p" }] });
    const wrong = q.steps.map((step) => ({ ...step, calls: "element:erp" as ProcessKey }));
    expect(processCallers(model(system("erp"), { ...q, steps: wrong }))).toStrictEqual({
      "process:q": [],
    });
  });

  test("an archived process's own calls count for nothing; an archived target keeps its callers", () => {
    const callers = processCallers(
      model(
        process("alt", {
          department: "logistik",
          ...ARCHIVED,
          steps: [
            { id: "s", calls: "aktiv" },
            { id: "t", calls: "alt_2" },
          ],
        }),
        process("alt_2", { department: "logistik", ...ARCHIVED }),
        process("aktiv", { department: "einkauf", steps: [{ id: "s", calls: "alt" }] }),
      ),
    );
    expect(callers).toStrictEqual({
      "process:aktiv": [],
      "process:alt": [{ process: "process:aktiv", department: "org:einkauf", step: "s" }],
      "process:alt_2": [],
    });
  });
});
