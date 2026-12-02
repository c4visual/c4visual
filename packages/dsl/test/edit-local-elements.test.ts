import { readdirSync, readFileSync } from "node:fs";
import type { EditOperation, ElementKey } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  buildPartialModels,
  createWorkspaceEdit,
  isEditFailure,
  type LinkedWorkspace,
  linkWorkspace,
  planOperation,
} from "../src/index.js";
import { roundTrip, type SyncPlan } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

// `addLocalSystem` and `addLocalInterface` (ADR-0022): shadow IT and data flows of a
// department become `local` declarations in its files, through the round-trip harness. Neither is
// idempotent (a second plan declares a second element, or refuses a taken id).

/** A plan of one or more operations, each planned on its own; throws on a failure. */
function planned(...operations: EditOperation[]): SyncPlan {
  return (linked) => {
    const plans = operations.map((operation) => {
      const result = planOperation(linked, operation);
      if (isEditFailure(result)) {
        throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
      }
      return result;
    });
    return createWorkspaceEdit({ files: plans.flatMap((plan) => plan.files) });
  };
}

const SYSTEMS = "catalog/systems.c4v";
const DATA = "catalog/data.c4v";
const INTERFACES = "catalog/interfaces.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const ROLLEN = "departments/einkauf/rollen.c4v";

/** A catalog and a department split over two files (spec §3). */
const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: [
    'system erp "ERP" {',
    '  module einkauf "Einkauf"',
    '  container app "App" {',
    '    component api "API"',
    "  }",
    "}",
    'system dms "DMS" {}',
    'system crm "CRM" {}',
    'actor lieferant "Lieferant"',
    'zone halle "Halle" {}',
    'asset cnc "CNC" { zone halle }',
    "",
  ].join("\n"),
  [DATA]: [
    'masterData material "Material" {',
    '  group dispo "Disposition" { leading erp }',
    "}",
    'transactionData bestellung "Bestellung" { origin erp }',
    "",
  ].join("\n"),
  [INTERFACES]: 'interface erp_crm erp -> crm "Kunden" { carries material }\n',
  [EINKAUF]: [
    'department einkauf "Einkauf" {',
    '  description "Einkauf beider Werke"',
    "",
    "  // Schatten-IT",
    '  local system tabelle "Tabelle.xlsx" {',
    "    category spreadsheet",
    "  }",
    "",
    '  process p2p "Procure-to-Pay" {',
    '    step bestellen "Bestellen" {',
    "      system erp.einkauf",
    "      role einkaeufer",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n"),
  [ROLLEN]: [
    "department einkauf {",
    '  role einkaeufer "Einkäufer/in" {',
    "    count 6",
    "    uses erp.einkauf, dms",
    "  }",
    '  role disponent "Disponent/in"',
    "",
    '  uses dms "Verträge ablegen"',
    "}",
    "",
  ].join("\n"),
};

/** Runs the operations through `roundTrip` and returns the files and the linked result. */
async function edit(files: Readonly<Record<string, string>>, ...operations: EditOperation[]) {
  return roundTrip(files, planned(...operations), { idempotent: false });
}

/** Plans on the linked files and returns the result (plan or failure). */
async function plan(files: Readonly<Record<string, string>>, operation: EditOperation) {
  return planOperation(await link(files), operation);
}

/** The model element with `key`, built from the linked files. */
function elementOf(linked: LinkedWorkspace, key: ElementKey): Record<string, unknown> {
  for (const partial of buildPartialModels(linked)) {
    const element = partial.elements.find((candidate) => candidate.key === key);
    if (element !== undefined) return element as unknown as Record<string, unknown>;
  }
  throw new Error(`no element ${key}`);
}

/** Every `uses` target of a role or department declaration (contributions included). */
function usedBy(linked: LinkedWorkspace, key: ElementKey): string[] {
  const targets: string[] = [];
  for (const partial of buildPartialModels(linked)) {
    for (const element of partial.elements) {
      if (element.key === key && "uses" in element) {
        targets.push(...element.uses.map(({ target }) => target));
      }
    }
    for (const contribution of partial.contributions) {
      if (contribution.department === key) {
        targets.push(...contribution.uses.map(({ target }) => target));
      }
    }
  }
  return targets;
}

const addSystem = (fields: Partial<Extract<EditOperation, { op: "addLocalSystem" }>> = {}) =>
  ({
    op: "addLocalSystem",
    department: "org:einkauf",
    name: "Preisvergleich.xlsx",
    ...fields,
  }) as const satisfies EditOperation;

const addInterface = (fields: Partial<Extract<EditOperation, { op: "addLocalInterface" }>> = {}) =>
  ({
    op: "addLocalInterface",
    department: "org:einkauf",
    name: "Bestellungen in die Tabelle",
    source: "element:erp",
    target: "element:einkauf.tabelle",
    ...fields,
  }) as const satisfies EditOperation;

describe("addLocalSystem", () => {
  test("uses its system ID neighbour, with description, category and no owner", async () => {
    const result = await edit(
      FILES,
      addSystem({ description: "Angebote je Lieferant\nim Vergleich", category: "spreadsheet" }),
    );
    expect(result.files[EINKAUF]).toContain(
      [
        '  local system preisvergleich_xlsx "Preisvergleich.xlsx" {',
        '    description """',
        "      Angebote je Lieferant",
        "      im Vergleich",
        '      """',
        "    category spreadsheet",
        "  }",
        "",
        "  // Schatten-IT",
        '  local system tabelle "Tabelle.xlsx" {',
      ].join("\n"),
    );
    expect(result.files[EINKAUF]).not.toContain("owner");
    expect(result.edit.files.map(({ file }) => file)).toEqual([EINKAUF]);
    expect(elementOf(result.linked, "element:einkauf.preisvergleich_xlsx")).toMatchObject({
      kind: "system",
      name: "Preisvergleich.xlsx",
      category: "spreadsheet",
      description: "Angebote je Lieferant\nim Vergleich",
      // The owner of a local element defaults to the declaring department (spec §5).
      owner: "org:einkauf",
      provenance: { file: EINKAUF, department: "org:einkauf", local: true },
    });
    expect(result.linked.diagnostics).toEqual([]);
  });

  test("external: inside the new system, between description and category", async () => {
    const result = await edit(
      FILES,
      addSystem({
        id: "lieferantenportal",
        name: "Lieferantenportal",
        description: "Portal des Lieferanten",
        external: true,
        category: "other",
        usedBy: ["role:einkauf.einkaeufer"],
      }),
    );
    expect(result.files[EINKAUF]).toContain(
      [
        '  local system lieferantenportal "Lieferantenportal" {',
        '    description "Portal des Lieferanten"',
        "    external",
        "    category other",
        "  }",
      ].join("\n"),
    );
    expect(elementOf(result.linked, "element:einkauf.lieferantenportal")).toMatchObject({
      kind: "system",
      external: true,
      category: "other",
      owner: "org:einkauf",
    });
    expect(result.linked.diagnostics).toEqual([]);

    // Alone it opens the block; `external: false` writes nothing.
    const alone = await edit(FILES, addSystem({ id: "portal", external: true }));
    expect(alone.files[EINKAUF]).toContain(
      '  local system portal "Preisvergleich.xlsx" {\n    external\n  }',
    );
    const internal = await edit(FILES, addSystem({ id: "preise", external: false }));
    expect(internal.files[EINKAUF]).toContain('  local system preise "Preisvergleich.xlsx" {}');
    expect(elementOf(internal.linked, "element:einkauf.preise")).toMatchObject({ external: false });
  });

  test("an empty system is one line; the explicit id is used", async () => {
    const result = await edit(FILES, addSystem({ id: "preise" }));
    expect(result.files[EINKAUF]).toContain(
      '  local system preise "Preisvergleich.xlsx" {}\n\n  // Schatten-IT\n  local system tabelle',
    );
  });

  test("writes uses for usedBy in the same edit: the department and its roles", async () => {
    const result = await edit(
      FILES,
      addSystem({
        id: "preise",
        usedBy: [
          "org:einkauf",
          "role:einkauf.einkaeufer",
          "role:einkauf.disponent",
          "role:einkauf.einkaeufer",
        ],
      }),
    );
    // The role's statement without purpose gets the item; the department's only `uses` has a
    // purpose, so a new statement goes after it; a brace-less role is expanded.
    expect(result.files[ROLLEN]).toBe(
      [
        "department einkauf {",
        '  role einkaeufer "Einkäufer/in" {',
        "    count 6",
        "    uses erp.einkauf, dms, preise",
        "  }",
        '  role disponent "Disponent/in" {',
        "    uses preise",
        "  }",
        "",
        '  uses dms "Verträge ablegen"',
        "  uses preise",
        "}",
        "",
      ].join("\n"),
    );
    for (const by of ["org:einkauf", "role:einkauf.einkaeufer", "role:einkauf.disponent"]) {
      const targets = usedBy(result.linked, by as ElementKey);
      expect(
        targets.filter((target) => target === "element:einkauf.preise"),
        by,
      ).toHaveLength(1);
    }
  });

  test("anchoring: system ID neighbours across files, then preceding/following kinds in the declaration", async () => {
    const inRollen = {
      ...FILES,
      [ROLLEN]: (FILES[ROLLEN] ?? "").replace(
        '  uses dms "Verträge ablegen"\n',
        '  uses dms "Verträge ablegen"\n\n  local system notizen "Notizen" {} // alt\n',
      ),
    };
    const later = await edit(inRollen, addSystem({ id: "preise" }));
    expect(later.files[ROLLEN]).toContain(
      '  local system notizen "Notizen" {} // alt\n\n  local system preise "Preisvergleich.xlsx" {}\n}\n',
    );
    expect(later.files[EINKAUF]).toBe(FILES[EINKAUF]);

    const withoutLocal = {
      ...FILES,
      [EINKAUF]: (FILES[EINKAUF] ?? "").replace(
        '  // Schatten-IT\n  local system tabelle "Tabelle.xlsx" {\n    category spreadsheet\n  }\n\n',
        "",
      ),
    };
    expect((await edit(withoutLocal, addSystem({ id: "preise" }))).files[EINKAUF]).toContain(
      '  description "Einkauf beider Werke"\n\n  local system preise "Preisvergleich.xlsx" {}\n\n  process p2p',
    );

    const statementsOnly = { [EINKAUF]: 'department einkauf "Einkauf" {\n  sites werk_a\n}\n' };
    expect((await edit(statementsOnly, addSystem({ id: "preise" }))).files[EINKAUF]).toBe(
      'department einkauf "Einkauf" {\n  sites werk_a\n\n  local system preise "Preisvergleich.xlsx" {}\n}\n',
    );
  });

  test("an empty department: the department's uses and the system in one insertion", async () => {
    const empty = {
      [SYSTEMS]: FILES[SYSTEMS] ?? "",
      [EINKAUF]: 'department einkauf "Einkauf" {}\n',
    };
    const result = await edit(
      empty,
      addSystem({ id: "preise", category: "spreadsheet", usedBy: ["org:einkauf"] }),
    );
    expect(result.files[EINKAUF]).toBe(
      [
        'department einkauf "Einkauf" {',
        "  uses preise",
        "",
        '  local system preise "Preisvergleich.xlsx" {',
        "    category spreadsheet",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    expect(usedBy(result.linked, "org:einkauf")).toEqual(["element:einkauf.preise"]);
    expect(
      (await edit(empty, addSystem({ id: "preise", usedBy: ["org:einkauf"] }))).files[EINKAUF],
    ).toBe(
      'department einkauf "Einkauf" {\n  uses preise\n\n  local system preise "Preisvergleich.xlsx" {}\n}\n',
    );
  });

  test("keeps the file's indentation and line breaks (tabs, CRLF)", async () => {
    const odd = {
      [SYSTEMS]: FILES[SYSTEMS] ?? "",
      [EINKAUF]:
        'department einkauf "Einkauf" {\r\n\trole a "A" { uses dms }\r\n\r\n\tlocal system t "T" {}\r\n}\r\n',
    };
    const result = await edit(
      odd,
      addSystem({ id: "preise", description: "Preise", usedBy: ["role:einkauf.a"] }),
    );
    expect(result.files[EINKAUF]).toBe(
      'department einkauf "Einkauf" {\r\n\trole a "A" { uses dms, preise }\r\n\r\n\tlocal system preise "Preisvergleich.xlsx" {\r\n\t\tdescription "Preise"\r\n\t}\r\n\r\n\tlocal system t "T" {}\r\n}\r\n',
    );
  });

  test("suggests a free id: locals, roles, catalog ids, departments and reserved words are taken", async () => {
    const files = {
      ...FILES,
      "departments/vertrieb/vertrieb.c4v": 'department vertrieb "Vertrieb" {}\n',
    };
    const linked = await link(files);
    const idOf = (name: string) => {
      const result = planOperation(linked, addSystem({ name }));
      if (isEditFailure(result)) throw new Error(result.reason);
      const texts = result.files.flatMap(({ edits }) => edits.map(({ newText }) => newText));
      return /local system (\w+)/.exec(texts.join("\n"))?.[1];
    };
    expect(idOf("Tabelle")).toBe("tabelle_2");
    expect(idOf("Einkäufer")).toBe("einkaeufer_2");
    // A local `dms` would hide the catalog's `dms` inside einkauf (spec §4).
    expect(idOf("DMS")).toBe("dms_2");
    expect(idOf("Lieferant")).toBe("lieferant_2");
    expect(idOf("Vertrieb")).toBe("vertrieb_2");
    expect(idOf("System")).toBe("system_2");
    expect(idOf("3D-Druck")).toBe("system_3d_druck");
    // Parts of a catalog system have no bare name outside it; interfaces are another namespace.
    expect(idOf("App")).toBe("app");
    expect(idOf("ERP CRM")).toBe("erp_crm");
  });

  test("a taken, reserved or invalid id returns id_taken with a suggestion", async () => {
    const linked = await link(FILES);
    const add = (id: string) => planOperation(linked, addSystem({ id }));
    expect(add("tabelle")).toEqual({
      reason: "id_taken",
      params: { id: "tabelle", suggestion: "tabelle_2" },
    });
    expect(add("disponent")).toEqual({
      reason: "id_taken",
      params: { id: "disponent", suggestion: "disponent_2" },
    });
    expect(add("crm")).toEqual({ reason: "id_taken", params: { id: "crm", suggestion: "crm_2" } });
    expect(add("owner")).toEqual({
      reason: "invalid_id",
      params: { id: "owner", suggestion: "owner_2" },
    });
    expect(add("2tabelle")).toEqual({
      reason: "invalid_id",
      params: { id: "2tabelle", suggestion: "system_2tabelle" },
    });
  });

  test("an id that only a dangling reference names is free, and resolves it", async () => {
    const files = {
      ...FILES,
      [ROLLEN]: (FILES[ROLLEN] ?? "").replace(
        "uses erp.einkauf, dms",
        "uses erp.einkauf, dms, preise",
      ),
    };
    const before = await link(files);
    expect(before.diagnostics.map(({ code }) => code)).toEqual(["C4V-REF-001"]);
    const result = await edit(files, addSystem({ id: "preise" }));
    expect(result.linked.diagnostics).toEqual([]);
  });

  test("refuses users of other departments, unknown departments and categories that are no value", async () => {
    const files = {
      ...FILES,
      "departments/vertrieb/vertrieb.c4v":
        'department vertrieb "Vertrieb" {\n  role innendienst "Innendienst"\n}\n',
    };
    const linked = await link(files);
    const add = (fields: Parameters<typeof addSystem>[0]) =>
      planOperation(linked, addSystem(fields));
    expect(add({ usedBy: ["role:vertrieb.innendienst"] })).toEqual({
      reason: "wrong_kind",
      params: { element: "role:vertrieb.innendienst" },
    });
    expect(add({ usedBy: ["org:vertrieb"] })).toEqual({
      reason: "wrong_kind",
      params: { element: "org:vertrieb" },
    });
    expect(add({ usedBy: ["role:einkauf.nope"] })).toEqual({
      reason: "not_found",
      params: { element: "role:einkauf.nope" },
    });
    expect(add({ department: "org:qs" })).toEqual({
      reason: "not_found",
      params: { element: "org:qs" },
    });
    expect(add({ category: "system" })).toEqual({
      reason: "wrong_kind",
      params: { category: "system" },
    });
    // Only contributed: there is no declaration to add to (C4V-FILE-003).
    expect(
      await plan(
        { "departments/qs/a.c4v": 'department qs {\n  role pruefer "Prüfer/in"\n}\n' },
        addSystem({ department: "org:qs" }),
      ),
    ).toEqual({ reason: "not_found", params: { element: "org:qs" } });
    // Declared in the catalog: KeyUser operations never edit it.
    expect(
      await plan(
        { "catalog/org.c4v": 'department qs "QS" {}\n' },
        addSystem({ department: "org:qs" }),
      ),
    ).toEqual({ reason: "not_department_owned", params: { element: "org:qs" } });
  });
});

describe("addLocalInterface", () => {
  test("writes every field in the example's order, with reference texts from the department", async () => {
    const result = await edit(
      FILES,
      addInterface({
        id: "erp_tabelle",
        description: "Monatlicher Export",
        protocol: "file",
        format: "csv",
        trigger: { kind: "schedule", schedule: "monatlich" },
        carries: ["data:bestellung", "data:material.dispo", "data:bestellung"],
      }),
    );
    expect(result.files[EINKAUF]).toContain(
      [
        "    category spreadsheet",
        "  }",
        "",
        '  local interface erp_tabelle erp -> tabelle "Bestellungen in die Tabelle" {',
        '    description "Monatlicher Export"',
        "    protocol file",
        "    format csv",
        '    trigger schedule "monatlich"',
        "    carries bestellung, material.dispo",
        "  }",
        "",
        '  process p2p "Procure-to-Pay" {',
      ].join("\n"),
    );
    expect(result.files[EINKAUF]).not.toContain("owner");
    expect(elementOf(result.linked, "interface:einkauf.erp_tabelle")).toMatchObject({
      kind: "interface",
      source: "element:erp",
      target: "element:einkauf.tabelle",
      bidirectional: false,
      protocol: "file",
      format: "csv",
      trigger: { kind: "schedule", schedule: "monatlich" },
      carries: ["data:bestellung", "data:material.dispo"],
      owner: "org:einkauf",
      provenance: { local: true, department: "org:einkauf" },
    });
    expect(result.linked.diagnostics).toEqual([]);
  });

  test("brace-less without fields; <-> when bidirectional; the id from the name", async () => {
    const result = await edit(
      FILES,
      addInterface({ source: "element:lieferant", target: "element:erp.app", bidirectional: true }),
    );
    expect(result.files[EINKAUF]).toContain(
      '  }\n\n  local interface bestellungen_in_die_tabelle lieferant <-> erp.app "Bestellungen in die Tabelle"\n\n  process p2p',
    );
    expect(elementOf(result.linked, "interface:einkauf.bestellungen_in_die_tabelle")).toMatchObject(
      {
        source: "element:lieferant",
        target: "element:erp.app",
        bidirectional: true,
        carries: [],
      },
    );
  });

  test("protocol manual and the simple triggers", async () => {
    for (const kind of ["event", "manual", "ondemand"] as const) {
      const result = await edit(
        FILES,
        addInterface({ id: "x", protocol: "manual", trigger: { kind } }),
      );
      expect(result.files[EINKAUF], kind).toContain(
        `    protocol manual\n    trigger ${kind}\n  }\n`,
      );
      expect(elementOf(result.linked, "interface:einkauf.x"), kind).toMatchObject({
        protocol: "manual",
        trigger: { kind },
      });
    }
  });

  test("the keywords the grammar's Value takes are accepted as a protocol", async () => {
    for (const word of ["count", "site", "legalEntity"]) {
      const result = await edit(FILES, addInterface({ id: "x", protocol: word }));
      expect(result.files[EINKAUF], word).toContain(`    protocol ${word}
`);
    }
  });

  test("a taken id returns id_taken with a suggestion; a system id is free", async () => {
    const files = {
      ...FILES,
      [ROLLEN]: `${FILES[ROLLEN] ?? ""}department einkauf {\n  local interface eigen erp -> dms "Eigen"\n}\n`,
    };
    const linked = await link(files);
    const add = (fields: Parameters<typeof addInterface>[0]) =>
      planOperation(linked, addInterface(fields));
    expect(add({ id: "erp_crm" })).toEqual({
      reason: "id_taken",
      params: { id: "erp_crm", suggestion: "erp_crm_2" },
    });
    expect(add({ id: "eigen" })).toEqual({
      reason: "id_taken",
      params: { id: "eigen", suggestion: "eigen_2" },
    });
    expect(add({ id: "interface" })).toMatchObject({ reason: "invalid_id" });
    expect(isEditFailure(add({ id: "tabelle" }))).toBe(false);
    const newTextOf = (fields: Parameters<typeof addInterface>[0]) => {
      const result = add(fields);
      if (isEditFailure(result)) throw new Error(result.reason);
      return result.files.flatMap(({ edits }) => edits.map(({ newText }) => newText)).join("");
    };
    expect(newTextOf({ name: "Eigen" })).toContain("local interface eigen_2 erp -> tabelle");
    expect(newTextOf({ name: "1:1 Kopie" })).toContain("local interface interface_1_1_kopie ");
  });

  test("refuses endpoints and data of other kinds, unknown and shadowed keys", async () => {
    const files = {
      ...FILES,
      "departments/vertrieb/vertrieb.c4v":
        'department vertrieb "Vertrieb" {\n  local system dms "Eigenes DMS" {}\n}\n',
    };
    const linked = await link(files);
    const add = (fields: Parameters<typeof addInterface>[0]) =>
      planOperation(linked, addInterface(fields));
    expect(add({ source: "element:halle" })).toEqual({
      reason: "wrong_kind",
      params: { element: "element:halle" },
    });
    expect(add({ target: "element:nope" })).toEqual({
      reason: "not_found",
      params: { element: "element:nope" },
    });
    expect(add({ carries: ["data:material", "data:erp"] })).toEqual({
      reason: "not_found",
      params: { element: "data:erp" },
    });
    expect(add({ department: "org:vertrieb", target: "element:dms" })).toEqual({
      reason: "shadowed_reference",
      params: { element: "element:dms" },
    });
    expect(add({ protocol: "system" })).toEqual({
      reason: "wrong_kind",
      params: { protocol: "system" },
    });
    expect(add({ format: "x-y" })).toEqual({ reason: "wrong_kind", params: { format: "x-y" } });
    const own = planOperation(
      linked,
      addInterface({ department: "org:vertrieb", target: "element:vertrieb.dms" }),
    );
    if (isEditFailure(own)) throw new Error(own.reason);
    expect(own.files[0]?.edits[0]?.newText).toContain("erp -> dms ");
  });
});

describe("a department file with a syntax error", () => {
  test("is not edited by either operation", async () => {
    const files = { ...FILES, [EINKAUF]: `${FILES[EINKAUF]}department einkauf { local }\n` };
    const linked = await link(files);
    for (const operation of [addSystem(), addInterface()]) {
      expect(planOperation(linked, operation), operation.op).toEqual({
        reason: "file_has_errors",
        params: { file: EINKAUF },
      });
    }
  });
});

describe("examples/muster-fertigung: local elements", () => {
  const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
  const sources: Record<string, string> = Object.fromEntries(
    readdirSync(workspace, { recursive: true, encoding: "utf8" })
      .map((name) => name.replaceAll("\\", "/"))
      .filter((name) => name.endsWith(".c4v"))
      .sort()
      .map((name) => [name, readFileSync(new URL(name, workspace), "utf8")]),
  );
  // Linked in `beforeAll`: a link at collection time would fail the whole file, outside
  // every test and hook timeout.
  let example: LinkedWorkspace;
  let departments: `org:${string}`[] = [];
  beforeAll(async () => {
    example = await linkWorkspace(Object.entries(sources));
    departments = buildPartialModels(example)
      .flatMap((partial) => partial.elements)
      .filter((element) => element.kind === "department")
      .map((element) => element.key as `org:${string}`);
  });

  test("einkauf: a local system for a role and a manual interface into the ERP", async () => {
    const result = await roundTrip(
      sources,
      planned(
        {
          op: "addLocalSystem",
          department: "org:einkauf",
          name: "Rahmenverträge.xlsx",
          category: "spreadsheet",
          usedBy: ["role:einkauf.einkaeufer"],
        },
        {
          op: "addLocalInterface",
          department: "org:einkauf",
          name: "Lieferanten aus der Bewertung",
          source: "element:einkauf.lieferantenbewertung",
          target: "element:erp.einkauf",
          protocol: "manual",
          format: "xlsx",
          carries: ["data:lieferant"],
        },
      ),
      { idempotent: false, linked: example },
    );
    const file = "departments/einkauf/einkauf.c4v";
    expect(result.files[file]).toContain(
      "    uses erp.einkauf, dms, lieferantenbewertung, rahmenvertraege_xlsx\n",
    );
    expect(result.files[file]).toContain(
      '  local system rahmenvertraege_xlsx "Rahmenverträge.xlsx" {\n    category spreadsheet\n  }',
    );
    expect((result.files[file] ?? "").indexOf("local system rahmenvertraege_xlsx")).toBeLessThan(
      (result.files[file] ?? "").indexOf("local interface erp_bewertung"),
    );
    expect(result.files[file]).toContain(
      [
        "    carries lieferant",
        "  }",
        "",
        '  local interface lieferanten_aus_der_bewertung lieferantenbewertung -> erp.einkauf "Lieferanten aus der Bewertung" {',
        "    protocol manual",
        "    format xlsx",
        "    carries lieferant",
        "  }",
        "",
        "  // A process without BPMN",
      ].join("\n"),
    );
  });

  test("every department: a local system it uses and an interface from the CRM to the ERP", async () => {
    expect(departments.length).toBeGreaterThanOrEqual(7);
    const operations: EditOperation[] = departments.flatMap((department) => [
      { op: "addLocalSystem", department, name: "Neue Tabelle", usedBy: [department] },
      {
        op: "addLocalInterface",
        department,
        name: "Angebote",
        source: "element:crm",
        target: "element:erp",
        protocol: "api",
        carries: ["data:angebot"],
      },
    ]);
    // Each operation edits its own place, so their plans can be joined.
    const result = await roundTrip(sources, planned(...operations), {
      idempotent: false,
      linked: example,
    });
    for (const department of departments) {
      const id = department.slice(4);
      expect(elementOf(result.linked, `element:${id}.neue_tabelle`), id).toMatchObject({
        kind: "system",
        owner: department,
      });
      expect(usedBy(result.linked, department), id).toContain(`element:${id}.neue_tabelle`);
      expect(elementOf(result.linked, `interface:${id}.angebote`), id).toMatchObject({
        source: "element:crm",
        target: "element:erp",
        carries: ["data:angebot"],
      });
    }
  });
});
