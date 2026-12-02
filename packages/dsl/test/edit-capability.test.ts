import {
  type AddCapability,
  type AddSite,
  type EditOperation,
  type ElementKey,
  merge,
  type SupportCapability,
} from "@c4visual/model";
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

// `addSite`, `addCapability` and `supportCapability` (ADR-0032 update 2026-11-14): the
// sites an inventory names, the capability map and its "supported by", through the round-trip
// harness. `supportCapability` is idempotent, the two declarations are not.

const ORGANIZATION = "catalog/organization.c4v";
const CAPABILITIES = "catalog/capabilities.c4v";
const SYSTEMS = "catalog/systems.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

const FILES: Readonly<Record<string, string>> = {
  [ORGANIZATION]: [
    "// Wer wir sind.",
    'company muster "Muster GmbH" {',
    '  legalEntity mf_gmbh "Muster GmbH"',
    '  site werk_a "Werk A" {',
    '    city "Musterstadt"',
    "  }",
    "}",
    "",
  ].join("\n"),
  [CAPABILITIES]: [
    'capability supply_chain "Supply Chain" {',
    '  capability beschaffung "Beschaffung"',
    "}",
    "",
    'capability vertrieb "Vertrieb" // Markt',
    "",
  ].join("\n"),
  [SYSTEMS]: [
    'system erp "ERP" {',
    "  category erp",
    "  supports beschaffung // Einkauf",
    '  module pps "Produktionsplanung"',
    "}",
    "",
    'system crm "CRM" {',
    "  category crm",
    "  owner einkauf",
    '  tags "kunde"',
    "}",
    "",
    'system dms "DMS" {}',
    "",
  ].join("\n"),
  [EINKAUF]: [
    'department einkauf "Einkauf" {',
    '  local system tabelle "Tabelle.xlsx" {}',
    "}",
    "",
  ].join("\n"),
};

async function edit(
  operation: EditOperation,
  linked: LinkedWorkspace,
  idempotent: boolean,
  files: Readonly<Record<string, string>> = FILES,
): Promise<RoundTrip> {
  return roundTrip(files, (workspace) => planned(workspace, operation), {
    idempotent,
    ...(files === FILES ? { linked } : {}),
  });
}

function planned(linked: LinkedWorkspace, operation: EditOperation): WorkspaceEdit {
  const result = planOperation(linked, operation);
  if (isEditFailure(result)) {
    throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
  }
  return result;
}

/** The compiled element, without its provenance. */
function elementOf(linked: LinkedWorkspace, key: ElementKey): Record<string, unknown> {
  const element = merge(buildPartialModels(linked)).model.elements[key];
  if (element === undefined) throw new Error(`no element ${key}`);
  return element as unknown as Record<string, unknown>;
}

const site = (fields: Partial<AddSite> = {}): AddSite => ({
  op: "addSite",
  name: "Werk B",
  ...fields,
});

const capability = (fields: Partial<AddCapability> = {}): AddCapability => ({
  op: "addCapability",
  name: "Lagerführung",
  ...fields,
});

const supports = (
  element: SupportCapability["element"],
  target: SupportCapability["capability"],
): SupportCapability => ({ op: "supportCapability", element, capability: target });

let before: LinkedWorkspace;
beforeAll(async () => {
  before = await link(FILES);
});

describe("addSite", () => {
  test("declares the site after the company's last site; the id comes from the name", async () => {
    const result = await edit(site(), before, false);
    expect(result.files[ORGANIZATION]).toBe(
      FILES[ORGANIZATION]?.replace(
        '    city "Musterstadt"\n  }\n',
        '    city "Musterstadt"\n  }\n  site werk_b "Werk B"\n',
      ),
    );
    expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([
      [ORGANIZATION, 1],
    ]);
    expect(elementOf(result.linked, "org:werk_b")).toMatchObject({
      kind: "site",
      name: "Werk B",
    });
    expect(result.linked.diagnostics).toEqual([]);
  });

  test("writes the city in a block and takes the given id", async () => {
    const result = await edit(site({ id: "werk_b", city: "Ulm" }), before, false);
    expect(result.files[ORGANIZATION]).toContain(
      '  site werk_b "Werk B" {\n    city "Ulm"\n  }\n}\n',
    );
    expect(elementOf(result.linked, "org:werk_b")).toMatchObject({ kind: "site", city: "Ulm" });
  });

  test("goes into an empty company block, on one line or several", async () => {
    const empty = { ...FILES, [ORGANIZATION]: 'company muster "Muster GmbH" {\n}\n' };
    const lines = await edit(site({ id: "werk_b" }), before, false, empty);
    expect(lines.files[ORGANIZATION]).toBe(
      'company muster "Muster GmbH" {\n  site werk_b "Werk B"\n}\n',
    );
    const inline = { ...FILES, [ORGANIZATION]: 'company muster "Muster GmbH" {}\n' };
    const opened = await edit(site({ id: "werk_b" }), before, false, inline);
    expect(elementOf(opened.linked, "org:werk_b")).toMatchObject({ kind: "site" });
    expect(opened.files[ORGANIZATION]).toMatch(
      /^company muster "Muster GmbH" \{\s+site werk_b "Werk B"\s+\}\n$/,
    );
  });

  test("refuses a taken id of the org namespace, a reserved word and a workspace without one company", async () => {
    expect(planOperation(before, site({ id: "werk_a" }))).toMatchObject({
      reason: "id_taken",
      params: { id: "werk_a", element: "org:werk_a" },
    });
    // Departments share the namespace `org` with the sites.
    expect(planOperation(before, site({ id: "einkauf" }))).toMatchObject({
      reason: "id_taken",
      params: { id: "einkauf", element: "org:einkauf" },
    });
    expect(planOperation(before, site({ id: "site" }))).toMatchObject({ reason: "invalid_id" });
    const none = await link({ [SYSTEMS]: 'system erp "ERP" {}\n' });
    expect(planOperation(none, site())).toEqual({
      reason: "not_found",
      params: { element: "company" },
    });
    const two = await link({
      [ORGANIZATION]: 'company a "A" {}\ncompany b "B" {}\n',
    });
    expect(planOperation(two, site())).toEqual({
      reason: "duplicate_declaration",
      params: { element: "org:b" },
    });
  });
});

describe("addCapability", () => {
  test("a top-level capability goes beside its id neighbour, brace-less", async () => {
    const result = await edit(capability(), before, false);
    // `lagerfuehrung` is smaller than `supply_chain`, the smallest top-level id: before it.
    expect(result.files[CAPABILITIES]).toBe(
      `capability lagerfuehrung "Lagerführung"\n\n${FILES[CAPABILITIES]}`,
    );
    expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([
      [CAPABILITIES, 1],
    ]);
    expect(elementOf(result.linked, "capability:lagerfuehrung")).toMatchObject({
      kind: "capability",
      name: "Lagerführung",
    });
    expect(result.linked.diagnostics).toEqual([]);
  });

  test("a child goes after the parent's last child, with its description in a block", async () => {
    const result = await edit(
      capability({ parent: "capability:supply_chain", description: "Bestände je Lagerort" }),
      before,
      false,
    );
    expect(result.files[CAPABILITIES]).toContain(
      [
        'capability supply_chain "Supply Chain" {',
        '  capability beschaffung "Beschaffung"',
        '  capability lagerfuehrung "Lagerführung" {',
        '    description "Bestände je Lagerort"',
        "  }",
        "}",
      ].join("\n"),
    );
    expect(elementOf(result.linked, "capability:lagerfuehrung")).toMatchObject({
      parent: "capability:supply_chain",
      description: "Bestände je Lagerort",
    });
  });

  test("a brace-less parent gets a block; its trailing comment stays", async () => {
    const result = await edit(
      capability({ name: "Angebot", parent: "capability:vertrieb" }),
      before,
      false,
    );
    expect(elementOf(result.linked, "capability:angebot")).toMatchObject({
      parent: "capability:vertrieb",
    });
    expect(result.files[CAPABILITIES]).toContain("// Markt");
    expect(result.files[CAPABILITIES]).toContain('  capability angebot "Angebot"\n');
  });

  test("a workspace without capabilities gets catalog/capabilities.c4v", async () => {
    const { [CAPABILITIES]: _, ...rest } = FILES;
    const files = {
      ...rest,
      [SYSTEMS]: 'system erp "ERP" {}\n',
    };
    const result = await edit(capability({ id: "lager" }), before, false, files);
    expect(result.files[CAPABILITIES]).toBe('capability lager "Lagerführung"\n');
    expect(result.edit.creates.map(({ file }) => file)).toEqual([CAPABILITIES]);
  });

  test("refuses a taken id (nested ones too), an unknown parent and one of another kind", () => {
    // Capability ids are global (spec §10): the nested `beschaffung` is taken at the top level.
    expect(planOperation(before, capability({ id: "beschaffung" }))).toMatchObject({
      reason: "id_taken",
      params: { id: "beschaffung", element: "capability:beschaffung" },
    });
    expect(planOperation(before, capability({ parent: "capability:unbekannt" }))).toEqual({
      reason: "not_found",
      params: { element: "capability:unbekannt" },
    });
    expect(planOperation(before, capability({ id: "capability" }))).toMatchObject({
      reason: "invalid_id",
    });
  });
});

describe("supportCapability", () => {
  test("appends to the first supports; the trailing comment stays", async () => {
    const result = await edit(supports("element:erp", "capability:vertrieb"), before, true);
    expect(result.files[SYSTEMS]).toContain("  supports beschaffung, vertrieb // Einkauf\n");
    expect(elementOf(result.linked, "element:erp")).toMatchObject({
      supports: ["capability:beschaffung", "capability:vertrieb"],
    });
  });

  test("a new supports goes after sites, owner and the like, before tags", async () => {
    const result = await edit(supports("element:crm", "capability:vertrieb"), before, true);
    expect(result.files[SYSTEMS]).toContain(
      ["  owner einkauf", "  supports vertrieb", '  tags "kunde"'].join("\n"),
    );
    const empty = await edit(supports("element:dms", "capability:vertrieb"), before, true);
    expect(elementOf(empty.linked, "element:dms")).toMatchObject({
      supports: ["capability:vertrieb"],
    });
  });

  test("a brace-less module gets a block", async () => {
    const result = await edit(supports("element:erp.pps", "capability:beschaffung"), before, true);
    expect(elementOf(result.linked, "element:erp.pps")).toMatchObject({
      supports: ["capability:beschaffung"],
    });
    expect(result.files[SYSTEMS]).toMatch(
      /module pps "Produktionsplanung" \{\s+supports beschaffung\s+\}/,
    );
  });

  test("a capability the element supports already plans no edit", () => {
    const result = planOperation(before, supports("element:erp", "capability:beschaffung"));
    expect(isEditFailure(result)).toBe(false);
    expect((result as WorkspaceEdit).files).toEqual([]);
  });

  test("refuses an unknown element or capability, another kind and a department's local system", () => {
    expect(planOperation(before, supports("element:unbekannt", "capability:vertrieb"))).toEqual({
      reason: "not_found",
      params: { element: "element:unbekannt" },
    });
    expect(planOperation(before, supports("element:erp", "capability:unbekannt"))).toEqual({
      reason: "not_found",
      params: { element: "capability:unbekannt" },
    });
    expect(
      planOperation(before, supports("element:einkauf.tabelle", "capability:vertrieb")),
    ).toEqual({ reason: "wrong_kind", params: { element: "element:einkauf.tabelle" } });
  });
});
