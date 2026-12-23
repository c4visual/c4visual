import { readdirSync, readFileSync } from "node:fs";
import {
  type AddProcess,
  type Diagnostic,
  type EditOperation,
  merge,
  type Process,
  type ProcessKey,
  runRules,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  buildPartialModels,
  isEditFailure,
  type LinkedWorkspace,
  planOperation,
} from "../src/index.js";
import { type RoundTrip, roundTrip, type SyncPlan } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

// `addProcess` (ADR-0022, spec §13) through the round-trip harness: on the example workspace and
// on small fixtures. A second run adds a second process, so no round trip is idempotent. The
// example is linked once per file: its tests plan on that link.

/** A plan of one operation; throws on a failure. */
function planned(operation: EditOperation): SyncPlan {
  return (linked) => {
    const result = planOperation(linked, operation);
    if (isEditFailure(result)) {
      throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
    }
    return result;
  };
}

/**
 * Runs the operation through `roundTrip` and returns the files and the linked result; `linked` is
 * the link of `files` when the test has it.
 */
function add(
  files: Readonly<Record<string, string>>,
  operation: Omit<AddProcess, "op">,
  linked?: LinkedWorkspace,
) {
  return roundTrip(files, planned({ op: "addProcess", ...operation }), {
    idempotent: false,
    ...(linked === undefined ? {} : { linked }),
  });
}

/** The process as the builder reads it. */
function processOf(linked: LinkedWorkspace, key: ProcessKey): Process {
  for (const partial of buildPartialModels(linked)) {
    const element = partial.elements.find((candidate) => candidate.key === key);
    if (element?.kind === "process") return element;
  }
  throw new Error(`no process ${key}`);
}

/** Linking findings, the merge's and every model rule's: the compile without BPMN. */
function findings(linked: LinkedWorkspace): Diagnostic[] {
  const { model, diagnostics } = merge(buildPartialModels(linked));
  return [...linked.diagnostics, ...diagnostics, ...runRules(model)];
}

const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
const example: Readonly<Record<string, string>> = Object.fromEntries(
  readdirSync(workspace, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => name.endsWith(".c4v"))
    .sort()
    .map((name) => [name, readFileSync(new URL(name, workspace), "utf8")]),
);
const EINKAUF = "departments/einkauf/einkauf.c4v";
const LEITUNG = "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

describe("addProcess on the example", () => {
  /** The example, linked once for every test of this block. */
  let linkedExample: LinkedWorkspace;
  beforeAll(async () => {
    linkedExample = await link(example);
  });

  describe("writes the steps in order after the department's last process; compiles without PR-006", () => {
    // Round-tripped once for these cases, in `beforeAll`, on the example's link; each case checks
    // one thing.
    let added: RoundTrip;
    beforeAll(async () => {
      added = await add(
        example,
        {
          department: "org:einkauf",
          name: "Reklamation an Lieferanten",
          steps: [
            {
              name: "Mangel erfassen",
              system: "element:erp.einkauf",
              reads: ["data:bestellung", "data:lieferant", "data:bestellung"],
            },
            { name: "Bewertung anpassen", system: "element:einkauf.lieferantenbewertung" },
            {
              name: "Gutschrift buchen",
              system: "element:erp.fibu",
              writes: ["data:eingangsrechnung"],
            },
            { name: "Lieferant anrufen" },
          ],
        },
        linkedExample,
      );
    });

    test("only the department's file changes", () => {
      expect(added.edit.files.map(({ file }) => file)).toEqual([EINKAUF]);
    });

    test("the process goes after the department's last process, its steps in order", () => {
      expect(added.files[EINKAUF]).toBe(
        (example[EINKAUF] ?? "").replace(
          /( {6}writes eingangsrechnung\n {6}role einkaeufer\n {4}\}\n {2}\}\n)\}\n$/,
          [
            "$1",
            '  process reklamation_an_lieferanten "Reklamation an Lieferanten" {',
            '    step mangel_erfassen "Mangel erfassen" {',
            "      system erp.einkauf",
            "      reads bestellung, lieferant",
            "    }",
            '    step bewertung_anpassen "Bewertung anpassen" {',
            "      system lieferantenbewertung",
            "    }",
            '    step gutschrift_buchen "Gutschrift buchen" {',
            "      system erp.fibu",
            "      writes eingangsrechnung",
            "    }",
            '    step lieferant_anrufen "Lieferant anrufen"',
            "  }",
            "}",
            "",
          ].join("\n"),
        ),
      );
    });

    test("a blank line separates it from the process before", () => {
      expect(added.files[EINKAUF]).toContain("  }\n\n  process reklamation_an_lieferanten");
    });

    test("the builder reads the process of the department, without a BPMN file", () => {
      const process = processOf(added.linked, "process:reklamation_an_lieferanten");
      expect(process).toMatchObject({
        name: "Reklamation an Lieferanten",
        department: "org:einkauf",
      });
      expect(process.bpmnFile).toBeUndefined();
    });

    test("the builder reads the steps with their links, duplicate reads once", () => {
      const process = processOf(added.linked, "process:reklamation_an_lieferanten");
      expect(
        process.steps.map(({ id, name, system, reads, writes }) => ({
          id,
          name,
          system,
          reads,
          writes,
        })),
      ).toEqual([
        {
          id: "mangel_erfassen",
          name: "Mangel erfassen",
          system: "element:erp.einkauf",
          reads: ["data:bestellung", "data:lieferant"],
          writes: [],
        },
        {
          id: "bewertung_anpassen",
          name: "Bewertung anpassen",
          system: "element:einkauf.lieferantenbewertung",
          reads: [],
          writes: [],
        },
        {
          id: "gutschrift_buchen",
          name: "Gutschrift buchen",
          system: "element:erp.fibu",
          reads: [],
          writes: ["data:eingangsrechnung"],
        },
        {
          id: "lieferant_anrufen",
          name: "Lieferant anrufen",
          system: undefined,
          reads: [],
          writes: [],
        },
      ]);
    });

    test("compiles without C4V-PR-006 and without new errors", () => {
      const after = findings(added.linked);
      expect(after.map(({ code }) => code)).not.toContain("C4V-PR-006");
      const errors = (list: readonly Diagnostic[]) =>
        list.filter(({ severity }) => severity === "error").map(({ code }) => code);
      expect(errors(after)).toEqual(errors(findings(linkedExample)));
    });
  });

  test("a department without processes gets it after its roles, before its measures", async () => {
    const { files } = await add(
      example,
      { department: "org:geschaeftsfuehrung", name: "Jahresplanung" },
      linkedExample,
    );
    expect(files[LEITUNG]).toBe(
      (example[LEITUNG] ?? "").replace(
        "    count 2\n  }\n\n  // A company KPI",
        '    count 2\n  }\n\n  process jahresplanung "Jahresplanung" {}\n\n  // A company KPI',
      ),
    );
  });

  test("writes bpmn relative to the .c4v file, a blank line before the steps", async () => {
    const { files, linked } = await add(
      example,
      {
        department: "org:vertrieb",
        name: "Retoure",
        bpmn: "departments/vertrieb/processes/retoure.bpmn",
        steps: [{ name: "Retoure prüfen", system: "element:erp.vertrieb" }],
      },
      linkedExample,
    );
    expect(files[VERTRIEB]).toContain(
      [
        "  }",
        "",
        '  process retoure "Retoure" {',
        '    bpmn "processes/retoure.bpmn"',
        "",
        '    step retoure_pruefen "Retoure prüfen" {',
        "      system erp.vertrieb",
        "    }",
        "  }",
        "",
        // After the last process, before the department's measure.
        "  // A KPI before its definition",
      ].join("\n"),
    );
    expect(processOf(linked, "process:retoure").bpmnFile).toBe(
      "departments/vertrieb/processes/retoure.bpmn",
    );
    const bare = await add(
      example,
      {
        department: "org:einkauf",
        name: "Rahmenvertrag",
        bpmn: "departments/shared/rahmenvertrag.bpmn",
      },
      linkedExample,
    );
    expect(bare.files[EINKAUF]).toContain(
      '  process rahmenvertrag "Rahmenvertrag" {\n    bpmn "../shared/rahmenvertrag.bpmn"\n  }\n}\n',
    );
  });

  test("the id comes from suggestId; process ids are global", () => {
    const linked = linkedExample;
    const idOf = (name: string, department = "org:einkauf" as const) => {
      const result = planOperation(linked, { op: "addProcess", department, name });
      if (isEditFailure(result)) throw new Error(result.reason);
      return /process (\w+)/.exec(result.files[0]?.edits[0]?.newText ?? "")?.[1];
    };
    expect(idOf("Prüfung & Freigabe")).toBe("pruefung_freigabe");
    // `o2c` is declared in vertrieb: still taken for einkauf.
    expect(idOf("O2C")).toBe("o2c_2");
    expect(idOf("P2P")).toBe("p2p_2");
    expect(idOf("Process")).toBe("process_2");
    expect(idOf("8D-Report")).toBe("process_8d_report");
  });

  test("an explicit id is written as given; a taken or reserved one is id_taken", async () => {
    const { files } = await add(
      example,
      {
        department: "org:einkauf",
        name: "Inventur",
        id: "inv",
      },
      linkedExample,
    );
    expect(files[EINKAUF]).toContain('  process inv "Inventur" {}\n\n  // A process without BPMN');
    const linked = linkedExample;
    const plan = (id: string) =>
      planOperation(linked, { op: "addProcess", department: "org:einkauf", name: "X", id });
    expect(plan("o2c")).toEqual({ reason: "id_taken", params: { id: "o2c", suggestion: "o2c_2" } });
    expect(plan("p2p")).toEqual({ reason: "id_taken", params: { id: "p2p", suggestion: "p2p_2" } });
    expect(plan("step")).toEqual({
      reason: "invalid_id",
      params: { id: "step", suggestion: "step_2" },
    });
    expect(plan("Neu-1")).toMatchObject({ reason: "invalid_id", params: { id: "Neu-1" } });
  });
});

describe("addProcess on fixtures", () => {
  const CATALOG = "catalog/systems.c4v";
  const DEPT = "departments/einkauf/einkauf.c4v";
  const MORE = "departments/einkauf/prozesse.c4v";
  const catalog = {
    [CATALOG]: [
      'system erp "ERP" {',
      '  module mm "MM"',
      '  container app "App"',
      "}",
      'actor lieferant "Lieferant"',
      'masterData material "Material" {',
      '  group basis "Basis" { leading erp }',
      "}",
      "",
    ].join("\n"),
  };

  test("step ids: duplicates, digits and keywords get a suffix or a prefix", async () => {
    const files = { ...catalog, [DEPT]: 'department einkauf "Einkauf" {\n}\n' };
    const { files: after, linked } = await add(files, {
      department: "org:einkauf",
      name: "Bestellung",
      steps: [
        { name: "Prüfen" },
        { name: "Prüfen" },
        { name: "3-Wege-Abgleich" },
        { name: "System" },
      ],
    });
    expect(after[DEPT]).toBe(
      [
        'department einkauf "Einkauf" {',
        '  process bestellung "Bestellung" {',
        '    step pruefen "Prüfen"',
        '    step pruefen_2 "Prüfen"',
        '    step step_3_wege_abgleich "3-Wege-Abgleich"',
        '    step system_2 "System"',
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    expect(processOf(linked, "process:bestellung").steps.map(({ id }) => id)).toEqual([
      "pruefen",
      "pruefen_2",
      "step_3_wege_abgleich",
      "system_2",
    ]);
  });

  test("preserves explicit ids and reserves them before suggesting omitted ids", async () => {
    const { linked } = await add(
      { ...catalog, [DEPT]: 'department einkauf "Einkauf" {\n}\n' },
      {
        department: "org:einkauf",
        name: "Bestellung",
        steps: [
          { name: "Prüfen" },
          { name: "Freigeben", id: "pruefen", system: "element:erp.mm" },
          { name: "Prüfen" },
          { name: "Abschließen", id: "Task_Done", writes: ["data:material.basis"] },
        ],
      },
    );
    expect(processOf(linked, "process:bestellung").steps).toMatchObject([
      { id: "pruefen_2", name: "Prüfen" },
      { id: "pruefen", name: "Freigeben", system: "element:erp.mm" },
      { id: "pruefen_3", name: "Prüfen" },
      { id: "Task_Done", name: "Abschließen", writes: ["data:material.basis"] },
    ]);
  });

  test("explicit step ids are scoped to their process; duplicate supplied ids are refused", async () => {
    const files = {
      ...catalog,
      [DEPT]:
        'department einkauf "Einkauf" {\n  process old "Old" { step Task_Check "Old check" }\n}\n',
    };
    const linked = await link(files);
    const operation: AddProcess = {
      op: "addProcess",
      department: "org:einkauf",
      name: "Bestellung",
      steps: [{ name: "Prüfen", id: "Task_Check" }],
    };
    const result = await add(files, operation, linked);
    expect(processOf(result.linked, "process:bestellung").steps[0]?.id).toBe("Task_Check");
    expect(
      planOperation(linked, {
        ...operation,
        steps: [...(operation.steps ?? []), { name: "Again", id: "Task_Check" }],
      }),
    ).toEqual({
      reason: "id_taken",
      params: {
        process: "process:bestellung",
        step: 1,
        id: "Task_Check",
        suggestion: "task_check",
      },
    });
  });

  test("refusal suggestions avoid every supplied id and earlier generated ids", async () => {
    const linked = await link({ ...catalog, [DEPT]: 'department einkauf "Einkauf" {}\n' });
    const steps = [
      { name: "Prüfen" },
      { name: "Explicit", id: "pruefen" },
      { name: "Duplicate", id: "pruefen" },
      { name: "Reserved later", id: "pruefen_3" },
    ];
    expect(
      planOperation(linked, {
        op: "addProcess",
        department: "org:einkauf",
        name: "Bestellung",
        steps,
      }),
    ).toEqual({
      reason: "id_taken",
      params: { process: "process:bestellung", step: 2, id: "pruefen", suggestion: "pruefen_4" },
    });
  });

  test("refuses malformed and reserved explicit step ids with their index and a usable suggestion", async () => {
    const linked = await link({ ...catalog, [DEPT]: 'department einkauf "Einkauf" {}\n' });
    for (const id of ["", "bad-id", "1bad", "prüfen", "system", "manual", "step", "count"]) {
      const result = planOperation(linked, {
        op: "addProcess",
        department: "org:einkauf",
        name: "Bestellung",
        steps: [{ name: "First" }, { name: "Prüfen", id }],
      });
      expect(result).toMatchObject({
        reason: "invalid_id",
        params: { process: "process:bestellung", step: 1, id, suggestion: expect.any(String) },
      });
      if (!isEditFailure(result)) throw new Error("expected refusal");
      const suggestion = result.params.suggestion;
      expect(typeof suggestion).toBe("string");
      expect(
        isEditFailure(
          planOperation(linked, {
            op: "addProcess",
            department: "org:einkauf",
            name: "Bestellung",
            steps: [{ name: "Prüfen", id: String(suggestion) }],
          }),
        ),
      ).toBe(false);
    }
  });

  test("goes after the last process in whichever of the department's files", async () => {
    const files = {
      ...catalog,
      [DEPT]: 'department einkauf "Einkauf" {\n  process a "A" {}\n}\n',
      [MORE]: 'department einkauf {\n  process b "B" {} // zuletzt\n}\n',
    };
    const { files: after } = await add(files, { department: "org:einkauf", name: "C" });
    expect(after[MORE]).toBe(
      'department einkauf {\n  process b "B" {} // zuletzt\n\n  process c "C" {}\n}\n',
    );
    expect(after[DEPT]).toBe(files[DEPT]);
  });

  test("keeps the file's layout: tabs, CRLF, one-line blocks", async () => {
    const tabs = {
      ...catalog,
      [DEPT]: 'department einkauf "Einkauf" {\r\n\trole e "E"\r\n}\r\n',
    };
    const { files: tabbed } = await add(tabs, {
      department: "org:einkauf",
      name: "P",
      steps: [{ name: "S", system: "element:erp.mm", reads: ["data:material.basis"] }],
    });
    expect(tabbed[DEPT]).toBe(
      [
        'department einkauf "Einkauf" {',
        '\trole e "E"',
        "",
        '\tprocess p "P" {',
        '\t\tstep s "S" {',
        "\t\t\tsystem erp.mm",
        "\t\t\treads material.basis",
        "\t\t}",
        "\t}",
        "}",
        "",
      ].join("\r\n"),
    );
    const oneLine = { ...catalog, [DEPT]: 'department einkauf "Einkauf" {}\n' };
    const { files: empty } = await add(oneLine, { department: "org:einkauf", name: "P" });
    expect(empty[DEPT]).toBe('department einkauf "Einkauf" { process p "P" {} }\n');
    const { files: broken } = await add(oneLine, {
      department: "org:einkauf",
      name: "P",
      steps: [{ name: "S" }],
    });
    expect(broken[DEPT]).toBe(
      'department einkauf "Einkauf" {\n  process p "P" {\n    step s "S"\n  }\n}\n',
    );
  });

  test("refuses unknown departments, catalog-only ones, bad paths, blank steps and wrong references", async () => {
    const files = {
      ...catalog,
      [DEPT]: 'department einkauf "Einkauf" {}\n',
      "catalog/org.c4v": 'company mm "MM" {\n  site werk_a "Werk A"\n}\ndepartment it "IT" {}\n',
      "departments/vertrieb/vertrieb.c4v": "department vertrieb {}\n",
    };
    const linked = await link(files);
    const plan = (operation: Partial<AddProcess>) =>
      planOperation(linked, {
        op: "addProcess",
        department: "org:einkauf",
        name: "P",
        ...operation,
      });
    expect(plan({ department: "org:nope" })).toEqual({
      reason: "not_found",
      params: { element: "org:nope" },
    });
    expect(plan({ department: "org:werk_a" })).toEqual({
      reason: "wrong_kind",
      params: { element: "org:werk_a" },
    });
    expect(plan({ department: "org:it" })).toEqual({
      reason: "not_department_owned",
      params: { element: "org:it" },
    });
    // Only contributed (C4V-FILE-003): no declaration block to add to.
    expect(plan({ department: "org:vertrieb" })).toEqual({
      reason: "not_found",
      params: { element: "org:vertrieb" },
    });
    expect(plan({ bpmn: "../draussen.bpmn" })).toEqual({
      reason: "not_found",
      params: { file: "../draussen.bpmn" },
    });
    expect(plan({ steps: [{ name: "A" }, { name: "  " }] })).toEqual({
      reason: "name_required",
      params: { process: "process:p", step: 1 },
    });
    for (const system of ["element:erp.app", "element:lieferant"] as const) {
      expect(plan({ steps: [{ name: "A", system }] }), system).toEqual({
        reason: "wrong_kind",
        params: { element: system },
      });
    }
    expect(plan({ steps: [{ name: "A", reads: ["data:nope"] }] })).toEqual({
      reason: "not_found",
      params: { element: "data:nope" },
    });
    expect(plan({ steps: [{ name: "A", writes: ["data:material.basis"] }] })).not.toHaveProperty(
      "reason",
    );
  });
});
