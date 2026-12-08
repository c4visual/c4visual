import { readdirSync, readFileSync } from "node:fs";
import {
  type AddMasterData,
  type AddMasterDataGroup,
  type Diagnostic,
  diagnosticsDelta,
  type ElementKey,
  introducesErrors,
  merge,
  runRules,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  buildPartialModels,
  isEditFailure,
  type LinkedWorkspace,
  linkWorkspace,
  planOperation,
  type WorkspaceEdit,
} from "../src/index.js";
import { type RoundTrip, roundTrip } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

// `addMasterData` and `addMasterDataGroup` (ADR-0032): the Stammdaten matrix's
// catalog objects and attribute groups, through the round-trip harness. Neither is idempotent (a
// second plan refuses the taken id, or the group that exists).

const SYSTEMS = "catalog/systems.c4v";
const ORGANIZATION = "catalog/organization.c4v";
const DATA = "catalog/masterdata.c4v";
const PRODUKTION = "departments/produktion/produktion.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: [
    'system erp "ERP" {',
    '  module pps "PPS"',
    "}",
    'system plm "PLM" {}',
    'system mes "MES" {}',
    "",
  ].join("\n"),
  [ORGANIZATION]: [
    'company muster "Muster" {',
    '  site werk_a "Werk A"',
    "}",
    'actor kunde "Kunde"',
    "",
  ].join("\n"),
  [DATA]: [
    "// Stammdaten der IT.",
    'masterData material "Material" {',
    '  key "Materialnummer"',
    "  owner produktion",
    "",
    '  group konstruktion "Konstruktion" {',
    "    leading plm",
    "  }",
    "",
    "  consumers mes // jede Gruppe",
    "}",
    "",
    'masterData arbeitsplan "Arbeitsplan" {',
    "  leading erp",
    "  maintainedBy produktion",
    "}",
    "",
    'masterData lieferant "Lieferant" { key "Lieferantennummer" }',
    "",
    'transactionData auftrag "Auftrag"',
    "",
  ].join("\n"),
  [PRODUKTION]: 'department produktion "Produktion" {}\n',
  [EINKAUF]: [
    'department einkauf "Einkauf" {',
    '  local system tabelle "Tabelle.xlsx" {}',
    "}",
    "",
  ].join("\n"),
};

const addObject = (fields: Partial<AddMasterData> = {}): AddMasterData => ({
  op: "addMasterData",
  name: "Kundenstamm",
  ...fields,
});

const addGroup = (fields: Partial<AddMasterDataGroup> = {}): AddMasterDataGroup => ({
  op: "addMasterDataGroup",
  object: "data:material",
  name: "Dispositionsdaten",
  leading: "element:erp",
  ...fields,
});

/** The implicit group of `object`: no `name`. */
const implicitGroup = (
  object: AddMasterDataGroup["object"],
  fields: Partial<AddMasterDataGroup> = {},
): AddMasterDataGroup => ({ op: "addMasterDataGroup", object, leading: "element:erp", ...fields });

type Operation = AddMasterData | AddMasterDataGroup;

/** Plans the operation on the files and runs it through `roundTrip` (not idempotent). */
async function edit(
  files: Readonly<Record<string, string>>,
  operation: Operation,
  linked?: LinkedWorkspace,
): Promise<RoundTrip> {
  return roundTrip(files, (workspace) => planned(workspace, operation), {
    idempotent: false,
    ...(linked === undefined ? {} : { linked }),
  });
}

function planned(linked: LinkedWorkspace, operation: Operation): WorkspaceEdit {
  const result = planOperation(linked, operation);
  if (isEditFailure(result)) {
    throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
  }
  return result;
}

/** The compiled element (merge of the partial models), without its provenance. */
function elementOf(linked: LinkedWorkspace, key: ElementKey): Record<string, unknown> {
  const element = merge(buildPartialModels(linked)).model.elements[key];
  if (element === undefined) throw new Error(`no element ${key}`);
  return element as unknown as Record<string, unknown>;
}

/** Linking findings, the merge's and every model rule's: the compile without BPMN. */
function findings(linked: LinkedWorkspace): Diagnostic[] {
  const { model, diagnostics } = merge(buildPartialModels(linked));
  return [...linked.diagnostics, ...diagnostics, ...runRules(model)];
}

/** The `C4V-MD-*` codes of the findings, sorted. */
function masterDataCodes(linked: LinkedWorkspace): string[] {
  return findings(linked)
    .map(({ code }) => code)
    .filter((code) => code.startsWith("C4V-MD-"))
    .sort();
}

/** The top-level data declarations of a file's text (`<keyword> <id>`), in source order. */
function dataIds(text: string): string[] {
  return [...text.matchAll(/^(masterData|transactionData) (\w+)/gm)].map(
    (match) => `${match[1]} ${match[2]}`,
  );
}

describe("addMasterData", () => {
  // The fixture is linked once for these cases.
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  test("adds the object with its key and owner to the Stammdaten file, in the example's order, after its id neighbour", async () => {
    const result = await edit(
      FILES,
      addObject({ id: "kunde", key: 'Kunden-"Nr"', owner: "org:produktion" }),
      before,
    );
    // After `arbeitsplan`, the greatest smaller masterData id; nothing else moves.
    const lieferant = 'masterData lieferant "Lieferant" { key "Lieferantennummer" }';
    expect(result.files[DATA]).toBe(
      FILES[DATA]?.replace(
        lieferant,
        [
          'masterData kunde "Kundenstamm" {',
          '  key "Kunden-\\"Nr\\""',
          "  owner produktion",
          "}",
          "",
          lieferant,
        ].join("\n"),
      ),
    );
    // One insertion in one file: the other files stay as they are (the harness checks the rest).
    expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([[DATA, 1]]);
    expect(result.edit.creates).toEqual([]);
    expect(elementOf(result.linked, "data:kunde")).toMatchObject({
      kind: "masterData",
      name: "Kundenstamm",
      businessKey: 'Kunden-"Nr"',
      owner: "org:produktion",
      leadingSystems: [],
      provenance: { file: DATA },
    });
    expect(result.linked.diagnostics).toEqual([]);
  });

  test("an object without fields is {}; the id comes from the name, a system's id is free", async () => {
    const empty = await edit(FILES, addObject({ name: "Prüfmerkmale" }), before);
    // After `material`, the greatest smaller id, although `material` is the file's first object.
    expect(empty.files[DATA]).toContain(
      '  consumers mes // jede Gruppe\n}\n\nmasterData pruefmerkmale "Prüfmerkmale" {}\n\nmasterData arbeitsplan',
    );
    // The namespaces are separate (spec §4): `erp` is a system, not data.
    const erp = await edit(FILES, addObject({ name: "ERP" }), before);
    expect(erp.files[DATA]).toContain('}\n\nmasterData erp "ERP" {}\n\nmasterData lieferant');
    const taken = await edit(FILES, addObject({ name: "Material" }), before);
    expect(taken.files[DATA]).toContain(
      '}\n\nmasterData material_2 "Material" {}\n\nmasterData arbeitsplan',
    );
  });

  test("is placed among the masterData declarations only; a file without one gets it at its end", async () => {
    // No smaller masterData id: before `arbeitsplan`, the smallest one. The transactionData
    // `auftrag` (a smaller id, another keyword) is no neighbour.
    const first = await edit(FILES, addObject({ id: "anlage" }), before);
    expect(first.files[DATA]).toBe(
      FILES[DATA]?.replace(
        'masterData arbeitsplan "Arbeitsplan" {',
        'masterData anlage "Kundenstamm" {}\n\nmasterData arbeitsplan "Arbeitsplan" {',
      ),
    );
    // The greatest id of all: after `material`, not after the transactionData that ends the file.
    const last = await edit(FILES, addObject({ id: "zeichnung" }), before);
    expect(dataIds(last.files[DATA] ?? "")).toEqual([
      "masterData material",
      "masterData zeichnung",
      "masterData arbeitsplan",
      "masterData lieferant",
      "transactionData auftrag",
    ]);
    for (const result of [first, last]) {
      expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([[DATA, 1]]);
    }

    // Only transaction data in the file: the object is appended.
    const movements = 'transactionData b "B"\ntransactionData z "Z"\n';
    const appended = await edit({ ...FILES, [DATA]: movements }, addObject({ id: "kunde" }));
    expect(appended.files[DATA]).toBe(`${movements}\nmasterData kunde "Kundenstamm" {}\n`);
  });

  test("the file is the catalog file with the most data, else a new masterdata.c4v", async () => {
    const files = {
      ...FILES,
      "catalog/bewegungsdaten.c4v": [
        'transactionData a "A"',
        'transactionData b "B"',
        'transactionData c "C"',
        'transactionData d "D"',
        "",
      ].join("\n"),
    };
    const result = await edit(files, addObject({ id: "kunde" }));
    expect(result.edit.files.map(({ file }) => file)).toEqual(["catalog/bewegungsdaten.c4v"]);

    const { [DATA]: _, ...withoutData } = FILES;
    const created = await edit(withoutData, addObject({ id: "kunde", key: "Kundennummer" }));
    expect(created.edit.files).toEqual([]);
    expect(created.edit.creates).toEqual([
      { file: DATA, text: 'masterData kunde "Kundenstamm" {\n  key "Kundennummer"\n}\n' },
    ]);
  });

  test("refuses taken, reserved and malformed ids and an owner that is no department", () => {
    const refusals: [Partial<AddMasterData>, unknown][] = [
      [
        { id: "material" },
        {
          reason: "id_taken",
          params: { id: "material", element: "data:material", suggestion: "material_2" },
        },
      ],
      [
        { id: "auftrag" },
        {
          reason: "id_taken",
          params: { id: "auftrag", element: "data:auftrag", suggestion: "auftrag_2" },
        },
      ],
      // A department id is taken for a data object (C4V-ID-003).
      [
        { id: "einkauf" },
        {
          reason: "id_taken",
          params: { id: "einkauf", element: "org:einkauf", suggestion: "einkauf_2" },
        },
      ],
      [
        { id: "masterData" },
        { reason: "invalid_id", params: { id: "masterData", suggestion: "masterdata" } },
      ],
      [{ owner: "org:vertrieb" }, { reason: "not_found", params: { element: "org:vertrieb" } }],
      [{ owner: "org:werk_a" }, { reason: "wrong_kind", params: { element: "org:werk_a" } }],
    ];
    for (const [fields, refusal] of refusals) {
      expect(
        planOperation(before, addObject({ id: "kunde", ...fields })),
        JSON.stringify(fields),
      ).toEqual(refusal);
    }
  });
});

describe("addMasterDataGroup", () => {
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  test("a named group goes after the object's last group, with every field in the example's order", async () => {
    const result = await edit(
      FILES,
      addGroup({
        id: "dispo",
        leading: "element:erp.pps",
        maintainedBy: ["org:produktion", "org:einkauf"],
        consumers: ["element:mes", "element:erp"],
        attributes: ["Losgröße", 'Dispo "Verfahren"'],
      }),
      before,
    );
    expect(result.files[DATA]).toContain(
      [
        '  group konstruktion "Konstruktion" {',
        "    leading plm",
        "  }",
        '  group dispo "Dispositionsdaten" {',
        "    leading erp.pps",
        "    maintainedBy produktion, einkauf",
        "    consumers mes, erp",
        '    attributes "Losgröße", "Dispo \\"Verfahren\\""',
        "  }",
        "",
        "  consumers mes // jede Gruppe",
      ].join("\n"),
    );
    expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([[DATA, 1]]);
    expect(elementOf(result.linked, "data:material.dispo")).toMatchObject({
      kind: "attributeGroup",
      name: "Dispositionsdaten",
      parent: "data:material",
      leadingSystems: ["element:erp.pps"],
      maintainedBy: ["org:produktion", "org:einkauf"],
      consumers: ["element:mes", "element:erp"],
      attributes: ["Losgröße", 'Dispo "Verfahren"'],
    });
    expect(result.linked.diagnostics).toEqual([]);
    expect(introducesErrors(diagnosticsDelta(findings(before), findings(result.linked)))).toBe(
      false,
    );
  });

  test("the first named group opens a one-line object; the id comes from the name", async () => {
    const result = await edit(
      FILES,
      addGroup({ object: "data:lieferant", name: "Einkaufsdaten", maintainedBy: ["org:einkauf"] }),
      before,
    );
    expect(result.files[DATA]).toContain(
      [
        'masterData lieferant "Lieferant" {',
        '  key "Lieferantennummer"',
        '  group einkaufsdaten "Einkaufsdaten" {',
        "    leading erp",
        "    maintainedBy einkauf",
        "  }",
        "}",
      ].join("\n"),
    );
    expect(elementOf(result.linked, "data:lieferant.einkaufsdaten")).toMatchObject({
      leadingSystems: ["element:erp"],
      maintainedBy: ["org:einkauf"],
    });
  });

  test("the first named group goes before object-level consumers", async () => {
    const files = {
      ...FILES,
      [DATA]: 'masterData kunde "Kunde" {\n  owner produktion\n  consumers mes\n}\n',
    };
    const linked = await link(files);
    const result = await edit(files, addGroup({ object: "data:kunde", name: "Kontakt" }), linked);
    expect(result.files[DATA]).toBe(
      [
        'masterData kunde "Kunde" {',
        "  owner produktion",
        '  group kontakt "Kontakt" {',
        "    leading erp",
        "  }",
        "  consumers mes",
        "}",
        "",
      ].join("\n"),
    );
    // The group gives the object its leading system: C4V-MD-001 is resolved.
    expect(masterDataCodes(linked)).toEqual(["C4V-MD-001", "C4V-MD-003"]);
    expect(masterDataCodes(result.linked)).toEqual(["C4V-MD-003"]);
  });

  test("objects with the implicit and named groups compile from addMasterData and addMasterDataGroup", async () => {
    const { [DATA]: _, ...withoutData } = FILES;
    // The import's order: the object, then its groups, each planned on the result before it.
    const object = await edit(
      withoutData,
      addObject({ id: "kunde", key: "Kundennummer", owner: "org:produktion" }),
    );
    // Without a group the object has no leading system (C4V-MD-001), until the group lands.
    expect(masterDataCodes(object.linked)).toEqual(["C4V-MD-001"]);
    const implicit = await edit(
      object.files,
      implicitGroup("data:kunde", {
        maintainedBy: ["org:produktion"],
        consumers: ["element:mes", "element:plm"],
        attributes: ["Zahlungsbedingungen"],
      }),
      object.linked,
    );
    expect(implicit.files[DATA]).toBe(
      [
        'masterData kunde "Kundenstamm" {',
        '  key "Kundennummer"',
        "  owner produktion",
        "  leading erp",
        "  maintainedBy produktion",
        "  consumers mes, plm",
        '  attributes "Zahlungsbedingungen"',
        "}",
        "",
      ].join("\n"),
    );
    expect(elementOf(implicit.linked, "data:kunde")).toMatchObject({
      kind: "masterData",
      businessKey: "Kundennummer",
      owner: "org:produktion",
      leadingSystems: ["element:erp"],
      maintainedBy: ["org:produktion"],
      consumers: ["element:mes", "element:plm"],
      attributes: ["Zahlungsbedingungen"],
    });

    const second = await edit(implicit.files, addObject({ id: "stueckliste", name: "Stückliste" }));
    const konstruktion = await edit(
      second.files,
      addGroup({
        object: "data:stueckliste",
        id: "konstruktion",
        name: "Konstruktionsstückliste",
        leading: "element:plm",
        consumers: ["element:erp"],
      }),
      second.linked,
    );
    const fertigung = await edit(
      konstruktion.files,
      addGroup({ object: "data:stueckliste", id: "fertigung", name: "Fertigungsstückliste" }),
      konstruktion.linked,
    );
    expect(fertigung.files[DATA]).toMatch(
      new RegExp(
        [
          'masterData stueckliste "Stückliste" \\{',
          '  group konstruktion "Konstruktionsstückliste" \\{',
          "    leading plm",
          "    consumers erp",
          "  \\}",
          '  group fertigung "Fertigungsstückliste" \\{',
          "    leading erp",
          "  \\}",
          "\\}\\n$",
        ].join("\\n"),
      ),
    );
    expect(elementOf(fertigung.linked, "data:stueckliste.konstruktion")).toMatchObject({
      parent: "data:stueckliste",
      leadingSystems: ["element:plm"],
      consumers: ["element:erp"],
    });
    expect(elementOf(fertigung.linked, "data:stueckliste.fertigung")).toMatchObject({
      leadingSystems: ["element:erp"],
    });
    // Exactly one leading system per group, no mix: no Stammdaten error remains (C4V-MD-003 is
    // a warning about interfaces, which this fixture has none of).
    expect(
      findings(fertigung.linked).filter(
        (finding) => finding.code.startsWith("C4V-MD-") && finding.severity === "error",
      ),
    ).toEqual([]);
  });

  test("refuses mixing the implicit and named groups of one object (C4V-MD-005)", () => {
    // `material` has named groups: no implicit group beside them.
    expect(planOperation(before, implicitGroup("data:material"))).toEqual({
      reason: "wrong_kind",
      params: { element: "data:material", groups: "named" },
    });
    // `arbeitsplan` has object-level `leading` and `maintainedBy`: no named group beside them.
    expect(planOperation(before, addGroup({ object: "data:arbeitsplan" }))).toEqual({
      reason: "wrong_kind",
      params: { element: "data:arbeitsplan", groups: "implicit" },
    });
    // And its implicit group exists: a second `leading` would be C4V-MD-002.
    expect(planOperation(before, implicitGroup("data:arbeitsplan"))).toEqual({
      reason: "id_taken",
      params: { id: "arbeitsplan", element: "data:arbeitsplan" },
    });
  });

  test("refuses unknown objects and references, wrong kinds, taken ids and a department's elements", async () => {
    const refusals: [Partial<AddMasterDataGroup>, unknown][] = [
      [{ object: "data:kunde" }, { reason: "not_found", params: { element: "data:kunde" } }],
      [{ object: "data:auftrag" }, { reason: "wrong_kind", params: { element: "data:auftrag" } }],
      [
        { id: "konstruktion" },
        {
          reason: "id_taken",
          params: {
            id: "konstruktion",
            element: "data:material.konstruktion",
            suggestion: "konstruktion_2",
          },
        },
      ],
      [{ id: "group" }, { reason: "invalid_id", params: { id: "group", suggestion: "group_2" } }],
      [
        { name: undefined, id: "dispo" },
        { reason: "name_required", params: { id: "dispo" } },
      ],
      [{ leading: "element:wms" }, { reason: "not_found", params: { element: "element:wms" } }],
      [
        { leading: "element:kunde" },
        { reason: "wrong_kind", params: { element: "element:kunde" } },
      ],
      [
        { maintainedBy: ["org:produktion", "org:werk_a"] },
        { reason: "wrong_kind", params: { element: "org:werk_a" } },
      ],
      [
        { consumers: ["element:mes", "element:wms"] },
        { reason: "not_found", params: { element: "element:wms" } },
      ],
      // The catalog must not depend on a department's elements, as for `addInterface`.
      [
        { leading: "element:einkauf.tabelle" },
        {
          reason: "depends_on_local",
          params: { element: "data:material.dispo", local: "element:einkauf.tabelle" },
        },
      ],
      [
        { consumers: ["element:einkauf.tabelle"] },
        {
          reason: "depends_on_local",
          params: { element: "data:material.dispo", local: "element:einkauf.tabelle" },
        },
      ],
    ];
    for (const [fields, refusal] of refusals) {
      expect(
        planOperation(before, addGroup({ id: "dispo", ...fields })),
        JSON.stringify(fields),
      ).toEqual(refusal);
    }
    // The implicit group of an object with neither style: its key is the object's.
    const linked = await link({ ...FILES, [DATA]: 'masterData kunde "Kunde" {}\n' });
    expect(
      planOperation(
        linked,
        implicitGroup("data:kunde", { consumers: ["element:einkauf.tabelle"] }),
      ),
    ).toEqual({
      reason: "depends_on_local",
      params: { element: "data:kunde", local: "element:einkauf.tabelle" },
    });
  });
});

describe("examples/muster-fertigung", () => {
  const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
  const sources: Record<string, string> = Object.fromEntries(
    readdirSync(workspace, { recursive: true, encoding: "utf8" })
      .map((path) => path.replaceAll("\\", "/"))
      .filter((path) => path.endsWith(".c4v"))
      .sort()
      .map((path) => [path, readFileSync(new URL(path, workspace), "utf8")]),
  );

  // The example is linked once, an object added with a named group, a group added to an existing
  // object and an object with the implicit group, in `beforeAll`.
  let before: LinkedWorkspace;
  let result: RoundTrip;
  beforeAll(async () => {
    before = await linkWorkspace(Object.entries(sources));
    const operations: Operation[] = [
      addObject({
        id: "pruefplan",
        name: "Prüfplan",
        key: "Prüfplannummer",
        owner: "org:produktion",
      }),
      addGroup({
        object: "data:pruefplan",
        id: "merkmale",
        name: "Prüfmerkmale",
        leading: "element:mes",
        maintainedBy: ["org:produktion"],
        consumers: ["element:erp"],
      }),
      addGroup({
        object: "data:material",
        id: "qualitaet",
        name: "Qualitätsdaten",
        leading: "element:erp",
        maintainedBy: ["org:produktion"],
      }),
      addObject({ id: "werkzeug", name: "Werkzeugstamm" }),
      implicitGroup("data:werkzeug", { leading: "element:mes", maintainedBy: ["org:produktion"] }),
    ];
    let files = sources;
    let linked = before;
    for (const operation of operations) {
      result = await edit(files, operation, linked);
      files = result.files;
      linked = result.linked;
    }
  });

  test("lands in catalog/masterdata.c4v, the file with the most data", () => {
    const changed = Object.keys(result.files).filter(
      (path) => result.files[path] !== sources[path],
    );
    expect(changed).toEqual([DATA]);
    expect(result.files[DATA]).toContain('masterData werkzeug "Werkzeugstamm" {\n  leading mes\n');
  });

  test("each new object follows its id neighbour among the masterData declarations", () => {
    // The example's order is the authors': `pruefplan` follows `material` (the greatest smaller
    // id), `werkzeug` follows `stueckliste`; the transaction data below stay where they are.
    const ids = dataIds(result.files[DATA] ?? "");
    expect(ids.filter((id) => id.startsWith("masterData ")).join(" ")).toBe(
      "masterData material masterData pruefplan masterData stueckliste masterData werkzeug " +
        "masterData arbeitsplan masterData kunde masterData lieferant",
    );
    expect(ids.filter((id) => id.startsWith("transactionData "))).toEqual(
      dataIds(sources[DATA] ?? "").filter((id) => id.startsWith("transactionData ")),
    );
    expect(ids.findIndex((id) => id.startsWith("transactionData "))).toBe(7);
  });

  test("compiles with the objects, their groups and leading systems, and no new error", () => {
    expect(elementOf(result.linked, "data:pruefplan")).toMatchObject({
      businessKey: "Prüfplannummer",
      owner: "org:produktion",
    });
    expect(elementOf(result.linked, "data:pruefplan.merkmale")).toMatchObject({
      leadingSystems: ["element:mes"],
      consumers: ["element:erp"],
    });
    expect(elementOf(result.linked, "data:material.qualitaet")).toMatchObject({
      parent: "data:material",
      leadingSystems: ["element:erp"],
      maintainedBy: ["org:produktion"],
    });
    expect(elementOf(result.linked, "data:werkzeug")).toMatchObject({
      leadingSystems: ["element:mes"],
      maintainedBy: ["org:produktion"],
    });
    const delta = diagnosticsDelta(findings(before), findings(result.linked));
    expect(introducesErrors(delta)).toBe(false);
    expect(delta.resolved).toEqual([]);
  });
});
