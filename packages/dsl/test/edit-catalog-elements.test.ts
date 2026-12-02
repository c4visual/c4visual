import { readdirSync, readFileSync } from "node:fs";
import {
  type AddInterface,
  type AddSystem,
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

// `addSystem` and `addInterface` (ADR-0032): the import's catalog declarations, in
// the catalog file `promoteLocal` would choose, beside their id neighbour of the same keyword
// (at the end of a file without one), through the round-trip harness. Neither is
// idempotent (a second plan refuses the taken id).

const SYSTEMS = "catalog/systems.c4v";
const INTERFACES = "catalog/interfaces.c4v";
const ORGANIZATION = "catalog/organization.c4v";
const DATA = "catalog/data.c4v";
const IT = "departments/it/it.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: [
    "// Systeme der IT.",
    'system erp "ERP" {',
    '  module pps "PPS"',
    "}",
    "",
    'system crm "CRM" {} // Vertrieb',
    "",
  ].join("\n"),
  [INTERFACES]: ['interface erp_crm erp -> crm "Kunden" {', "  carries material", "}", ""].join(
    "\n",
  ),
  [ORGANIZATION]: [
    'company muster "Muster" {',
    '  site werk_a "Werk A"',
    '  site werk_b "Werk B"',
    "}",
    'actor kunde "Kunde"',
    "",
  ].join("\n"),
  [DATA]: [
    'masterData material "Material" {',
    "  leading erp",
    '  group dispo "Disposition" { leading erp }',
    "}",
    "",
  ].join("\n"),
  [IT]: 'department it "IT" {}\n',
  [EINKAUF]: [
    'department einkauf "Einkauf" {',
    '  local system tabelle "Tabelle.xlsx" {}',
    "}",
    "",
  ].join("\n"),
};

const addSystem = (fields: Partial<AddSystem> = {}): AddSystem => ({
  op: "addSystem",
  name: "MES",
  ...fields,
});

const addInterface = (fields: Partial<AddInterface> = {}): AddInterface => ({
  op: "addInterface",
  name: "Fertigungsaufträge",
  source: "element:erp",
  target: "element:crm",
  ...fields,
});

/** Plans the operation on the files and runs it through `roundTrip` (not idempotent). */
async function edit(
  files: Readonly<Record<string, string>>,
  operation: AddSystem | AddInterface,
  linked?: LinkedWorkspace,
): Promise<RoundTrip> {
  return roundTrip(files, (workspace) => planned(workspace, operation), {
    idempotent: false,
    ...(linked === undefined ? {} : { linked }),
  });
}

function planned(linked: LinkedWorkspace, operation: AddSystem | AddInterface): WorkspaceEdit {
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

describe("addSystem", () => {
  // The fixture is linked once for these cases.
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  test("adds the system with every field to the systems file, in the example's order, after its id neighbour", async () => {
    const result = await edit(
      FILES,
      addSystem({
        id: "mes",
        description: "Feinplanung und BDE",
        category: "mes",
        vendor: "Beispiel MES GmbH",
        owner: "org:it",
        level: 3,
        sites: ["org:werk_a", "org:werk_b", "org:werk_a"],
        tags: ["geschäftskritisch", 'Werk "Nord"', "geschäftskritisch"],
        url: "https://mes.muster.example",
      }),
      before,
    );
    expect(result.files[SYSTEMS]).toBe(
      [
        "// Systeme der IT.",
        'system erp "ERP" {',
        '  module pps "PPS"',
        "}",
        "",
        // After `erp`, the greatest smaller id; the file's own order (erp, crm) stays.
        'system mes "MES" {',
        '  description "Feinplanung und BDE"',
        "  category mes",
        '  vendor "Beispiel MES GmbH"',
        "  owner it",
        "  level 3",
        "  sites werk_a, werk_b",
        '  tags "geschäftskritisch", "Werk \\"Nord\\""',
        '  url "https://mes.muster.example"',
        "}",
        "",
        'system crm "CRM" {} // Vertrieb',
        "",
      ].join("\n"),
    );
    // One insertion in one file: the other files stay as they are (the harness checks the rest).
    expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([
      [SYSTEMS, 1],
    ]);
    expect(result.edit.creates).toEqual([]);
    expect(elementOf(result.linked, "element:mes")).toMatchObject({
      kind: "system",
      name: "MES",
      description: "Feinplanung und BDE",
      category: "mes",
      vendor: "Beispiel MES GmbH",
      owner: "org:it",
      level: 3,
      sites: ["org:werk_a", "org:werk_b"],
      tags: ["geschäftskritisch", 'Werk "Nord"'],
      url: "https://mes.muster.example",
      external: false,
      provenance: { file: SYSTEMS },
    });
    expect(result.linked.diagnostics).toEqual([]);
  });

  test("a system without fields is {}; external opens the block; the id comes from the name", async () => {
    const empty = await edit(FILES, addSystem({ name: "Lagerverwaltung (LVS)" }), before);
    expect(empty.files[SYSTEMS]).toContain(
      '}\n\nsystem lagerverwaltung_lvs "Lagerverwaltung (LVS)" {}\n\nsystem crm "CRM" {} // Vertrieb\n',
    );
    expect(elementOf(empty.linked, "element:lagerverwaltung_lvs")).toMatchObject({
      kind: "system",
      level: 4,
      external: false,
    });

    const portal = await edit(
      FILES,
      addSystem({
        name: "Speditionsportal",
        description: "Portal des Spediteurs\nfür Versandaufträge",
        external: true,
        category: "logistics",
      }),
      before,
    );
    expect(portal.files[SYSTEMS]).toContain(
      [
        'system speditionsportal "Speditionsportal" {',
        '  description """',
        "    Portal des Spediteurs",
        "    für Versandaufträge",
        '    """',
        "  external",
        "  category logistics",
        "}",
      ].join("\n"),
    );
    expect(elementOf(portal.linked, "element:speditionsportal")).toMatchObject({
      description: "Portal des Spediteurs\nfür Versandaufträge",
      external: true,
      category: "logistics",
    });

    // `external: false` and empty lists write nothing.
    const internal = await edit(
      FILES,
      addSystem({ id: "bi", external: false, sites: [], tags: [] }),
      before,
    );
    // No smaller id: before `crm`, the smallest one.
    expect(internal.files[SYSTEMS]).toMatch(
      /\n\}\n\nsystem bi "MES" \{\}\n\nsystem crm "CRM" \{\} \/\/ Vertrieb\n$/,
    );
  });

  test("a name like an existing id gets the next free suggestion", async () => {
    const result = await edit(FILES, addSystem({ name: "ERP" }), before);
    expect(result.files[SYSTEMS]).toContain('}\n\nsystem erp_2 "ERP" {}\n\nsystem crm "CRM" {}');
  });

  test("the catalog file is the one with the most systems, ties by path, else a new systems file", async () => {
    const files = {
      ...FILES,
      "catalog/b.c4v": 'system b1 "B1" {}\nsystem b2 "B2" {}\n',
      "catalog/a.c4v": 'system a1 "A1" {}\nsystem a2 "A2" {}\n',
    };
    // systems.c4v has two systems too; a.c4v is the first of the three by path.
    const result = await edit(files, addSystem({ id: "mes" }));
    expect(result.edit.files.map(({ file }) => file)).toEqual(["catalog/a.c4v"]);
    expect(result.files["catalog/a.c4v"]).toBe(
      'system a1 "A1" {}\nsystem a2 "A2" {}\n\nsystem mes "MES" {}\n',
    );

    // A department's local systems do not count; without a catalog system the default file is
    // created, with the default indentation.
    const { [SYSTEMS]: _, ...withoutSystems } = FILES;
    const created = await edit(
      { ...withoutSystems, [INTERFACES]: 'interface x kunde -> kunde "X"\n' },
      addSystem({ id: "mes", category: "mes", owner: "org:it" }),
    );
    expect(created.edit.files).toEqual([]);
    expect(created.edit.creates).toEqual([
      { file: SYSTEMS, text: 'system mes "MES" {\n  category mes\n  owner it\n}\n' },
    ]);
    expect(elementOf(created.linked, "element:mes")).toMatchObject({ owner: "org:it" });
  });

  test("a file names the catalog file, existing or new", async () => {
    // The organization file has no systems; with `file` the system goes there all the same.
    const chosen = await edit(FILES, addSystem({ id: "mes", file: ORGANIZATION }), before);
    expect(chosen.edit.files.map(({ file }) => file)).toEqual([ORGANIZATION]);
    expect(chosen.files[ORGANIZATION]).toMatch(/\nactor kunde "Kunde"\n\nsystem mes "MES" \{\}\n$/);
    expect(chosen.files[SYSTEMS]).toBe(FILES[SYSTEMS]);

    // A site's own file, created; references resolve from the top level as without `file`.
    const site = "catalog/werk-a/systems.c4v";
    const created = await edit(
      FILES,
      addSystem({ id: "mes", file: site, owner: "org:it", sites: ["org:werk_a"] }),
      before,
    );
    expect(created.edit.files).toEqual([]);
    expect(created.edit.creates).toEqual([
      { file: site, text: 'system mes "MES" {\n  owner it\n  sites werk_a\n}\n' },
    ]);
    expect(elementOf(created.linked, "element:mes")).toMatchObject({ owner: "org:it" });
  });

  test("refuses a file that is no catalog .c4v file, as promoteLocal does", () => {
    for (const file of [EINKAUF, "catalog/systems.bpmn", "catalog/../systems.c4v", "systems.c4v"]) {
      expect(planOperation(before, addSystem({ id: "mes", file })), file).toEqual({
        reason: "not_found",
        params: { file },
      });
    }
  });

  test("keeps the file's line breaks and indentation, and a missing final line break", async () => {
    const files = { ...FILES, [SYSTEMS]: 'system erp "ERP" {\r\n\tmodule pps "PPS"\r\n}' };
    const result = await edit(files, addSystem({ id: "mes", category: "mes", level: 3 }));
    expect(result.files[SYSTEMS]).toBe(
      'system erp "ERP" {\r\n\tmodule pps "PPS"\r\n}\r\n\r\nsystem mes "MES" {\r\n\tcategory mes\r\n\tlevel 3\r\n}',
    );
  });

  test("refuses taken, reserved and malformed ids with a free suggestion", () => {
    expect(planOperation(before, addSystem({ id: "erp" }))).toEqual({
      reason: "id_taken",
      params: { id: "erp", element: "element:erp", suggestion: "erp_2" },
    });
    // A department id is taken for a top-level element (C4V-ID-003), and so is an actor's.
    expect(planOperation(before, addSystem({ id: "einkauf" }))).toEqual({
      reason: "id_taken",
      params: { id: "einkauf", element: "org:einkauf", suggestion: "einkauf_2" },
    });
    expect(planOperation(before, addSystem({ id: "kunde" }))).toMatchObject({
      reason: "id_taken",
      params: { element: "element:kunde" },
    });
    expect(planOperation(before, addSystem({ id: "system" }))).toEqual({
      reason: "invalid_id",
      params: { id: "system", suggestion: "system_2" },
    });
    expect(planOperation(before, addSystem({ id: "3d-druck" }))).toMatchObject({
      reason: "invalid_id",
      params: { id: "3d-druck" },
    });
    // A department's local id is free: the local stays department-scoped (spec §4).
    expect(isEditFailure(planOperation(before, addSystem({ id: "tabelle" })))).toBe(false);
  });

  test("refuses an owner, a site, a category or a level of the wrong kind", () => {
    const refusals: [Partial<AddSystem>, unknown][] = [
      [{ owner: "org:vertrieb" }, { reason: "not_found", params: { element: "org:vertrieb" } }],
      [{ owner: "org:werk_a" }, { reason: "wrong_kind", params: { element: "org:werk_a" } }],
      [
        { sites: ["org:werk_a", "org:it"] },
        { reason: "wrong_kind", params: { element: "org:it" } },
      ],
      [{ category: "system" }, { reason: "wrong_kind", params: { category: "system" } }],
      [{ level: 7 as AddSystem["level"] }, { reason: "wrong_kind", params: { level: 7 } }],
    ];
    for (const [fields, refusal] of refusals) {
      expect(
        planOperation(before, addSystem({ id: "mes", ...fields })),
        JSON.stringify(fields),
      ).toEqual(refusal);
    }
  });
});

describe("addInterface", () => {
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  test("appends the interface with every field to the interfaces file, in the example's order", async () => {
    const result = await edit(
      FILES,
      addInterface({
        id: "pps_kunde",
        name: "Lieferavis",
        source: "element:erp.pps",
        target: "element:kunde",
        bidirectional: true,
        description: "Avis an den Kunden",
        middleware: "element:crm",
        protocol: "as2",
        format: "edifact",
        trigger: { kind: "schedule", schedule: "nächtlich" },
        carries: ["data:material.dispo", "data:material", "data:material.dispo"],
        owner: "org:it",
      }),
      before,
    );
    expect(result.files[INTERFACES]).toBe(
      [
        'interface erp_crm erp -> crm "Kunden" {',
        "  carries material",
        "}",
        "",
        'interface pps_kunde erp.pps <-> kunde "Lieferavis" {',
        '  description "Avis an den Kunden"',
        "  middleware crm",
        "  protocol as2",
        "  format edifact",
        '  trigger schedule "nächtlich"',
        "  carries material.dispo, material",
        "  owner it",
        "}",
        "",
      ].join("\n"),
    );
    expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([
      [INTERFACES, 1],
    ]);
    expect(elementOf(result.linked, "interface:pps_kunde")).toMatchObject({
      kind: "interface",
      name: "Lieferavis",
      description: "Avis an den Kunden",
      source: "element:erp.pps",
      target: "element:kunde",
      bidirectional: true,
      middleware: "element:crm",
      protocol: "as2",
      format: "edifact",
      trigger: { kind: "schedule", schedule: "nächtlich" },
      carries: ["data:material.dispo", "data:material"],
      owner: "org:it",
      provenance: { file: INTERFACES },
    });
    expect(result.linked.diagnostics).toEqual([]);
  });

  test("brace-less without fields, -> by default, with the id from the name", async () => {
    const result = await edit(FILES, addInterface({ trigger: { kind: "event" } }), before);
    expect(result.files[INTERFACES]).toMatch(
      /\n\ninterface fertigungsauftraege erp -> crm "Fertigungsaufträge" \{\n {2}trigger event\n\}\n$/,
    );
    const bare = await edit(FILES, addInterface({ id: "erp_crm_2" }), before);
    expect(bare.files[INTERFACES]).toMatch(
      /\n\ninterface erp_crm_2 erp -> crm "Fertigungsaufträge"\n$/,
    );
    expect(elementOf(bare.linked, "interface:erp_crm_2")).toMatchObject({
      source: "element:erp",
      target: "element:crm",
      bidirectional: false,
      carries: [],
    });
  });

  test("references a system an addSystem declared before it", async () => {
    const system = await edit(FILES, addSystem({ id: "mes", owner: "org:it" }), before);
    const result = await edit(
      system.files,
      addInterface({ id: "erp_mes", source: "element:erp", target: "element:mes" }),
      system.linked,
    );
    expect(result.files[INTERFACES]).toContain('interface erp_mes erp -> mes "Fertigungsaufträge"');
    expect(elementOf(result.linked, "interface:erp_mes")).toMatchObject({
      target: "element:mes",
    });
  });

  test("goes to the catalog file with the most interfaces, else creates the interfaces file", async () => {
    const files = {
      ...FILES,
      "catalog/ot.c4v": 'interface a erp -> crm "A"\ninterface b crm -> erp "B"\n',
    };
    const result = await edit(files, addInterface({ id: "c" }));
    expect(result.edit.files.map(({ file }) => file)).toEqual(["catalog/ot.c4v"]);

    const { [INTERFACES]: _, ...withoutInterfaces } = FILES;
    const created = await edit(withoutInterfaces, addInterface({ id: "c", protocol: "rest" }));
    expect(created.edit.creates).toEqual([
      {
        file: INTERFACES,
        text: 'interface c erp -> crm "Fertigungsaufträge" {\n  protocol rest\n}\n',
      },
    ]);
  });

  test("a file names the catalog file; one that is no catalog .c4v file is refused", async () => {
    const result = await edit(FILES, addInterface({ id: "c", file: SYSTEMS }), before);
    expect(result.edit.files.map(({ file }) => file)).toEqual([SYSTEMS]);
    expect(result.files[SYSTEMS]).toMatch(/\n\ninterface c erp -> crm "Fertigungsaufträge"\n$/);
    expect(result.files[INTERFACES]).toBe(FILES[INTERFACES]);
    expect(elementOf(result.linked, "interface:c")).toMatchObject({ source: "element:erp" });

    expect(planOperation(before, addInterface({ id: "c", file: IT }))).toEqual({
      reason: "not_found",
      params: { file: IT },
    });
  });

  test("refuses a department's elements: the catalog must not depend on them", () => {
    for (const fields of [
      { target: "element:einkauf.tabelle" },
      { middleware: "element:einkauf.tabelle" },
    ] as const) {
      expect(planOperation(before, addInterface({ id: "x", ...fields }))).toEqual({
        reason: "depends_on_local",
        params: { element: "interface:x", local: "element:einkauf.tabelle" },
      });
    }
  });

  test("refuses unknown and wrong-kind references, taken ids and values that are no value", () => {
    const refusals: [Partial<AddInterface>, unknown][] = [
      [{ source: "element:mes" }, { reason: "not_found", params: { element: "element:mes" } }],
      [
        { target: "element:werk_a" },
        { reason: "not_found", params: { element: "element:werk_a" } },
      ],
      [
        { middleware: "element:kunde" },
        { reason: "wrong_kind", params: { element: "element:kunde" } },
      ],
      [{ carries: ["data:kunde"] }, { reason: "not_found", params: { element: "data:kunde" } }],
      [{ owner: "org:werk_a" }, { reason: "wrong_kind", params: { element: "org:werk_a" } }],
      [{ protocol: "interface" }, { reason: "wrong_kind", params: { protocol: "interface" } }],
      [
        { id: "erp_crm" },
        {
          reason: "id_taken",
          params: { id: "erp_crm", element: "interface:erp_crm", suggestion: "erp_crm_2" },
        },
      ],
    ];
    for (const [fields, refusal] of refusals) {
      expect(
        planOperation(before, addInterface({ id: "x", ...fields })),
        JSON.stringify(fields),
      ).toEqual(refusal);
    }
    // A system id is free for an interface: the namespaces are separate (spec §4).
    expect(isEditFailure(planOperation(before, addInterface({ id: "erp" })))).toBe(false);
  });
});

// a new declaration goes beside its id neighbour of the same keyword (the department
// rule at the file's top level), not to the end of the file.
describe("placement in id order", () => {
  const CATALOG = "catalog/landscape.c4v";
  const LANDSCAPE = [
    "// Landschaft der IT.",
    "",
    "// Kernsysteme",
    'system erp "ERP" {',
    '  module pps "PPS"',
    "}",
    "",
    "// Vertrieb",
    'system crm "CRM" {} // führend für Kontakte',
    "",
    'system wms "LVS" {}',
    "",
    'actor spediteur "Spediteur"',
    "",
    'interface erp_wms erp -> wms "Lageraufträge"',
    'interface crm_erp crm -> erp "Kunden" {',
    "  protocol rest",
    "}",
    'interface wms_erp wms -> erp "Warenbewegungen"',
    "",
  ].join("\n");
  const files = { ...FILES, [SYSTEMS]: 'actor lieferant "Lieferant"\n', [CATALOG]: LANDSCAPE };
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(files);
  });
  const systemsOf = (result: RoundTrip) => declarationIds(result.files[CATALOG] ?? "", "system");
  const interfacesOf = (result: RoundTrip) =>
    declarationIds(result.files[CATALOG] ?? "", "interface");

  test("a system follows the greatest smaller id, below its trailing comment", async () => {
    const result = await edit(files, addSystem({ id: "dms" }), before);
    expect(result.files[CATALOG]).toBe(
      LANDSCAPE.replace(
        'system crm "CRM" {} // führend für Kontakte\n',
        'system crm "CRM" {} // führend für Kontakte\n\nsystem dms "MES" {}\n',
      ),
    );
    // The neighbour is chosen by id, not by position: `mes` follows `erp`, in front of `crm`.
    const mes = await edit(files, addSystem({ id: "mes" }), before);
    expect(mes.files[CATALOG]).toBe(
      LANDSCAPE.replace("}\n\n// Vertrieb", '}\n\nsystem mes "MES" {}\n\n// Vertrieb'),
    );
    expect(systemsOf(mes)).toEqual(["erp", "mes", "crm", "wms"]);
  });

  test("a system with no smaller id goes before the smallest one, above its comments", async () => {
    const result = await edit(files, addSystem({ id: "bi" }), before);
    expect(result.files[CATALOG]).toBe(
      LANDSCAPE.replace("// Vertrieb\n", 'system bi "MES" {}\n\n// Vertrieb\n'),
    );
    expect(systemsOf(result)).toEqual(["erp", "bi", "crm", "wms"]);
  });

  test("the last system by id is followed by the file's other declarations", async () => {
    const result = await edit(files, addSystem({ id: "zeiterfassung", level: 3 }), before);
    expect(result.files[CATALOG]).toBe(
      LANDSCAPE.replace(
        'system wms "LVS" {}\n',
        'system wms "LVS" {}\n\nsystem zeiterfassung "MES" {\n  level 3\n}\n',
      ),
    );
  });

  test("an interface is placed among the interfaces, with a blank line to each side", async () => {
    // Lines written without blank lines between them: the new declaration brings its own.
    const middle = await edit(files, addInterface({ id: "edi_erp", protocol: "rest" }), before);
    expect(middle.files[CATALOG]).toBe(
      LANDSCAPE.replace(
        "}\ninterface wms_erp",
        [
          "}",
          "",
          'interface edi_erp erp -> crm "Fertigungsaufträge" {',
          "  protocol rest",
          "}",
          "",
          "interface wms_erp",
        ].join("\n"),
      ),
    );
    expect(interfacesOf(middle)).toEqual(["erp_wms", "crm_erp", "edi_erp", "wms_erp"]);

    // No smaller id: before `crm_erp`, the smallest one, wherever it stands.
    const first = await edit(files, addInterface({ id: "a_b" }), before);
    expect(first.files[CATALOG]).toBe(
      LANDSCAPE.replace(
        '"Lageraufträge"\ninterface crm_erp',
        '"Lageraufträge"\n\ninterface a_b erp -> crm "Fertigungsaufträge"\n\ninterface crm_erp',
      ),
    );
    expect(interfacesOf(first)).toEqual(["erp_wms", "a_b", "crm_erp", "wms_erp"]);

    const last = await edit(files, addInterface({ id: "x_y" }), before);
    expect(last.files[CATALOG]).toBe(
      `${LANDSCAPE}\ninterface x_y erp -> crm "Fertigungsaufträge"\n`,
    );
  });

  test("two additions in a row keep id order; each is one insertion", async () => {
    const one = await edit(files, addSystem({ id: "mes" }), before);
    const two = await edit(one.files, addSystem({ id: "lims" }), one.linked);
    expect(systemsOf(two)).toEqual(["erp", "lims", "mes", "crm", "wms"]);
    for (const result of [one, two]) {
      expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([
        [CATALOG, 1],
      ]);
    }
  });

  test("a file without a declaration of the keyword still gets it at its end", async () => {
    // `file` names the systems file, which declares an actor only.
    const result = await edit(files, addSystem({ id: "mes", file: SYSTEMS }), before);
    expect(result.files[SYSTEMS]).toBe('actor lieferant "Lieferant"\n\nsystem mes "MES" {}\n');
    const data = await edit(files, addInterface({ id: "a_b", file: DATA }), before);
    expect(data.files[DATA]).toBe(
      `${FILES[DATA]}\ninterface a_b erp -> crm "Fertigungsaufträge"\n`,
    );
  });

  test("keeps CRLF, a neighbour on the same line and a missing final line break", async () => {
    const crlf = { ...FILES, [SYSTEMS]: 'system erp "ERP" {}\r\n\r\nsystem wms "LVS" {}' };
    const between = await edit(crlf, addSystem({ id: "mes" }));
    expect(between.files[SYSTEMS]).toBe(
      'system erp "ERP" {}\r\n\r\nsystem mes "MES" {}\r\n\r\nsystem wms "LVS" {}',
    );
    const end = await edit(crlf, addSystem({ id: "zeit" }));
    expect(end.files[SYSTEMS]).toBe(
      'system erp "ERP" {}\r\n\r\nsystem wms "LVS" {}\r\n\r\nsystem zeit "MES" {}',
    );
    const start = await edit(crlf, addSystem({ id: "bi" }));
    expect(start.files[SYSTEMS]).toBe(
      'system bi "MES" {}\r\n\r\nsystem erp "ERP" {}\r\n\r\nsystem wms "LVS" {}',
    );

    const oneLine = { ...FILES, [SYSTEMS]: 'system erp "ERP" {} system wms "LVS" {}\n' };
    const split = await edit(oneLine, addSystem({ id: "mes" }));
    expect(split.files[SYSTEMS]).toBe(
      'system erp "ERP" {}\n\nsystem mes "MES" {}\n\nsystem wms "LVS" {}\n',
    );
    const front = await edit(
      { ...FILES, [SYSTEMS]: 'actor a "A" system erp "ERP" {}\n' },
      addSystem({ id: "bi" }),
    );
    expect(front.files[SYSTEMS]).toBe('actor a "A"\n\nsystem bi "MES" {}\n\nsystem erp "ERP" {}\n');
  });
});

/** The ids of the top-level `keyword` declarations of a file's text, in source order. */
function declarationIds(text: string, keyword: "system" | "interface"): string[] {
  return [...text.matchAll(new RegExp(`^${keyword} (\\w+)`, "gm"))].map((match) => match[1] ?? "");
}

describe("examples/muster-fertigung", () => {
  const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
  const sources: Record<string, string> = Object.fromEntries(
    readdirSync(workspace, { recursive: true, encoding: "utf8" })
      .map((path) => path.replaceAll("\\", "/"))
      .filter((path) => path.endsWith(".c4v"))
      .sort()
      .map((path) => [path, readFileSync(new URL(path, workspace), "utf8")]),
  );

  // The example is linked once, a system added and an interface to it, in `beforeAll`.
  let before: LinkedWorkspace;
  let system: RoundTrip;
  let added: RoundTrip;
  beforeAll(async () => {
    before = await linkWorkspace(Object.entries(sources));
    system = await edit(
      sources,
      addSystem({
        id: "qms",
        name: "Qualitätsmanagement",
        category: "qms",
        vendor: "Beispiel QMS AG",
        owner: "org:produktion",
        sites: ["org:werk_a"],
      }),
      before,
    );
    added = await edit(
      system.files,
      addInterface({
        id: "mes_qms",
        name: "Prüfergebnisse",
        source: "element:mes",
        target: "element:qms",
        protocol: "rest",
        format: "json",
        trigger: { kind: "event" },
        carries: ["data:rueckmeldung"],
        owner: "org:it",
      }),
      system.linked,
    );
  });

  test("lands in catalog/systems.c4v and catalog/interfaces.c4v, the files with the most of each", () => {
    expect(system.edit.files.map(({ file }) => file)).toEqual([SYSTEMS]);
    expect(added.edit.files.map(({ file }) => file)).toEqual([INTERFACES]);
  });

  test("each lands after its id neighbour, as one insertion that moves no other line", () => {
    // The example's files are in the authors' order, not by id: `qms` follows `plm` (the
    // greatest smaller system id, before `cad`), `mes_qms` follows `mes_erp_rm` (before `erp_wms`).
    const qms = [
      'system qms "Qualitätsmanagement" {',
      "  category qms",
      '  vendor "Beispiel QMS AG"',
      "  owner produktion",
      "  sites werk_a",
      "}",
    ].join("\n");
    const systems = added.files[SYSTEMS] ?? "";
    expect(systems.replace(`${qms}\n\n`, "")).toBe(sources[SYSTEMS]);
    expect(declarationIds(systems, "system").join(" ")).toBe(
      "erp crm plm qms cad mes wms dms edi webshop speditionsportal",
    );

    const interfaces = added.files[INTERFACES] ?? "";
    const ids = declarationIds(sources[INTERFACES] ?? "", "interface");
    const at = ids.indexOf("mes_erp_rm") + 1;
    expect(ids[at]).toBe("erp_wms");
    expect(declarationIds(interfaces, "interface")).toEqual([
      ...ids.slice(0, at),
      "mes_qms",
      ...ids.slice(at),
    ]);
    const [insertion, ...more] = added.edit.files[0]?.edits ?? [];
    expect(more).toEqual([]);
    expect(insertion?.range.start).toEqual(insertion?.range.end);
    expect(interfaces.replace(insertion?.newText ?? "", "")).toBe(sources[INTERFACES]);
  });

  test("two imports planned from one base insert at different places, unless they share a gap", () => {
    // Appended, each of these pairs would hit the file's end and conflict on refresh. In id
    // order `bi` (before `cad`) and `zeiterfassung` (after `wms`) are apart, with
    // unchanged declarations between them; `zeiterfassung` and `zollsoftware` still share a gap.
    const line = (id: string) =>
      planned(before, addSystem({ id })).files[0]?.edits[0]?.range.start.line ?? -1;
    const text = sources[SYSTEMS] ?? "";
    const lineOf = (declaration: string) =>
      text.slice(0, text.indexOf(declaration)).split("\n").length;
    expect(line("bi")).toBeLessThan(lineOf('system cad "CAD"'));
    expect(line("zeiterfassung")).toBeGreaterThan(lineOf('system wms "'));
    expect(line("zeiterfassung")).toBeLessThan(lineOf('system dms "DMS"'));
    expect(line("zollsoftware")).toBe(line("zeiterfassung"));
  });

  test("compiles with both elements and their fields, and no new error", () => {
    expect(elementOf(added.linked, "element:qms")).toMatchObject({
      kind: "system",
      category: "qms",
      vendor: "Beispiel QMS AG",
      owner: "org:produktion",
      sites: ["org:werk_a"],
    });
    expect(elementOf(added.linked, "interface:mes_qms")).toMatchObject({
      source: "element:mes",
      target: "element:qms",
      carries: ["data:rueckmeldung"],
    });
    const delta = diagnosticsDelta(findings(before), findings(added.linked));
    expect(introducesErrors(delta)).toBe(false);
    expect(delta.resolved).toEqual([]);
  });
});
