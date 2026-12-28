import { type ElementKey, merge, type SetElementField, type SetProperty } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  buildPartialModels,
  isEditFailure,
  type LinkedWorkspace,
  planOperation,
  type WorkspaceEdit,
} from "../src/index.js";
import { type RoundTrip, roundTrip } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

// `setElementField` and `setProperty` (ADR-0032): a re-import updates one field or
// one `properties` entry of an existing catalog element. Every case runs through the round-trip
// harness (text outside the edit unchanged, no new SYN/REF finding, planning twice changes
// nothing) and states the whole file afterwards: only the one statement changed.

const SYSTEMS = "catalog/systems.c4v";
const ORGANIZATION = "catalog/organization.c4v";
const INTERFACES = "catalog/interfaces.c4v";
const DATA = "catalog/masterdata.c4v";
const IT = "departments/it/it.c4v";
const PRODUKTION = "departments/produktion/produktion.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

const SYSTEMS_TEXT = [
  "// Systeme der IT.",
  'system erp "ERP" {',
  '  description "Auftragsabwicklung"',
  "  category erp",
  '  vendor "SAP" // Lizenz bis 2028',
  "  owner it",
  "  level 4",
  "  sites werk_a",
  '  tags "kritisch"',
  '  url "https://erp.example"',
  "  properties {",
  '    lifecycle "active"',
  "  }",
  "",
  '  module pps "PPS"',
  "}",
  'system mes "MES" {}',
  'system plm "PLM" { category plm }',
  'system edi "EDI" {}',
  'actor kunde "Kunde"',
  "",
].join("\n");

const INTERFACES_TEXT = [
  'interface auftrag erp -> mes "Fertigungsauftrag" {',
  "  protocol rest",
  "  format json",
  "  trigger event",
  "  carries material",
  "  owner it",
  "}",
  'interface stueckliste plm -> erp "Stückliste"',
  "",
].join("\n");

const DATA_TEXT = [
  'masterData material "Material" {',
  '  key "Materialnummer"',
  "  owner produktion",
  "",
  '  group konstruktion "Konstruktion" {',
  "    leading plm",
  "  }",
  '  group dispo "Disposition" { leading erp consumers mes }',
  "",
  "  consumers mes // jede Gruppe",
  "}",
  "",
  'masterData arbeitsplan "Arbeitsplan" {',
  "  leading erp",
  "  maintainedBy produktion",
  "}",
  "",
  'transactionData auftrag "Auftrag"',
  "",
].join("\n");

const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: SYSTEMS_TEXT,
  [ORGANIZATION]: [
    'company muster "Muster" {',
    '  site werk_a "Werk A"',
    '  site werk_b "Werk B"',
    "}",
    "",
  ].join("\n"),
  [INTERFACES]: INTERFACES_TEXT,
  [DATA]: DATA_TEXT,
  [IT]: 'department it "IT" {}\n',
  [PRODUKTION]: 'department produktion "Produktion" {}\n',
  [EINKAUF]: [
    'department einkauf "Einkauf" {',
    '  local system tabelle "Tabelle.xlsx" {}',
    '  local masterData liste "Lieferantenliste" { leading tabelle }',
    "}",
    "",
  ].join("\n"),
};

type Operation = SetElementField | SetProperty;

function planned(linked: LinkedWorkspace, operation: Operation): WorkspaceEdit {
  const result = planOperation(linked, operation);
  if (isEditFailure(result)) {
    throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
  }
  return result;
}

/** Plans the operation and runs it through `roundTrip` (idempotent). */
function edit(operation: Operation, linked: LinkedWorkspace): Promise<RoundTrip> {
  return roundTrip(FILES, (workspace) => planned(workspace, operation), {
    linked,
  });
}

/** `text` with the lines `from` replaced by `to` (each exactly once). */
function replaced(text: string, ...pairs: readonly (readonly [string, string])[]): string {
  let result = text;
  for (const [from, to] of pairs) {
    expect(result.split(from).length, from).toBe(2);
    result = result.replace(from, to);
  }
  return result;
}

/** The compiled element (merge of the partial models). */
function elementOf(linked: LinkedWorkspace, key: ElementKey): Record<string, unknown> {
  const element = merge(buildPartialModels(linked)).model.elements[key];
  if (element === undefined) throw new Error(`no element ${key}`);
  return element as unknown as Record<string, unknown>;
}

const field = (element: SetElementField["element"], fields: Partial<SetElementField>) =>
  ({ op: "setElementField", element, ...fields }) as SetElementField;

describe("setElementField", () => {
  // The fixture is linked once for these cases.
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
    expect(before.diagnostics).toEqual([]);
  });

  // Every field of a system, replacing the statement the system has: [fields, old line, new line].
  const SYSTEM_REPLACEMENTS: readonly [Partial<SetElementField>, string, string][] = [
    [{ name: "SAP S/4HANA" }, 'system erp "ERP" {', 'system erp "SAP S/4HANA" {'],
    [{ category: "mes" }, "  category erp", "  category mes"],
    [
      { vendor: 'Oracle "DB"' },
      '  vendor "SAP" // Lizenz bis 2028',
      '  vendor "Oracle \\"DB\\"" // Lizenz bis 2028',
    ],
    [{ owner: "org:produktion" }, "  owner it", "  owner produktion"],
    [{ level: 3 }, "  level 4", "  level 3"],
    [{ sites: ["org:werk_a", "org:werk_b"] }, "  sites werk_a", "  sites werk_a, werk_b"],
    [{ url: "https://s4.example" }, '  url "https://erp.example"', '  url "https://s4.example"'],
    [{ tags: ["kritisch", "cloud"] }, '  tags "kritisch"', '  tags "kritisch", "cloud"'],
    [
      { description: "ERP-System" },
      '  description "Auftragsabwicklung"',
      '  description "ERP-System"',
    ],
    [
      { external: true },
      '  description "Auftragsabwicklung"\n',
      '  description "Auftragsabwicklung"\n  external\n',
    ],
  ];

  test.each(SYSTEM_REPLACEMENTS)(
    "system %j: only that statement changes",
    async (fields, from, to) => {
      const result = await edit(field("element:erp", fields), before);
      expect(result.files[SYSTEMS]).toBe(replaced(SYSTEMS_TEXT, [from, to]));
      expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([
        [SYSTEMS, 1],
      ]);
    },
  );

  test("the name changes the display name only: the key and every reference stay", async () => {
    const result = await edit(field("element:erp", { name: "SAP S/4HANA" }), before);
    expect(elementOf(result.linked, "element:erp")).toMatchObject({
      kind: "system",
      name: "SAP S/4HANA",
    });
    expect(elementOf(result.linked, "interface:auftrag")).toMatchObject({ source: "element:erp" });
    expect(elementOf(result.linked, "element:erp.pps")).toMatchObject({ name: "PPS" });
    expect(result.linked.diagnostics).toEqual([]);
  });

  test("a missing statement is inserted where the example writes it", async () => {
    const cases: readonly [SetElementField, string, string][] = [
      // An empty one-line block stays on its line.
      [
        field("element:mes", { vendor: "MPDV" }),
        'system mes "MES" {}',
        'system mes "MES" { vendor "MPDV" }',
      ],
      // After the statements of an earlier rank, else first.
      [
        field("element:plm", { vendor: "Siemens" }),
        'system plm "PLM" { category plm }',
        'system plm "PLM" { category plm vendor "Siemens" }',
      ],
      [
        field("element:plm", { external: true }),
        'system plm "PLM" { category plm }',
        'system plm "PLM" { external category plm }',
      ],
      [
        field("element:plm", { sites: ["org:werk_b"] }),
        'system plm "PLM" { category plm }',
        'system plm "PLM" { category plm sites werk_b }',
      ],
      [
        field("element:plm", { tags: ["cad"] }),
        'system plm "PLM" { category plm }',
        'system plm "PLM" { category plm tags "cad" }',
      ],
    ];
    for (const [operation, from, to] of cases) {
      const result = await edit(operation, before);
      expect(result.files[SYSTEMS], JSON.stringify(operation)).toBe(
        replaced(SYSTEMS_TEXT, [from, to]),
      );
    }
    const result = await edit(field("element:mes", { level: 3 }), before);
    expect(elementOf(result.linked, "element:mes")).toMatchObject({ level: 3 });
  });

  test("a list replaces every statement of the field in its first one; external: false removes the flag", async () => {
    const files = {
      ...FILES,
      [SYSTEMS]: replaced(SYSTEMS_TEXT, [
        '  tags "kritisch"',
        '  external\n  tags "kritisch", "alt"\n  tags "sap" // zweite Zeile',
      ]),
    };
    const linked = await link(files);
    const tags = await roundTrip(
      files,
      (workspace) => planned(workspace, field("element:erp", { tags: ["kritisch", "neu"] })),
      { linked },
    );
    expect(tags.files[SYSTEMS]).toBe(
      replaced(SYSTEMS_TEXT, ['  tags "kritisch"', '  external\n  tags "kritisch", "neu"']),
    );
    expect(elementOf(tags.linked, "element:erp")).toMatchObject({ tags: ["kritisch", "neu"] });
    const internal = await roundTrip(
      files,
      (workspace) => planned(workspace, field("element:erp", { external: false })),
      { linked },
    );
    expect(internal.files[SYSTEMS]).toBe(
      replaced(SYSTEMS_TEXT, [
        '  tags "kritisch"',
        '  tags "kritisch", "alt"\n  tags "sap" // zweite Zeile',
      ]),
    );
    expect(elementOf(internal.linked, "element:erp")).toMatchObject({ external: false });
  });

  test("the same value plans no edit, however it is written", async () => {
    for (const fields of [
      { name: "ERP" },
      { vendor: "SAP" },
      { owner: "org:it" },
      { level: 4 },
      { sites: ["org:werk_a"] },
      { tags: ["kritisch"] },
      { category: "erp" },
    ] satisfies Partial<SetElementField>[]) {
      const result = planned(before, field("element:erp", fields));
      expect(
        result.files.flatMap(({ edits }) => edits),
        JSON.stringify(fields),
      ).toEqual([]);
    }
  });

  // Every field of an interface: [fields, old text, new text].
  const INTERFACE_CASES: readonly [Partial<SetElementField>, string, string][] = [
    [
      { name: "Auftrag an MES" },
      'interface auftrag erp -> mes "Fertigungsauftrag" {',
      'interface auftrag erp -> mes "Auftrag an MES" {',
    ],
    [{ protocol: "file" }, "  protocol rest", "  protocol file"],
    [{ format: "xml" }, "  format json", "  format xml"],
    [
      { trigger: { kind: "schedule", schedule: "alle 15 Minuten" } },
      "  trigger event",
      '  trigger schedule "alle 15 Minuten"',
    ],
    [
      { middleware: "element:edi" },
      'interface auftrag erp -> mes "Fertigungsauftrag" {\n',
      'interface auftrag erp -> mes "Fertigungsauftrag" {\n  middleware edi\n',
    ],
    [
      { carries: ["data:material", "data:arbeitsplan"] },
      "  carries material",
      "  carries material, arbeitsplan",
    ],
    [{ owner: "org:produktion" }, "  owner it", "  owner produktion"],
    [
      { description: "Zeile 1\nZeile 2" },
      'interface auftrag erp -> mes "Fertigungsauftrag" {\n',
      'interface auftrag erp -> mes "Fertigungsauftrag" {\n  description """\n    Zeile 1\n    Zeile 2\n    """\n',
    ],
  ];

  test.each(INTERFACE_CASES)(
    "interface %j: only that statement changes",
    async (fields, from, to) => {
      const result = await edit(field("interface:auftrag", fields), before);
      expect(result.files[INTERFACES]).toBe(replaced(INTERFACES_TEXT, [from, to]));
    },
  );

  test("a trigger changes between schedule and the other kinds; a brace-less interface gets a block", async () => {
    const files = {
      ...FILES,
      [INTERFACES]: replaced(INTERFACES_TEXT, ["  trigger event", '  trigger schedule "täglich"']),
    };
    const linked = await link(files);
    const cases: readonly [Partial<SetElementField>, string][] = [
      [{ trigger: { kind: "ondemand" } }, "  trigger ondemand"],
      [{ trigger: { kind: "schedule", schedule: "stündlich" } }, '  trigger schedule "stündlich"'],
    ];
    for (const [fields, line] of cases) {
      const result = await roundTrip(
        files,
        (workspace) => planned(workspace, field("interface:auftrag", fields)),
        { linked },
      );
      expect(result.files[INTERFACES]).toBe(replaced(INTERFACES_TEXT, ["  trigger event", line]));
    }
    const expanded = await edit(field("interface:stueckliste", { protocol: "file" }), before);
    expect(expanded.files[INTERFACES]).toBe(
      replaced(INTERFACES_TEXT, [
        'interface stueckliste plm -> erp "Stückliste"',
        'interface stueckliste plm -> erp "Stückliste" {\n  protocol file\n}',
      ]),
    );
  });

  test("Stammdaten: the object's name, key, owner and object-level consumers", async () => {
    const cases: readonly [SetElementField, string, string][] = [
      [
        field("data:material", { name: "Materialstamm" }),
        'masterData material "Material" {',
        'masterData material "Materialstamm" {',
      ],
      [
        field("data:material", { key: "Materialnummer + Werk" }),
        '  key "Materialnummer"',
        '  key "Materialnummer + Werk"',
      ],
      [field("data:material", { owner: "org:it" }), "  owner produktion\n\n", "  owner it\n\n"],
      // Next to groups, the object-level `consumers` (spec §8), with its comment.
      [
        field("data:material", { consumers: ["element:mes", "element:erp.pps"] }),
        "  consumers mes // jede Gruppe",
        "  consumers mes, erp.pps // jede Gruppe",
      ],
      // A key inserted first, the object's key goes before the implicit group's statements.
      [
        field("data:arbeitsplan", { key: "Arbeitsplannummer" }),
        'masterData arbeitsplan "Arbeitsplan" {\n',
        'masterData arbeitsplan "Arbeitsplan" {\n  key "Arbeitsplannummer"\n',
      ],
      [
        field("data:arbeitsplan", { owner: "org:produktion" }),
        'masterData arbeitsplan "Arbeitsplan" {\n',
        'masterData arbeitsplan "Arbeitsplan" {\n  owner produktion\n',
      ],
      [
        field("data:material.konstruktion", { name: "Konstruktionsdaten" }),
        '  group konstruktion "Konstruktion" {',
        '  group konstruktion "Konstruktionsdaten" {',
      ],
    ];
    for (const [operation, from, to] of cases) {
      const result = await edit(operation, before);
      expect(result.files[DATA], JSON.stringify(operation)).toBe(replaced(DATA_TEXT, [from, to]));
    }
  });

  test("consumers of an implicit group: the union the import passes, after maintainedBy", async () => {
    // The import passes the existing consumers plus the new ones (ADR-0032).
    const inserted = await edit(field("data:arbeitsplan", { consumers: ["element:mes"] }), before);
    expect(inserted.files[DATA]).toBe(
      replaced(DATA_TEXT, [
        "  maintainedBy produktion\n",
        "  maintainedBy produktion\n  consumers mes\n",
      ]),
    );
    const files = { ...FILES, [DATA]: inserted.files[DATA] ?? "" };
    const union = await roundTrip(
      files,
      (workspace) =>
        planned(
          workspace,
          field("data:arbeitsplan", { consumers: ["element:mes", "element:plm"] }),
        ),
      { linked: inserted.linked },
    );
    expect(union.files[DATA]).toBe(
      replaced(DATA_TEXT, [
        "  maintainedBy produktion\n",
        "  maintainedBy produktion\n  consumers mes, plm\n",
      ]),
    );
    expect(elementOf(union.linked, "data:arbeitsplan")).toMatchObject({
      leadingSystems: ["element:erp"],
      maintainedBy: ["org:produktion"],
      consumers: ["element:mes", "element:plm"],
    });
  });

  test("consumers of a named group: the union in a one-line group, a new statement after leading", async () => {
    const union = await edit(
      field("data:material.dispo", { consumers: ["element:mes", "element:plm"] }),
      before,
    );
    expect(union.files[DATA]).toBe(
      replaced(DATA_TEXT, [
        '  group dispo "Disposition" { leading erp consumers mes }',
        '  group dispo "Disposition" { leading erp consumers mes, plm }',
      ]),
    );
    expect(elementOf(union.linked, "data:material.dispo")).toMatchObject({
      kind: "attributeGroup",
      consumers: ["element:mes", "element:plm"],
    });
    const inserted = await edit(
      field("data:material.konstruktion", { consumers: ["element:erp"] }),
      before,
    );
    expect(inserted.files[DATA]).toBe(
      replaced(DATA_TEXT, ["    leading plm\n", "    leading plm\n    consumers erp\n"]),
    );
    expect(elementOf(inserted.linked, "data:material.konstruktion")).toMatchObject({
      leadingSystems: ["element:plm"],
      consumers: ["element:erp"],
    });
  });

  test("attributes: a new statement where the example writes it, the union in the first one", async () => {
    // The implicit group: after maintainedBy (no consumers there).
    const implicit = await edit(
      field("data:arbeitsplan", { attributes: ["Arbeitsgang", "Vorgabezeit"] }),
      before,
    );
    expect(implicit.files[DATA]).toBe(
      replaced(DATA_TEXT, [
        "  maintainedBy produktion\n",
        '  maintainedBy produktion\n  attributes "Arbeitsgang", "Vorgabezeit"\n',
      ]),
    );
    expect(elementOf(implicit.linked, "data:arbeitsplan")).toMatchObject({
      attributes: ["Arbeitsgang", "Vorgabezeit"],
    });
    // A one-line group: after its consumers, on the same line.
    const group = await edit(field("data:material.dispo", { attributes: ["Losgröße"] }), before);
    expect(group.files[DATA]).toBe(
      replaced(DATA_TEXT, [
        '  group dispo "Disposition" { leading erp consumers mes }',
        '  group dispo "Disposition" { leading erp consumers mes attributes "Losgröße" }',
      ]),
    );
    expect(elementOf(group.linked, "data:material.dispo")).toMatchObject({
      attributes: ["Losgröße"],
    });
    // The object next to its groups: its own list, after the object-level consumers.
    const object = await edit(field("data:material", { attributes: ["Benennung"] }), before);
    expect(elementOf(object.linked, "data:material")).toMatchObject({ attributes: ["Benennung"] });
    expect(object.files[DATA]).toContain(
      '  consumers mes // jede Gruppe\n  attributes "Benennung"\n',
    );
    // The union the import passes: the first statement gets the list, a repeated one goes.
    const files = {
      ...FILES,
      [DATA]: replaced(DATA_TEXT, [
        "    leading plm\n",
        '    leading plm\n    attributes "Benennung" // aus PLM\n    attributes "Werkstoff"\n',
      ]),
    };
    const linked = await link(files);
    const union = await roundTrip(
      files,
      (workspace) =>
        planned(
          workspace,
          field("data:material.konstruktion", {
            attributes: ["Benennung", "Werkstoff", "Gewicht"],
          }),
        ),
      { linked },
    );
    expect(union.files[DATA]).toBe(
      replaced(DATA_TEXT, [
        "    leading plm\n",
        '    leading plm\n    attributes "Benennung", "Werkstoff", "Gewicht" // aus PLM\n',
      ]),
    );
    expect(elementOf(union.linked, "data:material.konstruktion")).toMatchObject({
      attributes: ["Benennung", "Werkstoff", "Gewicht"],
    });
    // The same list plans no edit.
    const same = planned(
      linked,
      field("data:material.konstruktion", { attributes: ["Benennung", "Werkstoff"] }),
    );
    expect(same.files.flatMap(({ edits }) => edits)).toEqual([]);
  });

  test("refuses unknown keys, other kinds, fields outside the kind's list and invalid values", () => {
    const refusals: readonly [SetElementField, unknown][] = [
      [
        field("element:crm", { name: "CRM" }),
        { reason: "not_found", params: { element: "element:crm" } },
      ],
      // An actor, transaction data and a local object are no fields' kinds.
      [
        field("element:kunde", { name: "Endkunde" }),
        { reason: "wrong_kind", params: { element: "element:kunde" } },
      ],
      [
        field("data:auftrag", { key: "Auftragsnummer" }),
        { reason: "wrong_kind", params: { element: "data:auftrag" } },
      ],
      [
        field("data:einkauf.liste", { name: "Liste" }),
        { reason: "wrong_kind", params: { element: "data:einkauf.liste" } },
      ],
      [
        field("element:erp", { protocol: "rest" }),
        { reason: "wrong_kind", params: { element: "element:erp", field: "protocol" } },
      ],
      [
        field("data:material.dispo", { key: "Nummer" }),
        { reason: "wrong_kind", params: { element: "data:material.dispo", field: "key" } },
      ],
      [
        field("element:erp", {}),
        { reason: "wrong_kind", params: { element: "element:erp", fields: [] } },
      ],
      [
        field("element:erp", { vendor: "SAP", url: "https://erp.example" }),
        { reason: "wrong_kind", params: { element: "element:erp", fields: ["vendor", "url"] } },
      ],
      [
        field("element:erp", { category: "system" }),
        { reason: "wrong_kind", params: { category: "system" } },
      ],
      [
        field("element:erp", { owner: "org:werk_a" }),
        { reason: "wrong_kind", params: { element: "org:werk_a" } },
      ],
      [
        field("element:erp", { sites: ["org:vertrieb"] }),
        { reason: "not_found", params: { element: "org:vertrieb" } },
      ],
      [
        field("interface:auftrag", { middleware: "element:kunde" }),
        { reason: "wrong_kind", params: { element: "element:kunde" } },
      ],
      // The catalog must not depend on a department's elements.
      [
        field("data:material", { consumers: ["element:mes", "element:einkauf.tabelle"] }),
        {
          reason: "depends_on_local",
          params: { element: "data:material", local: "element:einkauf.tabelle" },
        },
      ],
      [
        field("interface:auftrag", { carries: ["data:einkauf.liste"] }),
        {
          reason: "depends_on_local",
          params: { element: "interface:auftrag", local: "data:einkauf.liste" },
        },
      ],
    ];
    for (const [operation, refusal] of refusals) {
      expect(planOperation(before, operation), JSON.stringify(operation)).toEqual(refusal);
    }
  });
});

describe("setElementField: clearing a field", () => {
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  // `null` on a scalar field, the empty list on a list field: [element, fields, file, old text,
  // new text]. The statement goes (its line, or its part of a one-line block); every other line
  // stays as written.
  const CLEARS: readonly [
    SetElementField["element"],
    Partial<SetElementField>,
    string,
    string,
    string,
  ][] = [
    ["element:erp", { category: null }, SYSTEMS, "  category erp\n", ""],
    ["element:erp", { vendor: null }, SYSTEMS, '  vendor "SAP" // Lizenz bis 2028\n', ""],
    ["element:erp", { owner: null }, SYSTEMS, "  owner it\n", ""],
    ["element:erp", { level: null }, SYSTEMS, "  level 4\n", ""],
    ["element:erp", { sites: [] }, SYSTEMS, "  sites werk_a\n", ""],
    ["element:erp", { url: null }, SYSTEMS, '  url "https://erp.example"\n', ""],
    ["element:erp", { tags: [] }, SYSTEMS, '  tags "kritisch"\n', ""],
    ["element:erp", { description: null }, SYSTEMS, '  description "Auftragsabwicklung"\n', ""],
    ["interface:auftrag", { protocol: null }, INTERFACES, "  protocol rest\n", ""],
    ["interface:auftrag", { format: null }, INTERFACES, "  format json\n", ""],
    ["interface:auftrag", { trigger: null }, INTERFACES, "  trigger event\n", ""],
    ["interface:auftrag", { carries: [] }, INTERFACES, "  carries material\n", ""],
    ["interface:auftrag", { owner: null }, INTERFACES, "  owner it\n", ""],
    ["data:material", { key: null }, DATA, '  key "Materialnummer"\n', ""],
    ["data:material", { owner: null }, DATA, "  owner produktion\n", ""],
    ["data:material", { consumers: [] }, DATA, "  consumers mes // jede Gruppe\n", ""],
    ["data:material.dispo", { consumers: [] }, DATA, "erp consumers mes }", "erp }"],
  ];

  test.each(CLEARS)("%s %j: only that statement goes", async (element, fields, file, from, to) => {
    const result = await edit(field(element, fields), before);
    expect(result.files[file]).toBe(replaced(FILES[file] ?? "", [from, to]));
    expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([[file, 1]]);
  });

  test("the model loses the value; every statement of the field goes", async () => {
    const vendor = await edit(field("element:erp", { vendor: null }), before);
    expect(elementOf(vendor.linked, "element:erp").vendor).toBeUndefined();
    const sites = await edit(field("element:erp", { sites: [] }), before);
    expect(elementOf(sites.linked, "element:erp").sites ?? []).toEqual([]);
    const files = {
      ...FILES,
      [SYSTEMS]: replaced(SYSTEMS_TEXT, [
        '  tags "kritisch"',
        '  tags "kritisch", "alt"\n  tags "sap" // zweite Zeile',
      ]),
    };
    const linked = await link(files);
    const tags = await roundTrip(
      files,
      (workspace) => planned(workspace, field("element:erp", { tags: [] })),
      { linked },
    );
    expect(tags.files[SYSTEMS]).toBe(replaced(SYSTEMS_TEXT, ['  tags "kritisch"\n', ""]));
    expect(elementOf(tags.linked, "element:erp").tags ?? []).toEqual([]);
  });

  test("middleware null removes only the middleware line", async () => {
    const files = {
      ...FILES,
      [INTERFACES]: replaced(INTERFACES_TEXT, [
        "  protocol rest\n",
        "  middleware edi\n  protocol rest\n",
      ]),
    };
    const linked = await link(files);
    expect(elementOf(linked, "interface:auftrag").middleware).toBe("element:edi");
    const result = await roundTrip(
      files,
      (workspace) => planned(workspace, field("interface:auftrag", { middleware: null })),
      { linked },
    );
    expect(result.files[INTERFACES]).toBe(INTERFACES_TEXT);
    expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([
      [INTERFACES, 1],
    ]);
    expect(elementOf(result.linked, "interface:auftrag").middleware).toBeUndefined();
  });

  test("a field that is not there plans no edit", () => {
    for (const operation of [
      field("element:mes", { vendor: null }),
      field("element:mes", { sites: [] }),
      field("element:mes", { tags: [] }),
      field("interface:auftrag", { middleware: null }),
      field("interface:stueckliste", { trigger: null }),
      field("data:arbeitsplan", { key: null }),
    ]) {
      expect(
        planned(before, operation).files.flatMap(({ edits }) => edits),
        JSON.stringify(operation),
      ).toEqual([]);
    }
  });
});

describe("setProperty", () => {
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  const property = (
    element: SetProperty["element"],
    key: string,
    value: string | null,
  ): SetProperty => ({
    op: "setProperty",
    element,
    key,
    value,
  });

  test("replaces the value of the entry, or adds the entry to the first properties block", async () => {
    const cases: readonly [SetProperty, string, string][] = [
      [
        property("element:erp", "lifecycle", "retired"),
        '    lifecycle "active"',
        '    lifecycle "retired"',
      ],
      [
        property("element:erp", "contract_end", "2028-12-31"),
        '    lifecycle "active"\n',
        '    lifecycle "active"\n    contract_end "2028-12-31"\n',
      ],
      // A key that is no identifier, or a keyword, is quoted.
      [
        property("element:erp", "Vertrag Ende", "2028"),
        '    lifecycle "active"\n',
        '    lifecycle "active"\n    "Vertrag Ende" "2028"\n',
      ],
      [
        property("element:erp", "owner", "IT"),
        '    lifecycle "active"\n',
        '    lifecycle "active"\n    "owner" "IT"\n',
      ],
    ];
    for (const [operation, from, to] of cases) {
      const result = await edit(operation, before);
      expect(result.files[SYSTEMS], JSON.stringify(operation)).toBe(
        replaced(SYSTEMS_TEXT, [from, to]),
      );
    }
    const quoted = await edit(property("element:erp", "Vertrag Ende", "2028"), before);
    expect(elementOf(quoted.linked, "element:erp")).toMatchObject({
      properties: { lifecycle: "active", "Vertrag Ende": "2028" },
    });
  });

  test("a new properties block: multi-line in a multi-line block, else on the block's line", async () => {
    const interfaces: readonly [SetProperty, string, string][] = [
      [
        property("interface:auftrag", "lifecycle", "active"),
        "  owner it\n",
        '  owner it\n  properties {\n    lifecycle "active"\n  }\n',
      ],
      [
        property("interface:stueckliste", "lifecycle", "active"),
        'interface stueckliste plm -> erp "Stückliste"',
        'interface stueckliste plm -> erp "Stückliste" {\n  properties {\n    lifecycle "active"\n  }\n}',
      ],
    ];
    for (const [operation, from, to] of interfaces) {
      const result = await edit(operation, before);
      expect(result.files[INTERFACES], JSON.stringify(operation)).toBe(
        replaced(INTERFACES_TEXT, [from, to]),
      );
    }
    const systems: readonly [SetProperty, string, string][] = [
      [
        property("element:mes", "lifecycle", "active"),
        'system mes "MES" {}',
        'system mes "MES" { properties { lifecycle "active" } }',
      ],
      [
        property("element:plm", "lifecycle", "active"),
        'system plm "PLM" { category plm }',
        'system plm "PLM" { category plm properties { lifecycle "active" } }',
      ],
    ];
    for (const [operation, from, to] of systems) {
      const result = await edit(operation, before);
      expect(result.files[SYSTEMS], JSON.stringify(operation)).toBe(
        replaced(SYSTEMS_TEXT, [from, to]),
      );
    }
    const groups: readonly [SetProperty, string, string][] = [
      [
        property("data:material.dispo", "criticality", "hoch"),
        "{ leading erp consumers mes }",
        '{ leading erp consumers mes properties { criticality "hoch" } }',
      ],
      [
        property("data:arbeitsplan", "criticality", "hoch"),
        "  maintainedBy produktion\n",
        '  maintainedBy produktion\n  properties {\n    criticality "hoch"\n  }\n',
      ],
    ];
    for (const [operation, from, to] of groups) {
      const result = await edit(operation, before);
      expect(result.files[DATA], JSON.stringify(operation)).toBe(replaced(DATA_TEXT, [from, to]));
      expect(elementOf(result.linked, operation.element)).toMatchObject({
        properties: { criticality: "hoch" },
      });
    }
  });

  test("of a process: who answers for it, beside its review status; nothing else", async () => {
    const file = "departments/v/v.c4v";
    const text = [
      'department v "V" {',
      '  process p "P" {',
      '    properties { review_status "approved" } // abgestimmt am Montag',
      '    step a "A" { manual }',
      "  }",
      '  process q "Q" {}',
      "}",
      "",
    ].join("\n");
    const files = { [file]: text };
    const linked = await link(files);
    const set = async (operation: SetProperty) =>
      (await roundTrip(files, (workspace) => planned(workspace, operation), { linked })).files[
        file
      ];
    expect(await set(property("process:p", "business_owner", "Leitung V"))).toBe(
      text.replace('"approved" }', '"approved" business_owner "Leitung V" }'),
    );
    expect(await set(property("process:q", "business_owner", "Leitung V"))).toBe(
      text.replace('"Q" {}', '"Q" { properties { business_owner "Leitung V" } }'),
    );
    for (const key of ["review_status", "lifecycle"])
      expect(planOperation(linked, property("process:p", key, "approved"))).toMatchObject({
        reason: "wrong_kind",
      });
    expect(planOperation(linked, property("process:x", "business_owner", "V"))).toMatchObject({
      reason: "not_found",
    });
    // In the folder of another department, whose KeyUsers could change it by its path.
    const strange = await link({
      "departments/a/a.c4v": 'department a "A" {}\n',
      "departments/b/b.c4v": 'department a { process p "P" {} }\n',
    });
    expect(planOperation(strange, property("process:p", "business_owner", "A"))).toMatchObject({
      reason: "not_department_owned",
    });
  });

  test("the first entry with the key is the one the builder reads", async () => {
    const files = {
      ...FILES,
      [SYSTEMS]: replaced(SYSTEMS_TEXT, [
        "  properties {\n",
        '  properties { cost "1" }\n  properties {\n    cost "2"\n',
      ]),
    };
    const linked = await link(files);
    const result = await roundTrip(
      files,
      (workspace) => planned(workspace, property("element:erp", "cost", "3")),
      { linked },
    );
    expect(result.files[SYSTEMS]).toBe(
      replaced(SYSTEMS_TEXT, [
        "  properties {\n",
        '  properties { cost "3" }\n  properties {\n    cost "2"\n',
      ]),
    );
    expect(elementOf(result.linked, "element:erp")).toMatchObject({
      properties: { cost: "3", lifecycle: "active" },
    });
    expect(
      planned(before, property("element:erp", "lifecycle", "active")).files.flatMap(
        ({ edits }) => edits,
      ),
    ).toEqual([]);
  });

  test("refuses an unknown key, a key of another shape and a local object", () => {
    expect(planOperation(before, property("element:crm", "a", "b"))).toEqual({
      reason: "not_found",
      params: { element: "element:crm" },
    });
    expect(planOperation(before, property("data:einkauf.liste", "a", "b"))).toEqual({
      reason: "wrong_kind",
      params: { element: "data:einkauf.liste" },
    });
    // A module's shape, but a local system.
    expect(planOperation(before, property("element:einkauf.tabelle", "a", "b"))).toEqual({
      reason: "wrong_kind",
      params: { element: "element:einkauf.tabelle" },
    });
    expect(
      planOperation(before, property("role:it.admin" as SetProperty["element"], "a", "b")),
    ).toEqual({ reason: "wrong_kind", params: { element: "role:it.admin" } });
    expect(planOperation(before, property("org:vertrieb", "a", "b"))).toEqual({
      reason: "not_found",
      params: { element: "org:vertrieb" },
    });
  });

  test("null removes the entry, and a block it leaves empty", async () => {
    const block = await edit(property("element:erp", "lifecycle", null), before);
    expect(block.files[SYSTEMS]).toBe(
      replaced(SYSTEMS_TEXT, ['  properties {\n    lifecycle "active"\n  }\n', ""]),
    );
    expect(elementOf(block.linked, "element:erp").properties ?? {}).toEqual({});
    // An unknown key plans no edit.
    expect(
      planned(before, property("element:erp", "cost", null)).files.flatMap(({ edits }) => edits),
    ).toEqual([]);
    // Every entry with the key goes (the next one would become the builder's); other entries and
    // their block stay.
    const files = {
      ...FILES,
      [SYSTEMS]: replaced(SYSTEMS_TEXT, [
        "  properties {\n",
        '  properties { cost "1" }\n  properties {\n    cost "2"\n',
      ]),
    };
    const linked = await link(files);
    const entries = await roundTrip(
      files,
      (workspace) => planned(workspace, property("element:erp", "cost", null)),
      { linked },
    );
    expect(entries.files[SYSTEMS]).toBe(SYSTEMS_TEXT);
    expect(elementOf(entries.linked, "element:erp")).toMatchObject({
      properties: { lifecycle: "active" },
    });
    const oneLine = await roundTrip(
      files,
      (workspace) => planned(workspace, property("element:erp", "lifecycle", null)),
      { linked },
    );
    expect(oneLine.files[SYSTEMS]).toBe(
      replaced(SYSTEMS_TEXT, [
        '  properties {\n    lifecycle "active"\n  }\n',
        '  properties { cost "1" }\n  properties {\n    cost "2"\n  }\n',
      ]),
    );
  });
});

describe("setProperty on capabilities, modules and the org structure", () => {
  const CAPABILITIES = "catalog/capabilities.c4v";
  const CAPABILITIES_TEXT = [
    'capability vertrieb "Vertrieb" {',
    '  capability angebot "Angebot"',
    '  capability auftrag "Auftrag" { properties { criticality "hoch" } }',
    "}",
    "",
  ].join("\n");
  const MORE: Readonly<Record<string, string>> = { ...FILES, [CAPABILITIES]: CAPABILITIES_TEXT };
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(MORE);
    expect(before.diagnostics).toEqual([]);
  });

  const property = (
    element: SetProperty["element"],
    key: string,
    value: string | null,
  ): SetProperty => ({ op: "setProperty", element, key, value });

  function editMore(operation: SetProperty): Promise<RoundTrip> {
    return roundTrip(MORE, (workspace) => planned(workspace, operation), { linked: before });
  }

  // [operation, file, old text, new text]
  const CASES: readonly [SetProperty, string, string, string][] = [
    [
      property("capability:auftrag", "criticality", "mittel"),
      CAPABILITIES,
      'criticality "hoch"',
      'criticality "mittel"',
    ],
    [
      property("capability:auftrag", "criticality", null),
      CAPABILITIES,
      ' properties { criticality "hoch" }',
      "",
    ],
    [
      property("capability:angebot", "criticality", "mittel"),
      CAPABILITIES,
      '  capability angebot "Angebot"\n',
      '  capability angebot "Angebot" {\n    properties {\n      criticality "mittel"\n    }\n  }\n',
    ],
    [
      property("element:erp.pps", "lifecycle", "active"),
      SYSTEMS,
      '  module pps "PPS"\n',
      '  module pps "PPS" {\n    properties {\n      lifecycle "active"\n    }\n  }\n',
    ],
    [
      property("org:werk_a", "cost_center", "4711"),
      ORGANIZATION,
      '  site werk_a "Werk A"\n',
      '  site werk_a "Werk A" {\n    properties {\n      cost_center "4711"\n    }\n  }\n',
    ],
    [
      property("org:muster", "lifecycle", "active"),
      ORGANIZATION,
      // The company's statements come before its sites.
      'company muster "Muster" {\n',
      'company muster "Muster" {\n  properties {\n    lifecycle "active"\n  }\n',
    ],
    [
      property("org:it", "cost_center", "4711"),
      IT,
      'department it "IT" {}',
      'department it "IT" { properties { cost_center "4711" } }',
    ],
  ];

  test.each(CASES)("%j: only that entry changes", async (operation, file, from, to) => {
    const result = await editMore(operation);
    expect(result.files[file]).toBe(replaced(MORE[file] ?? "", [from, to]));
    const properties = elementOf(result.linked, operation.element).properties ?? {};
    expect(properties).toEqual(
      operation.value === null ? {} : expect.objectContaining({ [operation.key]: operation.value }),
    );
  });
  test("setElementField renames a capability: the display name only, nested ones too", async () => {
    const renamed = await roundTrip(
      MORE,
      (workspace) => planned(workspace, field("capability:angebot", { name: "Angebote & Preise" })),
      { linked: before },
    );
    expect(renamed.files[CAPABILITIES]).toBe(
      replaced(CAPABILITIES_TEXT, [
        '  capability angebot "Angebot"',
        '  capability angebot "Angebote & Preise"',
      ]),
    );
    expect(elementOf(renamed.linked, "capability:angebot")).toMatchObject({
      kind: "capability",
      name: "Angebote & Preise",
      parent: "capability:vertrieb",
    });
    const same = planned(before, field("capability:vertrieb", { name: "Vertrieb" }));
    expect(same.files.flatMap(({ edits }) => edits)).toEqual([]);
    // A capability takes the name only; its other fields have their own operations.
    expect(planOperation(before, field("capability:vertrieb", { description: "x" }))).toEqual({
      reason: "wrong_kind",
      params: { element: "capability:vertrieb", field: "description" },
    });
    expect(planOperation(before, field("capability:fehlt", { name: "x" }))).toEqual({
      reason: "not_found",
      params: { element: "capability:fehlt" },
    });
  });
});
