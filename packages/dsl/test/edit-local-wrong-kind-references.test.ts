// `promoteLocal` and `mapLocal` on a local that a reference of the wrong kind names: a
// reference of another namespace than its position accepts (C4V-REF-002) does not resolve for
// Langium; a planner that kept its text would leave it naming nothing (C4V-REF-001, a new
// error for the "no new errors" gate).

import {
  type Diagnostic,
  diagnosticsDelta,
  type EditFailure,
  type EditOperation,
  introducesErrors,
  merge,
  runRules,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  buildPartialModels,
  isEditFailure,
  type LinkedWorkspace,
  planOperation,
} from "../src/index.js";
import { type RoundTrip, roundTrip } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

const SYSTEMS = "catalog/systems.c4v";
const DATA = "catalog/masterdata.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

/**
 * Plans, applies and checks the operation (round-trip harness: no new SYN/REF finding by the
 * gate's own comparison, text outside the edits unchanged). Not idempotent: the local is gone.
 */
function apply(
  files: Readonly<Record<string, string>>,
  operation: EditOperation,
): Promise<RoundTrip> {
  return roundTrip(
    files,
    (workspace) => {
      const result = planOperation(workspace, operation);
      if (isEditFailure(result)) throw new Error(`${operation.op}: ${JSON.stringify(result)}`);
      return result;
    },
    { idempotent: false },
  );
}

async function refusal(
  files: Readonly<Record<string, string>>,
  operation: EditOperation,
): Promise<EditFailure> {
  const result = planOperation(await link(files), operation);
  if (!isEditFailure(result)) throw new Error("expected a refusal");
  return result;
}

/** Linking findings, the merge's and every model rule's: the compile without BPMN. */
function findings(linked: LinkedWorkspace): Diagnostic[] {
  const { model, diagnostics } = merge(buildPartialModels(linked));
  return [...linked.diagnostics, ...diagnostics, ...runRules(model)];
}

/** The C4V-REF findings as `code file reference → named`, in file and source order. */
function references(linked: LinkedWorkspace): string[] {
  return linked.diagnostics
    .filter(({ code }) => code.startsWith("C4V-REF-"))
    .map(
      ({ code, source, params }) =>
        `${code} ${source?.file} ${String(params.reference)} → ${String(params.named)}`,
    );
}

/** What the gate sees of the change: the errors it counts as new, and the codes it resolves. */
async function gate(
  files: Readonly<Record<string, string>>,
  { edit, linked }: RoundTrip,
): Promise<{ introduced: readonly Diagnostic[]; resolved: string[]; refused: boolean }> {
  const delta = diagnosticsDelta(findings(await link(files)), findings(linked), {
    renamedKeys: edit.renamedKeys,
  });
  return {
    introduced: delta.introduced,
    resolved: delta.resolved.map(({ code, target }) => `${code} ${target}`),
    refused: introducesErrors(delta),
  };
}

// A masterData in `uses`, by its bare id and from another department.
const LISTE = {
  [DATA]: 'masterData kunde "Kunde" {}\n',
  [EINKAUF]: `department einkauf "Einkauf" {
  local masterData liste "Liste" {}

  uses liste
}
`,
  [VERTRIEB]: `department vertrieb "Vertrieb" {
  uses einkauf.liste
}
`,
};

describe("promoteLocal: a wrong-kind reference that names the local", () => {
  test("another department's reference gets the new path and stays C4V-REF-002", async () => {
    expect(references(await link(LISTE))).toEqual([
      `C4V-REF-002 ${EINKAUF} liste → data:einkauf.liste`,
      `C4V-REF-002 ${VERTRIEB} einkauf.liste → data:einkauf.liste`,
    ]);
    const result = await apply(LISTE, { op: "promoteLocal", local: "data:einkauf.liste" });
    expect(result.files[VERTRIEB]).toBe('department vertrieb "Vertrieb" {\n  uses liste\n}\n');
    expect(result.files[EINKAUF]).toBe('department einkauf "Einkauf" {\n  uses liste\n}\n');
    expect(references(result.linked)).toEqual([
      `C4V-REF-002 ${EINKAUF} liste → data:liste`,
      `C4V-REF-002 ${VERTRIEB} liste → data:liste`,
    ]);
    expect(await gate(LISTE, result)).toEqual({
      introduced: [],
      resolved: ["C4V-LOC-001 data:einkauf.liste"],
      refused: false,
    });
  });

  test("a part follows, and another id is written everywhere", async () => {
    const files = {
      [DATA]: LISTE[DATA],
      [EINKAUF]: `department einkauf "Einkauf" {
  local masterData liste "Liste" {
    group kopf "Kopf"
  }

  uses liste.kopf
}
`,
      [VERTRIEB]: `department vertrieb "Vertrieb" {
  uses einkauf.liste.kopf, einkauf.liste
}
`,
    };
    const result = await apply(files, {
      op: "promoteLocal",
      local: "data:einkauf.liste",
      id: "preisliste",
    });
    expect(result.files[EINKAUF]).toContain("  uses preisliste.kopf\n");
    expect(result.files[VERTRIEB]).toContain("  uses preisliste.kopf, preisliste\n");
    expect(references(result.linked)).toEqual([
      `C4V-REF-002 ${EINKAUF} preisliste.kopf → data:preisliste.kopf`,
      `C4V-REF-002 ${VERTRIEB} preisliste.kopf → data:preisliste.kopf`,
      `C4V-REF-002 ${VERTRIEB} preisliste → data:preisliste`,
    ]);
    expect((await gate(files, result)).introduced).toEqual([]);
  });

  test("a wrong-kind reference that resolves (a system in a relationship) stays inherited", async () => {
    const files = {
      [SYSTEMS]: `system erp "ERP" {
  module pps "PPS"
  pps -> einkauf.tabelle
}
`,
      [EINKAUF]: `department einkauf "Einkauf" {
  local system tabelle "Tabelle" {}
}
`,
    };
    const result = await apply(files, { op: "promoteLocal", local: "element:einkauf.tabelle" });
    expect(result.files[SYSTEMS]).toContain("  pps -> tabelle\n");
    expect(references(result.linked)).toEqual([`C4V-REF-002 ${SYSTEMS} tabelle → element:tabelle`]);
    expect(await gate(files, result)).toEqual({
      introduced: [],
      resolved: ["C4V-LOC-001 element:einkauf.tabelle"],
      refused: false,
    });
  });

  test("shadowed_reference: a declaration the position accepts has the new path", async () => {
    // `uses liste` in vertrieb would resolve to vertrieb's own system, no longer a wrong kind.
    const files = {
      ...LISTE,
      [VERTRIEB]: `department vertrieb "Vertrieb" {
  uses einkauf.liste
  local system liste "Vertriebsliste" {}
}
`,
    };
    expect(await refusal(files, { op: "promoteLocal", local: "data:einkauf.liste" })).toEqual({
      reason: "shadowed_reference",
      params: { element: "data:liste" },
    });
  });

  // A declaration of a third namespace with the new path: the C4V-REF-002 lookup takes
  // the first in file and source order, so where the promoted declaration lands decides.
  test("a third namespace's namesake in a later file: the promote holds", async () => {
    const files = { ...LISTE, "catalog/strategie.c4v": 'capability liste "Liste"\n' };
    const result = await apply(files, { op: "promoteLocal", local: "data:einkauf.liste" });
    expect(result.files[VERTRIEB]).toBe('department vertrieb "Vertrieb" {\n  uses liste\n}\n');
    expect(references(result.linked)).toEqual([
      `C4V-REF-002 ${EINKAUF} liste → data:liste`,
      `C4V-REF-002 ${VERTRIEB} liste → data:liste`,
    ]);
    expect((await gate(files, result)).introduced).toEqual([]);
  });

  test("a third namespace's namesake after the insertion in the target file: the promote holds", async () => {
    const files = { ...LISTE, [DATA]: 'masterData kunde "Kunde" {}\n\ncapability liste "Liste"\n' };
    const result = await apply(files, { op: "promoteLocal", local: "data:einkauf.liste" });
    expect(result.files[DATA]).toBe(
      'masterData kunde "Kunde" {}\n\nmasterData liste "Liste" { owner einkauf }\n\ncapability liste "Liste"\n',
    );
    expect(references(result.linked)).toEqual([
      `C4V-REF-002 ${EINKAUF} liste → data:liste`,
      `C4V-REF-002 ${VERTRIEB} liste → data:liste`,
    ]);
    expect((await gate(files, result)).introduced).toEqual([]);
  });

  test("a third namespace's namesake after the insertion before an anchor: the promote holds", async () => {
    // Every masterData sorts after `liste`: the insertion goes before `zeta`, the capability later.
    const files = { ...LISTE, [DATA]: 'masterData zeta "Zeta" {}\n\ncapability liste "Liste"\n' };
    const result = await apply(files, { op: "promoteLocal", local: "data:einkauf.liste" });
    expect(result.files[DATA]).toBe(
      'masterData liste "Liste" { owner einkauf }\n\nmasterData zeta "Zeta" {}\n\ncapability liste "Liste"\n',
    );
    expect(references(result.linked)).toEqual([
      `C4V-REF-002 ${EINKAUF} liste → data:liste`,
      `C4V-REF-002 ${VERTRIEB} liste → data:liste`,
    ]);
    expect((await gate(files, result)).introduced).toEqual([]);
  });

  test("a third namespace's namesake in a later file, the target file new: the promote holds", async () => {
    const { [DATA]: _, ...departments } = LISTE;
    const files = { ...departments, "catalog/strategie.c4v": 'capability liste "Liste"\n' };
    const result = await apply(files, { op: "promoteLocal", local: "data:einkauf.liste" });
    expect(result.files[DATA]).toBe('masterData liste "Liste" { owner einkauf }\n');
    expect(references(result.linked)).toEqual([
      `C4V-REF-002 ${EINKAUF} liste → data:liste`,
      `C4V-REF-002 ${VERTRIEB} liste → data:liste`,
    ]);
    expect((await gate(files, result)).introduced).toEqual([]);
  });

  test.each([
    ["in an earlier file", { "catalog/capabilities.c4v": 'capability liste "Liste"\n' }],
    [
      "before the insertion in the target file",
      { [DATA]: 'capability liste "Liste"\n\nmasterData kunde "Kunde" {}\n' },
    ],
  ])("shadowed_reference: a third namespace's namesake %s", async (_, extra) => {
    // `liste` would name the capability, which comes first.
    expect(
      await refusal({ ...LISTE, ...extra }, { op: "promoteLocal", local: "data:einkauf.liste" }),
    ).toEqual({ reason: "shadowed_reference", params: { element: "data:liste" } });
  });

  test("depends_on_local: a wrong-kind reference inside the local names a department's local", async () => {
    // `carries tabelle` (a system) would name nothing in the catalog.
    const files = {
      [SYSTEMS]: 'system erp "ERP" {}\nsystem dms "DMS" {}\n',
      [EINKAUF]: `department einkauf "Einkauf" {
  local system tabelle "Tabelle" {}
  local interface erp_dms erp -> dms "Export" {
    carries tabelle
  }
}
`,
    };
    expect(
      await refusal(files, { op: "promoteLocal", local: "interface:einkauf.erp_dms" }),
    ).toEqual({
      reason: "depends_on_local",
      params: { element: "interface:einkauf.erp_dms", local: "element:einkauf.tabelle" },
    });
  });
});

describe("mapLocal: a wrong-kind reference that names the local", () => {
  test("the references get the target and stay C4V-REF-002", async () => {
    const result = await apply(LISTE, {
      op: "mapLocal",
      local: "data:einkauf.liste",
      target: "data:kunde",
    });
    expect(result.files[EINKAUF]).toBe('department einkauf "Einkauf" {\n  uses kunde\n}\n');
    expect(result.files[VERTRIEB]).toBe('department vertrieb "Vertrieb" {\n  uses kunde\n}\n');
    expect(references(result.linked)).toEqual([
      `C4V-REF-002 ${EINKAUF} kunde → data:kunde`,
      `C4V-REF-002 ${VERTRIEB} kunde → data:kunde`,
    ]);
    // The local's own findings go with it; the target has its own C4V-MD-001 before and after.
    expect(await gate(LISTE, result)).toEqual({
      introduced: [],
      resolved: ["C4V-LOC-001 data:einkauf.liste", "C4V-MD-001 data:einkauf.liste"],
      refused: false,
    });
  });

  test("a list names the target once", async () => {
    const files = {
      ...LISTE,
      [EINKAUF]: `department einkauf "Einkauf" {
  local masterData liste "Liste" {}

  uses liste, kunde
}
`,
      [VERTRIEB]: `department vertrieb "Vertrieb" {
  uses einkauf.liste, einkauf.liste
}
`,
    };
    const result = await apply(files, {
      op: "mapLocal",
      local: "data:einkauf.liste",
      target: "data:kunde",
    });
    expect(result.files[EINKAUF]).toContain("  uses kunde\n");
    expect(result.files[VERTRIEB]).toContain("  uses kunde\n");
    const { introduced, refused } = await gate(files, result);
    expect(introduced).toEqual([]);
    expect(refused).toBe(false);
  });

  test("part_references: a wrong-kind reference names a part of the local", async () => {
    const files = {
      [DATA]: LISTE[DATA],
      [EINKAUF]: `department einkauf "Einkauf" {
  local masterData liste "Liste" {
    group kopf "Kopf"
  }
}
`,
      [VERTRIEB]: `department vertrieb "Vertrieb" {
  uses einkauf.liste.kopf
}
`,
    };
    expect(
      await refusal(files, { op: "mapLocal", local: "data:einkauf.liste", target: "data:kunde" }),
    ).toEqual({
      reason: "part_references",
      params: { element: "data:einkauf.liste", part: "data:einkauf.liste.kopf", file: VERTRIEB },
    });
  });

  test("shadowed_reference: a declaration the position accepts has the target's path", async () => {
    // `uses kunde` would resolve to the system `kunde`, no longer a wrong kind.
    const files = { ...LISTE, [SYSTEMS]: 'system kunde "Kundenportal" {}\n' };
    expect(
      await refusal(files, { op: "mapLocal", local: "data:einkauf.liste", target: "data:kunde" }),
    ).toEqual({ reason: "shadowed_reference", params: { element: "data:kunde" } });
  });
});

describe("a document that describes the local system (spec 1.6)", () => {
  // In a department `describes` looks up processes only: a system is of the wrong kind there.
  const FILES = {
    [SYSTEMS]: 'system wms "WMS" {}\n',
    [EINKAUF]: `department einkauf "Einkauf" {
  local system liste "Liste" {}
  document d "D" { kind test_case describes liste }
}
`,
    [VERTRIEB]: `department vertrieb "Vertrieb" {
  document d "D" { kind test_case describes einkauf.liste }
}
`,
    "catalog/documents.c4v": 'document d "D" { kind system_guide describes einkauf.liste }\n',
  };

  test.each([
    [{ op: "promoteLocal", local: "element:einkauf.liste" }, "liste"],
    [{ op: "promoteLocal", local: "element:einkauf.liste", id: "neu" }, "neu"],
    [{ op: "mapLocal", local: "element:einkauf.liste", target: "element:wms" }, "wms"],
  ] as const)("%j: every line follows, no new error", async (operation, id) => {
    const result = await apply(FILES, operation as EditOperation);
    for (const file of [EINKAUF, VERTRIEB, "catalog/documents.c4v"]) {
      expect(result.files[file], file).toContain(`describes ${id} }`);
    }
    // In the catalog the element is described now that it is there; in a department never.
    expect(references(result.linked)).toEqual([
      `C4V-REF-002 ${EINKAUF} ${id} → element:${id}`,
      `C4V-REF-002 ${VERTRIEB} ${id} → element:${id}`,
    ]);
    expect(await gate(FILES, result)).toMatchObject({ introduced: [], refused: false });
  });

  test("a line with a step in the catalog is as wrong after the move as before", async () => {
    const files = {
      ...FILES,
      "catalog/documents.c4v":
        'document d "D" { kind system_guide describes einkauf.liste step "x" }\n',
    };
    for (const operation of [
      { op: "promoteLocal", local: "element:einkauf.liste" },
      { op: "mapLocal", local: "element:einkauf.liste", target: "element:wms" },
    ] as const) {
      const result = await apply(files, operation);
      expect(await gate(files, result)).toMatchObject({ introduced: [], refused: false });
    }
  });
});
