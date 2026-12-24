import { readdirSync, readFileSync } from "node:fs";
import type { EditOperation, Process, ProcessKey } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  buildPartialModels,
  isEditFailure,
  type LinkedWorkspace,
  type PlanHints,
  planOperation,
} from "../src/index.js";
import { type RoundTrip, roundTrip, type SyncPlan } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

/** A plan of one operation; throws on a failure. */
function planned(operation: EditOperation, hints?: PlanHints): SyncPlan {
  return (linked) => {
    const result = planOperation(linked, operation, hints);
    if (isEditFailure(result)) {
      throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
    }
    return result;
  };
}

/** The process as the builder reads it. */
function processOf(linked: LinkedWorkspace, key: ProcessKey): Process {
  for (const partial of buildPartialModels(linked)) {
    const element = partial.elements.find((candidate) => candidate.key === key);
    if (element?.kind === "process") return element;
  }
  throw new Error(`no process ${key}`);
}

// ---------------------------------------------------------------------------------------------
// The example workspace: o2c (BPMN, vertrieb) and p2p (no BPMN, einkauf).

const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
const example: Readonly<Record<string, string>> = Object.fromEntries(
  readdirSync(workspace, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => name.endsWith(".c4v"))
    .sort()
    .map((name) => [name, readFileSync(new URL(name, workspace), "utf8")]),
);
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

/** The flow-node ids of order-to-cash.bpmn in step order, plus a new task after Task_Auftrag. */
const O2C_ORDER = [
  "StartEvent_Anfrage",
  "Task_Angebot",
  "Task_Auftrag",
  "Task_Pruefung",
  "Task_Auftragsbestaetigung",
  "Task_Kommissionieren",
  "Task_Versand",
  "Task_Rechnung",
  "EndEvent_Abgeschlossen",
];
const O2C_HINTS: PlanHints = { stepOrder: { "process:o2c": O2C_ORDER } };

// The example is linked once for the file, in `beforeAll`: the cold start is paid there, and the
// round trips on the example plan on that link.
let linkedExample: LinkedWorkspace;
beforeAll(async () => {
  linkedExample = await link(example);
});
/** The round-trip options for a plan on the example: its link. */
const onExample = () => ({ linked: linkedExample });

/** The text of `file` after the round trip, with the lines from `from` to `to` (inclusive). */
function linesOf(text: string, from: string, count: number): string {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.includes(from));
  return lines.slice(start, start + count).join("\n");
}

describe("linkStep on o2c (BPMN)", () => {
  test("creates a missing step at the place the BPMN step order hints", async () => {
    const operation: EditOperation = {
      op: "linkStep",
      process: "process:o2c",
      step: "Task_Pruefung",
      system: "element:erp.vertrieb",
      reads: ["data:kundenauftrag", "data:kunde.kaufmaennisch"],
      performer: "role:vertrieb.innendienst",
    };
    const { files, linked, edit } = await roundTrip(
      example,
      planned(operation, O2C_HINTS),
      onExample(),
    );
    expect(edit.files.map(({ file }) => file)).toEqual([VERTRIEB]);
    expect(linesOf(files[VERTRIEB] ?? "", "writes kundenauftrag", 8)).toBe(
      [
        "      writes kundenauftrag",
        "    }",
        "    step Task_Pruefung {",
        "      system erp.vertrieb",
        "      reads kundenauftrag, kunde.kaufmaennisch",
        "      role innendienst",
        "    }",
        "    step Task_Auftragsbestaetigung {",
      ].join("\n"),
    );
    const step = processOf(linked, "process:o2c").steps.find(({ id }) => id === "Task_Pruefung");
    expect(step).toMatchObject({
      system: "element:erp.vertrieb",
      reads: ["data:kundenauftrag", "data:kunde.kaufmaennisch"],
      writes: [],
      performer: "role:vertrieb.innendienst",
      manual: false,
    });
  });

  test("a new first step goes before the first declared step", async () => {
    const order = ["Task_Neu", ...O2C_ORDER];
    const operation: EditOperation = {
      op: "linkStep",
      process: "process:o2c",
      step: "Task_Neu",
      manual: true,
    };
    const hints = { stepOrder: { "process:o2c": order } };
    const { files } = await roundTrip(example, planned(operation, hints), onExample());
    expect(linesOf(files[VERTRIEB] ?? "", "lane Lane_Versand", 4)).toBe(
      [
        "    lane Lane_Versand { role logistik.versand }",
        "",
        "    step Task_Neu {",
        "      manual",
      ].join("\n"),
    );
  });

  test("without a hint for the id or the process, a new step goes after the last step", async () => {
    for (const hints of [O2C_HINTS, {}]) {
      const operation: EditOperation = { op: "linkStep", process: "process:o2c", step: "Task_X" };
      const { files } = await roundTrip(example, planned(operation, hints), onExample());
      expect(linesOf(files[VERTRIEB] ?? "", "via erp_dms_belege", 4)).toBe(
        ["      via erp_dms_belege", "    }", "    step Task_X", "  }"].join("\n"),
      );
    }
  });

  describe("sets system and role, replaces the lists and toggles manual on a linked step", () => {
    // Round-tripped once for these cases, in `beforeAll`; each case checks one thing.
    let result: RoundTrip;
    beforeAll(async () => {
      const operation: EditOperation = {
        op: "linkStep",
        process: "process:o2c",
        step: "Task_Auftrag",
        system: "element:crm",
        reads: ["data:angebot", "data:kunde", "data:material"],
        writes: [],
        via: ["interface:crm_erp_kunde"],
        performer: "role:vertrieb.aussendienst",
        manual: true,
      };
      result = await roundTrip(example, planned(operation), onExample());
    });

    test("the step's block states every field, in the author's order", () => {
      expect(linesOf(result.files[VERTRIEB] ?? "", "step Task_Auftrag {", 8)).toBe(
        [
          "    step Task_Auftrag {",
          "      system crm",
          "      manual",
          "      reads angebot, kunde, material",
          "      via crm_erp_kunde",
          "      role aussendienst",
          "    }",
          "    step Task_Auftragsbestaetigung {",
        ].join("\n"),
      );
    });

    test("the builder reads the new links", () => {
      const step = processOf(result.linked, "process:o2c").steps.find(
        ({ id }) => id === "Task_Auftrag",
      );
      expect(step).toMatchObject({
        system: "element:crm",
        reads: ["data:angebot", "data:kunde", "data:material"],
        writes: [],
        via: ["interface:crm_erp_kunde"],
        performer: "role:vertrieb.aussendienst",
        manual: true,
      });
    });
  });

  test("removes system, role and manual with null and false", async () => {
    const link1: EditOperation = {
      op: "linkStep",
      process: "process:o2c",
      step: "Task_Versand",
      system: null,
      reads: [],
      via: [],
      performer: null,
      manual: false,
    };
    const { files, linked } = await roundTrip(example, planned(link1), onExample());
    expect(linesOf(files[VERTRIEB] ?? "", "step Task_Versand", 3)).toBe(
      ["    step Task_Versand {", "    }", "    step Task_Rechnung {"].join("\n"),
    );
    const step = processOf(linked, "process:o2c").steps.find(({ id }) => id === "Task_Versand");
    expect(step).toMatchObject({ reads: [], via: [], manual: false });
    expect(step?.system).toBeUndefined();
  });
});

describe("examples/muster-fertigung: every step", () => {
  // On the file's link of the example, read in `beforeAll`: a link at collection time
  // would fail the whole file, outside every test and hook timeout.
  let processes: Process[] = [];
  beforeAll(() => {
    processes = (["process:o2c", "process:p2p", "process:plan_to_produce"] as const).map((key) =>
      processOf(linkedExample, key),
    );
  });

  /** The `linkStep` that states every field of a step as the builder reads it. */
  function linkOf(process: Process, id: string): EditOperation {
    const step = process.steps.find((candidate) => candidate.id === id);
    if (step === undefined) throw new Error(`no step ${id}`);
    return {
      op: "linkStep",
      process: process.key as ProcessKey,
      step: step.id,
      name: step.name ?? null,
      system: step.system ?? null,
      reads: step.reads,
      writes: step.writes,
      via: step.via,
      performer: step.performer ?? null,
      manual: step.manual,
      calls: step.calls ?? null,
    };
  }

  test("linking a step to what it has changes nothing", () => {
    const empty = { files: [], creates: [], deletes: [], renamedKeys: {} };
    for (const process of processes) {
      for (const { id } of process.steps) {
        expect(planOperation(linkedExample, linkOf(process, id)), id).toEqual(empty);
      }
    }
  });

  // One step per case, on the files o2c's references need (a round trip links them three times).
  // The cases are named at collection time, before the link: o2c's steps as the example writes
  // them, checked against the link.
  const o2cFiles = Object.fromEntries(
    Object.entries(example).filter(
      ([file]) => file.startsWith("catalog/") || file === VERTRIEB || file.includes("/logistik/"),
    ),
  );
  // Task_Auftrag has a comment above it, which goes with the step.
  const relinked = [
    "Task_Angebot",
    "Task_Auftragsbestaetigung",
    "Task_Kommissionieren",
    "Task_Versand",
    "Task_Rechnung",
  ];

  test("o2c covers its steps but one", () => {
    const steps = processes[0]?.steps.map(({ id }) => id) ?? [];
    expect(steps.filter((id) => id !== "Task_Auftrag")).toEqual(relinked);
  });

  test.each(relinked)(
    "o2c: removing %s and linking it again by the BPMN order restores the file",
    async (id) => {
      const o2c = processes[0];
      if (o2c === undefined) throw new Error("no o2c");
      const removed = await roundTrip(
        o2cFiles,
        planned({ op: "removeStep", process: "process:o2c", step: id }),
      );
      const linkedAgain = await roundTrip(removed.files, planned(linkOf(o2c, id), O2C_HINTS));
      expect(linkedAgain.files[VERTRIEB]).toBe(example[VERTRIEB]);
    },
  );

  test("p2p: a removed step linked again comes back with every field, at the end", async () => {
    const p2p = processes[1];
    if (p2p === undefined) throw new Error("no p2p");
    const removed = await roundTrip(
      example,
      planned({ op: "removeStep", process: "process:p2p", step: "bestellen" }),
      onExample(),
    );
    const again = await roundTrip(removed.files, planned(linkOf(p2p, "bestellen")));
    const steps = processOf(again.linked, "process:p2p").steps;
    const { provenance: _before, ...expected } = p2p.steps[1] ?? { provenance: undefined };
    expect(steps.at(-1)).toMatchObject(expected);
  });
});

describe("linkStep on p2p (no BPMN)", () => {
  test("a new step needs a name and is appended, whatever the hints say", async () => {
    const operation: EditOperation = {
      op: "linkStep",
      process: "process:p2p",
      step: "zahlung",
      name: "Zahlung freigeben",
      system: "element:erp.fibu",
      reads: ["data:eingangsrechnung"],
      performer: "role:einkauf.einkaeufer",
    };
    const hints = { stepOrder: { "process:p2p": ["zahlung", "bedarf"] } };
    const { files, linked } = await roundTrip(example, planned(operation, hints), onExample());
    expect(linesOf(files[EINKAUF] ?? "", "writes eingangsrechnung", 9)).toBe(
      [
        "      writes eingangsrechnung",
        "      role einkaeufer",
        "    }",
        '    step zahlung "Zahlung freigeben" {',
        "      system erp.fibu",
        "      reads eingangsrechnung",
        "      role einkaeufer",
        "    }",
        "  }",
      ].join("\n"),
    );
    const steps = processOf(linked, "process:p2p").steps;
    expect(steps.map(({ id }) => id).at(-1)).toBe("zahlung");
    expect(steps.at(-1)?.name).toBe("Zahlung freigeben");
  });

  test("refuses a new step without a name (or with a blank one)", () => {
    const linked = linkedExample;
    for (const name of [undefined, null, "  "]) {
      const operation: EditOperation = {
        op: "linkStep",
        process: "process:p2p",
        step: "zahlung",
        system: "element:erp.fibu",
        ...(name === undefined ? {} : { name }),
      };
      expect(planOperation(linked, operation)).toEqual({
        reason: "name_required",
        params: { process: "process:p2p", step: "zahlung" },
      });
    }
  });

  test("renames a step and replaces its lists in place, keeping the author's text", async () => {
    const operation: EditOperation = {
      op: "linkStep",
      process: "process:p2p",
      step: "versenden",
      name: "Bestellung per EDI senden",
      reads: ["data:bestellung", "data:lieferant"],
      via: ["interface:edi_lieferant_bestellung"],
    };
    const { files } = await roundTrip(example, planned(operation), onExample());
    expect(linesOf(files[EINKAUF] ?? "", "step versenden", 5)).toBe(
      [
        '    step versenden "Bestellung per EDI senden" {',
        "      system edi",
        "      reads bestellung, lieferant",
        "      via edi_lieferant_bestellung",
        "    }",
      ].join("\n"),
    );
  });

  test("turns a manual step into a system step", async () => {
    const operation: EditOperation = {
      op: "linkStep",
      process: "process:p2p",
      step: "freigabe",
      manual: false,
      system: "element:erp.einkauf",
    };
    const { files } = await roundTrip(example, planned(operation), onExample());
    expect(linesOf(files[EINKAUF] ?? "", "step freigabe", 4)).toBe(
      [
        '    step freigabe "Bestellung freigeben (Unterschrift)" {',
        "      system erp.einkauf",
        "      role einkaeufer",
        "    }",
      ].join("\n"),
    );
  });

  test("removeStep removes a step with its comment lines", async () => {
    const operation: EditOperation = { op: "removeStep", process: "process:p2p", step: "freigabe" };
    const { files, linked } = await roundTrip(example, planned(operation), onExample());
    expect(files[EINKAUF]).not.toContain("freigabe");
    expect(processOf(linked, "process:p2p").steps.map(({ id }) => id)).toEqual([
      "bedarf",
      "bestellen",
      "versenden",
      "wareneingang",
      "rechnungspruefung",
    ]);
  });
});

describe("references (spec §4, §16)", () => {
  const files = {
    "catalog/systems.c4v": [
      'system erp "ERP" {',
      '  module fibu "FiBu"',
      '  container app "App"',
      "}",
      'system dms "DMS" {}',
      'actor kunde "Kunde"',
      'masterData material "Material" { group dispo "Dispo" }',
      "",
    ].join("\n"),
    "departments/einkauf/einkauf.c4v": [
      'department einkauf "Einkauf" {',
      '  role einkaeufer "Einkäufer"',
      '  local system dms "DMS (lokal)" {}',
      '  process p2p "P2P" {',
      '    step bedarf "Bedarf" { system erp }',
      "  }",
      "}",
      "",
    ].join("\n"),
    "departments/lager/lager.c4v": 'department lager "Lager" {\n  role lagerist "Lagerist"\n}\n',
  };
  const step = (fields: Partial<Record<string, unknown>>): EditOperation =>
    ({ op: "linkStep", process: "process:p2p", step: "bedarf", ...fields }) as EditOperation;

  test("writes the shortest resolving text and accepts the kinds of each position", async () => {
    const operation = step({
      system: "element:erp.fibu",
      reads: ["data:material.dispo"],
      performer: "role:lager.lagerist",
    });
    const { files: after } = await roundTrip(files, planned(operation));
    expect(after["departments/einkauf/einkauf.c4v"]).toContain(
      'step bedarf "Bedarf" { system erp.fibu reads material.dispo role lager.lagerist }',
    );
    for (const performer of ["element:kunde", "org:lager", "role:einkauf.einkaeufer"]) {
      const result = planOperation(await link(files), step({ performer }));
      expect(isEditFailure(result), performer).toBe(false);
    }
  });

  test("keeps a longer path the author wrote: in a changed list, and for the same target", async () => {
    const line = (reads: string) =>
      `    step bedarf "Bedarf" { system erp reads ${reads} role einkauf.einkaeufer }`;
    const written = {
      ...files,
      "departments/einkauf/einkauf.c4v": [
        'department einkauf "Einkauf" {',
        '  role einkaeufer "Einkäufer"',
        '  local masterData zettel "Bestellzettel" {}',
        '  process p2p "P2P" {',
        line("einkauf.zettel, material.dispo"),
        "  }",
        "}",
        "",
      ].join("\n"),
    };
    const reads = ["data:einkauf.zettel", "data:material.dispo"];
    // The same role with a new list item: the list grows, both longer paths stay.
    const { files: after } = await roundTrip(
      written,
      planned(step({ performer: "role:einkauf.einkaeufer", reads: [...reads, "data:material"] })),
    );
    expect((after["departments/einkauf/einkauf.c4v"] ?? "").split("\n")).toContain(
      line("einkauf.zettel, material.dispo, material"),
    );
    // The same role and list alone are nothing to do.
    const same = await roundTrip(
      written,
      planned(step({ performer: "role:einkauf.einkaeufer", reads })),
    );
    expect(same.edit.files).toEqual([]);
    expect(same.files).toEqual(written);
  });

  test("refuses kinds a position does not accept, unknown keys and shadowed ones", async () => {
    const linked = await link(files);
    const cases: [Partial<Record<string, unknown>>, string, string][] = [
      [{ system: "element:erp.app" }, "wrong_kind", "element:erp.app"],
      [{ system: "element:kunde" }, "wrong_kind", "element:kunde"],
      [{ system: "role:einkauf.einkaeufer" }, "wrong_kind", "role:einkauf.einkaeufer"],
      [{ performer: "element:erp" }, "wrong_kind", "element:erp"],
      [{ performer: "org:company" }, "not_found", "org:company"],
      [{ reads: ["data:nope"] }, "not_found", "data:nope"],
      [{ via: ["element:erp"] }, "wrong_kind", "element:erp"],
      [{ calls: "process:nope" }, "not_found", "process:nope"],
      [{ calls: "element:erp" }, "wrong_kind", "element:erp"],
      [{ calls: "org:lager" }, "wrong_kind", "org:lager"],
      [{ system: "element:dms" }, "shadowed_reference", "element:dms"],
    ];
    for (const [fields, reason, element] of cases) {
      expect(planOperation(linked, step(fields)), JSON.stringify(fields)).toEqual({
        reason,
        params: { element },
      });
    }
    expect(planOperation(linked, { op: "linkStep", process: "process:nope", step: "a" })).toEqual({
      reason: "not_found",
      params: { element: "process:nope" },
    });
  });
});

describe("a step's called process (`calls`, spec 1.5, #488)", () => {
  const FILE = "departments/lager/lager.c4v";
  const QM = "departments/qm/qm.c4v";
  const files = {
    "catalog/systems.c4v": [
      'system wms "WMS" {}',
      'system qms "QMS" {}',
      'transactionData befund "Befund"',
      'interface qms_wms qms -> wms "Befunde"',
      "",
    ].join("\n"),
    [FILE]: [
      'department lager "Lager" {',
      '  role lagerist "Lagerist"',
      '  process annahme "Annahme" {',
      '    step pruefen "Prüfen lassen" {',
      "      // Das macht die Qualität.",
      "      system wms",
      "      role lagerist // im Lager",
      '      tags "rampe"',
      "    }",
      '    step einlagern "Einlagern" {',
      "      system wms",
      "      // Siehe eigener Prozess.",
      "      calls lagern // vom Lager",
      "    }",
      '    step buchen "Buchen"',
      '    step melden "Melden" { system wms }',
      '    step doppelt "Doppelt" {',
      "      calls lagern",
      "      system wms",
      "      calls ware_pruefen",
      "    }",
      "  }",
      '  process lagern "Lagern" {',
      '    bpmn "processes/lagern.bpmn"',
      "    step Task_Platz { system wms }",
      "  }",
      '  process alt "Alt" { properties { lifecycle "end_of_life" } }',
      "}",
      "",
    ].join("\n"),
    [QM]: 'department qm "Qualität" {\n  process ware_pruefen "Ware prüfen" {}\n}\n',
  };
  const step = (id: string, fields: Partial<Record<string, unknown>>): EditOperation =>
    ({ op: "linkStep", process: "process:annahme", step: id, ...fields }) as EditOperation;
  const NOTHING = { files: [], creates: [], deletes: [], renamedKeys: {} };
  const callsOf = (linked: LinkedWorkspace, id: string, key: ProcessKey = "process:annahme") =>
    processOf(linked, key).steps.find((candidate) => candidate.id === id)?.calls;

  let linkedFiles: LinkedWorkspace;
  beforeAll(async () => {
    linkedFiles = await link(files);
  });
  const run = (operation: EditOperation) =>
    roundTrip(files, planned(operation), { linked: linkedFiles });

  test("sets another department's process after `role`, before the other statements", async () => {
    const {
      files: after,
      linked,
      edit,
    } = await run(step("pruefen", { calls: "process:ware_pruefen" }));
    expect(edit.files.map(({ file }) => file)).toEqual([FILE]);
    expect(after[FILE]).toBe(
      files[FILE].replace(
        "      role lagerist // im Lager\n",
        "      role lagerist // im Lager\n      calls ware_pruefen\n",
      ),
    );
    expect(callsOf(linked, "pruefen")).toBe("process:ware_pruefen");
  });

  test("goes last beside new statements, and a later new one goes before it", async () => {
    const all = await run(
      step("buchen", {
        calls: "process:lagern",
        performer: "role:lager.lagerist",
        via: ["interface:qms_wms"],
        system: "element:wms",
      }),
    );
    expect(linesOf(all.files[FILE] ?? "", "step buchen", 6)).toBe(
      [
        '    step buchen "Buchen" {',
        "      system wms",
        "      via qms_wms",
        "      role lagerist",
        "      calls lagern",
        "    }",
      ].join("\n"),
    );
    const later = await run(step("einlagern", { performer: "role:lager.lagerist" }));
    expect(linesOf(later.files[FILE] ?? "", "step einlagern", 6)).toBe(
      [
        '    step einlagern "Einlagern" {',
        "      system wms",
        "      role lagerist",
        "      // Siehe eigener Prozess.",
        "      calls lagern // vom Lager",
        "    }",
      ].join("\n"),
    );
  });

  test("a brace-less step, a one-line block and a step of a drawn process", async () => {
    const bare = await run(step("buchen", { calls: "process:lagern" }));
    expect(bare.files[FILE]).toContain('    step buchen "Buchen" {\n      calls lagern\n    }\n');
    const oneLine = await run(step("melden", { calls: "process:lagern" }));
    expect(oneLine.files[FILE]).toContain('    step melden "Melden" { system wms calls lagern }\n');
    const drawn = await run({
      op: "linkStep",
      process: "process:lagern",
      step: "Task_Platz",
      calls: "process:ware_pruefen",
    });
    expect(drawn.files[FILE]).toContain("    step Task_Platz { system wms calls ware_pruefen }\n");
    expect(callsOf(drawn.linked, "Task_Platz", "process:lagern")).toBe("process:ware_pruefen");
  });

  test("creates a missing step with it: with BPMN by its id, else with a name", async () => {
    const drawn = await run({
      op: "linkStep",
      process: "process:lagern",
      step: "Task_Neu",
      calls: "process:ware_pruefen",
    });
    expect(drawn.files[FILE]).toContain("    step Task_Neu {\n      calls ware_pruefen\n    }\n");
    const named = await run(step("neu", { name: "Neu", calls: "process:lagern" }));
    expect(named.files[FILE]).toContain('    step neu "Neu" {\n      calls lagern\n    }\n');
    expect(planOperation(linkedFiles, step("neu", { calls: "process:lagern" }))).toMatchObject({
      reason: "name_required",
    });
  });

  test("replaces only the target; the same target is nothing to do", async () => {
    const { files: after } = await run(step("einlagern", { calls: "process:ware_pruefen" }));
    expect(after[FILE]).toBe(
      files[FILE].replace("calls lagern // vom Lager", "calls ware_pruefen // vom Lager"),
    );
    expect(planOperation(linkedFiles, step("einlagern", { calls: "process:lagern" }))).toEqual(
      NOTHING,
    );
  });

  test("null removes every `calls` and keeps the step; without one it is nothing to do", async () => {
    const one = await run(step("einlagern", { calls: null }));
    expect(linesOf(one.files[FILE] ?? "", "step einlagern", 4)).toBe(
      [
        '    step einlagern "Einlagern" {',
        "      system wms",
        "      // Siehe eigener Prozess.",
        "    }",
      ].join("\n"),
    );
    expect(callsOf(one.linked, "einlagern")).toBeUndefined();
    const both = await run(step("doppelt", { calls: null }));
    expect(both.files[FILE]).toContain('    step doppelt "Doppelt" {\n      system wms\n    }\n');
    expect(planOperation(linkedFiles, step("pruefen", { calls: null }))).toEqual(NOTHING);
    // A set changes the first statement, the one that counts (C4V-SYN-002 names the second).
    const first = await run(step("doppelt", { calls: "process:ware_pruefen" }));
    expect(first.files[FILE]).toContain(
      '    step doppelt "Doppelt" {\n      calls ware_pruefen\n      system wms\n      calls ware_pruefen\n',
    );
  });

  test("an absent field leaves the statement as it is", async () => {
    const { files: after, linked } = await run(step("einlagern", { system: "element:qms" }));
    expect(after[FILE]).toBe(
      files[FILE].replace(
        "      system wms\n      // Siehe eigener",
        "      system qms\n      // Siehe eigener",
      ),
    );
    expect(callsOf(linked, "einlagern")).toBe("process:lagern");
  });

  test("the step's own process, a loop and an archived process are no refusals", async () => {
    for (const calls of ["process:annahme", "process:alt"]) {
      const { linked } = await run(step("melden", { calls }));
      expect(callsOf(linked, "melden")).toBe(calls);
    }
    const loop = await run({
      op: "linkStep",
      process: "process:lagern",
      step: "Task_Platz",
      calls: "process:annahme",
    });
    expect(callsOf(loop.linked, "Task_Platz", "process:lagern")).toBe("process:annahme");
  });
});

describe("a process with sid- ids (BPMN tools that write non-identifier ids)", () => {
  const FILE = "departments/vertrieb/vertrieb.c4v";
  const text = [
    'department vertrieb "Vertrieb" {',
    '  role innendienst "Innendienst"',
    '  process o2c "Order-to-Cash" {',
    '    bpmn "processes/o2c.bpmn"',
    '    lane "sid-L1" { role innendienst }',
    '    step "sid-4F2A-91C3" { system erp }',
    "  }",
    "}",
    "",
  ].join("\n");
  const files = {
    "catalog/systems.c4v": 'system erp "ERP" {}\nactor kunde "Kunde"\n',
    [FILE]: text,
  };
  const hints = { stepOrder: { "process:o2c": ["sid-0001", "sid-4F2A-91C3", "manual"] } };

  test("links new steps and lanes with string ids, also for keywords", async () => {
    const first: EditOperation = {
      op: "linkStep",
      process: "process:o2c",
      step: "sid-0001",
      system: "element:erp",
    };
    const keyword: EditOperation = { op: "linkStep", process: "process:o2c", step: "manual" };
    const lane: EditOperation = {
      op: "setLanePerformer",
      process: "process:o2c",
      lane: "sid-L2",
      performer: "element:kunde",
    };
    const one = await roundTrip(files, planned(first, hints));
    const two = await roundTrip(one.files, planned(keyword, hints));
    const three = await roundTrip(two.files, planned(lane));
    expect(three.files[FILE]).toBe(
      [
        'department vertrieb "Vertrieb" {',
        '  role innendienst "Innendienst"',
        '  process o2c "Order-to-Cash" {',
        '    bpmn "processes/o2c.bpmn"',
        '    lane "sid-L1" { role innendienst }',
        '    lane "sid-L2" { actor kunde }',
        '    step "sid-0001" {',
        "      system erp",
        "    }",
        '    step "sid-4F2A-91C3" { system erp }',
        '    step "manual"',
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    expect(processOf(three.linked, "process:o2c").steps.map(({ id }) => id)).toEqual([
      "sid-0001",
      "sid-4F2A-91C3",
      "manual",
    ]);
  });

  test("sets a lane's performer, swaps its keyword and removes the lane", async () => {
    const set = (performer: string | null): EditOperation =>
      ({
        op: "setLanePerformer",
        process: "process:o2c",
        lane: "sid-L1",
        performer,
      }) as EditOperation;
    const actor = await roundTrip(files, planned(set("element:kunde")));
    expect(actor.files[FILE]).toContain('lane "sid-L1" { actor kunde }');
    const department = await roundTrip(actor.files, planned(set("org:vertrieb")));
    expect(department.files[FILE]).toContain('lane "sid-L1" { department vertrieb }');
    const removed = await roundTrip(department.files, planned(set(null)));
    expect(removed.files[FILE]).not.toContain("lane");
    expect(processOf(department.linked, "process:o2c").lanes).toEqual([
      expect.objectContaining({ id: "sid-L1", performer: "org:vertrieb" }),
    ]);
    const linked = await link(files);
    expect(planOperation(linked, set("element:erp"))).toEqual({
      reason: "wrong_kind",
      params: { element: "element:erp" },
    });
  });

  test("removeStep fixes C4V-PR-002 for a string id; a missing step is nothing to do", async () => {
    const operation: EditOperation = {
      op: "removeStep",
      process: "process:o2c",
      step: "sid-4F2A-91C3",
    };
    const { files: after } = await roundTrip(files, planned(operation));
    expect(after[FILE]).not.toContain("sid-4F2A");
    const linked = await link(after);
    expect(planOperation(linked, operation)).toEqual({
      files: [],
      creates: [],
      deletes: [],
      renamedKeys: {},
    });
  });
});

describe("setProcessBpmn", () => {
  test("replaces, removes and inserts the bpmn statement relative to the .c4v file", async () => {
    const set = (bpmn: string | null): EditOperation =>
      ({ op: "setProcessBpmn", process: "process:o2c", bpmn }) as EditOperation;
    const moved = await roundTrip(
      example,
      planned(set("departments/vertrieb/bpmn/o2c-v2.bpmn")),
      onExample(),
    );
    expect(moved.files[VERTRIEB]).toContain('    bpmn "bpmn/o2c-v2.bpmn"\n');
    expect(processOf(moved.linked, "process:o2c").bpmnFile).toBe(
      "departments/vertrieb/bpmn/o2c-v2.bpmn",
    );
    const removed = await roundTrip(moved.files, planned(set(null)));
    expect(removed.files[VERTRIEB]).not.toContain("bpmn ");
    const back = await roundTrip(
      removed.files,
      planned(set("departments/vertrieb/processes/order-to-cash.bpmn")),
    );
    expect(back.files[VERTRIEB]).toBe(example[VERTRIEB]);
    const other = await roundTrip(
      example,
      planned(set("departments/logistik/processes/versand.bpmn")),
      onExample(),
    );
    expect(other.files[VERTRIEB]).toContain('bpmn "../logistik/processes/versand.bpmn"');
  });

  test("keeps a value that resolves to the path; inserts before lanes and steps", async () => {
    const file = "departments/d/d.c4v";
    const text = 'department d "D" {\n  process p "P" {\n    bpmn "./x/../p.bpmn"\n  }\n}\n';
    const linked = await link({ [file]: text });
    const same: EditOperation = {
      op: "setProcessBpmn",
      process: "process:p",
      bpmn: "departments/d/p.bpmn",
    };
    expect(planOperation(linked, same)).toEqual({
      files: [],
      creates: [],
      deletes: [],
      renamedKeys: {},
    });
    const bare = 'department d "D" {\n  process p "P" {\n    // Schritte\n    step a "A"\n  }\n}\n';
    const { files } = await roundTrip({ [file]: bare }, planned(same));
    expect(files[file]).toBe(
      'department d "D" {\n  process p "P" {\n    bpmn "p.bpmn"\n    // Schritte\n    step a "A"\n  }\n}\n',
    );
  });
});

describe("odd formatting: tabs, CRLF, one-line blocks, brace-less steps, tight lists", () => {
  const FILE = "departments/d/d.c4v";
  const catalog = {
    "catalog/c.c4v": [
      'system erp "ERP" {}',
      'system crm "CRM" {}',
      'transactionData a "A"',
      'transactionData b "B"',
      'transactionData c "C"',
      'interface erp_crm erp -> crm "E nach C"',
      "",
    ].join("\n"),
  };
  const text = [
    'department d "D" {',
    '\trole r "R"',
    '\tprocess p "P" {',
    '\t\tbpmn "p.bpmn" // Diagramm',
    "\t\tstep Task_A // ohne Block",
    "\t\tstep Task_B { system erp reads a,b,c }",
    "\t\tstep Task_C {}",
    "\t\tstep Task_F {",
    "\t\t\tsystem erp reads a",
    "\t\t\twrites b",
    "\t\t}",
    "\t\tstep Task_D { manual }",
    "\t}",
    "}",
    "",
  ].join("\r\n");
  const files = { ...catalog, [FILE]: text };
  const linkOf = (step: string, fields: Partial<Record<string, unknown>>): EditOperation =>
    ({ op: "linkStep", process: "process:p", step, ...fields }) as EditOperation;

  test("expands a brace-less step with the file's tab and CRLF, before its comment", async () => {
    const operation = linkOf("Task_A", {
      name: "Erster",
      system: "element:crm",
      writes: ["data:a"],
    });
    const after = await roundTrip(files, planned(operation));
    expect(after.files[FILE]).toContain(
      '\t\tstep Task_A "Erster" {\r\n\t\t\tsystem crm\r\n\t\t\twrites a\r\n\t\t} // ohne Block\r\n',
    );
  });

  test("edits one-line blocks in place and keeps tight list separators", async () => {
    const reordered = await roundTrip(
      files,
      planned(linkOf("Task_B", { reads: ["data:a", "data:c"], performer: "role:d.r" })),
    );
    expect(reordered.files[FILE]).toContain("\t\tstep Task_B { system erp reads a,c role r }\r\n");
    const appended = await roundTrip(
      files,
      planned(
        linkOf("Task_B", {
          reads: ["data:a", "data:b", "data:c", "data:a"],
          via: ["interface:erp_crm"],
        }),
      ),
    );
    expect(appended.files[FILE]).toContain(
      "\t\tstep Task_B { system erp reads a,b,c via erp_crm }\r\n",
    );
    const replaced = await roundTrip(
      files,
      planned(linkOf("Task_B", { system: "element:crm", reads: ["data:c", "data:b"] })),
    );
    expect(replaced.files[FILE]).toContain("\t\tstep Task_B { system crm reads c,b }\r\n");
  });

  test("fills an empty block and swaps the only statement of a one-line block", async () => {
    const filled = await roundTrip(
      files,
      planned(linkOf("Task_C", { system: "element:erp", reads: ["data:a"] })),
    );
    expect(filled.files[FILE]).toContain(
      "\t\tstep Task_C {\r\n\t\t\tsystem erp\r\n\t\t\treads a\r\n\t\t}\r\n",
    );
    const called = await roundTrip(files, planned(linkOf("Task_A", { calls: "process:p" })));
    expect(called.files[FILE]).toContain(
      "\t\tstep Task_A {\r\n\t\t\tcalls p\r\n\t\t} // ohne Block\r\n",
    );
    const uncalled = await roundTrip(called.files, planned(linkOf("Task_A", { calls: null })));
    expect(uncalled.files[FILE]).toContain("\t\tstep Task_A {\r\n\t\t} // ohne Block\r\n");
    const one = await roundTrip(files, planned(linkOf("Task_C", { manual: true })));
    expect(one.files[FILE]).toContain("\t\tstep Task_C { manual }\r\n");
    const swapped = await roundTrip(
      files,
      planned(linkOf("Task_D", { manual: false, system: "element:erp", reads: ["data:b"] })),
    );
    expect(swapped.files[FILE]).toContain("\t\tstep Task_D { system erp reads b }\r\n");
  });

  test("clears statements that share a line in a multi-line block", async () => {
    const cleared = await roundTrip(files, planned(linkOf("Task_F", { system: null, reads: [] })));
    expect(cleared.files[FILE]).toContain("\t\tstep Task_F {\r\n\t\t\twrites b\r\n\t\t}\r\n");
    const emptied = await roundTrip(
      files,
      planned(linkOf("Task_F", { system: null, reads: [], writes: [], manual: true })),
    );
    expect(emptied.files[FILE]).toContain("\t\tstep Task_F {\r\n\t\t\tmanual\r\n\t\t}\r\n");
  });

  test("a new lane goes before the first step; a new step after the last one", async () => {
    const lane: EditOperation = {
      op: "setLanePerformer",
      process: "process:p",
      lane: "Lane_1",
      performer: "role:d.r",
    };
    const withLane = await roundTrip(files, planned(lane));
    expect(withLane.files[FILE]).toContain(
      '\t\tbpmn "p.bpmn" // Diagramm\r\n\t\tlane Lane_1 { role r }\r\n\t\tstep Task_A // ohne Block\r\n',
    );
    const withStep = await roundTrip(
      withLane.files,
      planned(linkOf("Task_E", { name: "Letzter" })),
    );
    expect(withStep.files[FILE]).toContain(
      '\t\tstep Task_D { manual }\r\n\t\tstep Task_E "Letzter"\r\n\t}\r\n',
    );
    const renamed = await roundTrip(withStep.files, planned(linkOf("Task_E", { name: null })));
    expect(renamed.files[FILE]).toContain("\t\tstep Task_E\r\n");
  });
});

describe("statements that share a line", () => {
  const FILE = "departments/d/d.c4v";
  const files = {
    "catalog/c.c4v": 'system erp "ERP" {}\ntransactionData a "A"\n',
    [FILE]: [
      'department d "D" {',
      '  process p "P" {',
      "    step s {",
      "      system erp",
      "      manual reads a",
      "    }",
      "    step t {",
      "      manual reads a // beides",
      "    }",
      "  }",
      "}",
      "",
    ].join("\n"),
  };

  test("removes both statements of `manual reads a` inside a multi-line step", async () => {
    const operation = (step: string): EditOperation => ({
      op: "linkStep",
      process: "process:p",
      step,
      manual: false,
      reads: [],
    });
    const { files: after, linked } = await roundTrip(files, planned(operation("s")));
    expect(after[FILE]).toContain("    step s {\n      system erp\n    }\n");
    const step = processOf(linked, "process:p").steps.find(({ id }) => id === "s");
    expect(step).toMatchObject({ system: "element:erp", reads: [], manual: false });
    const emptied = await roundTrip(files, planned(operation("t")));
    expect(emptied.files[FILE]).toContain("    step t {\n    }\n");
  });

  test("new statements take the place of the removed ones when the step's } shares their line", async () => {
    const closing = {
      ...files,
      [FILE]: [
        'department d "D" {',
        '  process p "P" {',
        "    step s {",
        "      manual",
        "      reads a }",
        "  }",
        "}",
        "",
      ].join("\n"),
    };
    const swap = (fields: Partial<Record<string, unknown>>): EditOperation =>
      ({ op: "linkStep", process: "process:p", step: "s", ...fields }) as EditOperation;
    const one = await roundTrip(
      closing,
      planned(swap({ manual: false, reads: [], system: "element:erp" })),
    );
    expect(one.files[FILE]).toContain("    step s {\n      system erp }\n");
    const two = await roundTrip(
      closing,
      planned(swap({ manual: false, reads: [], system: "element:erp", writes: ["data:a"] })),
    );
    expect(two.files[FILE]).toContain("    step s {\n      system erp\n      writes a }\n");
    // Removed statements that share the line go as one with the one replaced.
    const shared = {
      ...files,
      [FILE]: closing[FILE].replace("manual\n      reads", "manual reads"),
    };
    const run = await roundTrip(
      shared,
      planned(swap({ manual: false, reads: [], system: "element:erp", writes: ["data:a"] })),
    );
    expect(run.files[FILE]).toContain("    step s {\n      system erp\n      writes a }\n");
  });
});
