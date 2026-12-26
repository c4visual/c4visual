import {
  ASSET_KINDS,
  FIELD_TYPES,
  ISA_LEVELS,
  KNOWN_DATA_FORMATS,
  KNOWN_INTERFACE_PROTOCOLS,
  KNOWN_SYSTEM_CATEGORIES,
  MEASURE_AGGREGATIONS,
  MEASURE_DIRECTIONS,
  OVER_TIME_AGGREGATIONS,
  PROCESS_CATEGORIES,
  SNAPSHOT_KINDS,
  SOFT_KEYWORDS,
  TRIGGER_KINDS,
} from "@c4visual/model";
import { beforeAll, describe, expect, test, vi } from "vitest";
import {
  DECLARATION_TEMPLATES,
  declarationPlaceAt,
  templateSnippet,
  templatesAt,
} from "../src/templates.js";
import { type CompletionItem, type LspWorkspace, lspWorkspace } from "./lsp-helpers.js";

// Completion: at a reference position only the accepted kinds of spec §16, local
// names before full paths (a full path only for a declaration no inner name reaches), then the
// keywords valid there; ranked deterministically; never BPMN ids. Closed value sets offer their
// values, open ones their known values; a client with snippet support also gets
// declaration snippets.
// One shared workspace; each case writes its probe file and asks at its marker.

const catalog = {
  "catalog/org.c4v": `
company muster "Muster GmbH" {
  legalEntity gmbh "Muster Fertigung GmbH"
  site werk_a "Werk A" { legalEntity gmbh }
  site werk_b "Werk B"
}`,
  "catalog/systems.c4v": `
system erp "SAP S/4HANA" {
  owner it
  module pps "Produktionsplanung"
  container app "Anwendung" { component api "API" }
  container db "Datenbank"
}
system mes "MES" { owner it }
actor kunde "Kunde"`,
  "catalog/data.c4v": `
masterData material "Materialstamm" { group dispo "Disposition" { leading erp.pps } }
transactionData auftrag "Kundenauftrag" { origin erp }
interface erp_mes erp -> mes "Fertigungsaufträge"
capability beschaffung "Beschaffung" { capability bestellung "Bestellung" }`,
  "catalog/ot.c4v": `
zone halle "Halle 1" { site werk_a }
asset presse "Presse 7" { zone halle }`,
  "departments/it/it.c4v": `department it "IT" { }`,
  "departments/einkauf/einkauf.c4v": `
department einkauf "Einkauf" {
  local system tabelle "Lieferantenliste" { container blatt "Blatt" }
  role disponent "Disponent" { uses erp }
}`,
};

const PROBE = "departments/einkauf/probe.c4v";
const CATALOG_PROBE = "catalog/probe.c4v";

let workspace: LspWorkspace;

beforeAll(async () => {
  workspace = await lspWorkspace(catalog);
});

const written = new Set<string>();

/** The items at the marker of `text`, written as `file`; the previous probes are deleted. */
async function itemsAt(text: string, file = PROBE): Promise<CompletionItem[]> {
  for (const other of written) if (other !== file) await workspace.remove(other);
  written.clear();
  written.add(file);
  await workspace.write(file, text);
  return workspace.completion(file);
}

/** The labels at the marker: names first, then keywords. */
async function labelsAt(text: string, file = PROBE): Promise<string[]> {
  return (await itemsAt(text, file)).map((item) => item.label);
}

/** The reference names at the marker (no keywords). */
async function namesAt(text: string, file = PROBE): Promise<string[]> {
  return (await itemsAt(text, file))
    .filter((item) => item.sortText?.startsWith("0"))
    .map((item) => item.label);
}

function inDepartment(body: string): string {
  return `department einkauf {\n${body}\n}`;
}

function inProcess(body: string): string {
  return inDepartment(`process p2p "Beschaffung" {\n${body}\n}`);
}

/** In a company block of a catalog file (sites and legal entities live there). */
function inCompany(body: string): string {
  return `company probe "Probe" {\n${body}\n}`;
}

// One case per row of spec §16 ("Accepted kinds per reference position"); each checks every
// position of its row.
describe("a reference position offers only its accepted kinds", () => {
  const DEPARTMENTS = ["einkauf", "it"];

  test("owner, maintainedBy, partOf, lane department: departments", async () => {
    expect(await namesAt(`system s "S" { owner <|> }`, CATALOG_PROBE)).toEqual(DEPARTMENTS);
    expect(await namesAt(`masterData m "M" { maintainedBy <|> }`, CATALOG_PROBE)).toEqual(
      DEPARTMENTS,
    );
    expect(await namesAt(inDepartment(`partOf <|>`))).toEqual(DEPARTMENTS);
    expect(await namesAt(inProcess(`lane l1 { department <|> }`))).toEqual(DEPARTMENTS);
  });

  test("sites, zone site: sites", async () => {
    expect(await namesAt(`system s "S" { sites <|> }`, CATALOG_PROBE)).toEqual([
      "werk_a",
      "werk_b",
    ]);
    expect(await namesAt(inDepartment(`sites <|>`))).toEqual(["werk_a", "werk_b"]);
    expect(await namesAt(`zone z "Z" { site <|> }`, CATALOG_PROBE)).toEqual(["werk_a", "werk_b"]);
  });

  test("site legalEntity: legal entities", async () => {
    expect(await namesAt(inCompany(`site x "X" { legalEntity <|> }`), CATALOG_PROBE)).toEqual([
      "gmbh",
    ]);
  });

  test("supports, capabilities: capabilities, nested ones by their bare id", async () => {
    const capabilities = ["beschaffung", "bestellung"];
    expect(await namesAt(`system s "S" { supports <|> }`, CATALOG_PROBE)).toEqual(capabilities);
    expect(await namesAt(`system s "S" { module m "M" { supports <|> } }`, CATALOG_PROBE)).toEqual(
      capabilities,
    );
    expect(await namesAt(inProcess(`capabilities <|>`))).toEqual(capabilities);
  });

  test("leading, origin, middleware, step system: systems and modules", async () => {
    const global = ["einkauf.tabelle", "erp", "erp.pps", "mes"];
    expect(await namesAt(`masterData m "M" { leading <|> }`, CATALOG_PROBE)).toEqual(global);
    expect(await namesAt(`transactionData t "T" { origin <|> }`, CATALOG_PROBE)).toEqual(global);
    expect(await namesAt(`interface i erp -> mes "I" { middleware <|> }`, CATALOG_PROBE)).toEqual(
      global,
    );
    // Inside the department: its local system by its local name only.
    expect(await namesAt(inProcess(`step s1 "S" { system <|> }`))).toEqual([
      "tabelle",
      "erp",
      "erp.pps",
      "mes",
    ]);
  });

  test("consumers, uses: systems, modules, containers and assets", async () => {
    const global = [
      "einkauf.tabelle",
      "einkauf.tabelle.blatt",
      "erp",
      "erp.app",
      "erp.db",
      "erp.pps",
      "mes",
      "presse",
    ];
    expect(await namesAt(`masterData m "M" { consumers <|> }`, CATALOG_PROBE)).toEqual(global);
    // Local names first (the department's), then the full paths of the other declarations.
    expect(await namesAt(inDepartment(`role r "R" { uses <|> }`))).toEqual([
      "tabelle",
      "tabelle.blatt",
      ...global.filter((name) => !name.startsWith("einkauf.")),
    ]);
  });

  test("interface endpoints: also components and actors", async () => {
    const endpoints = [
      "einkauf.tabelle",
      "einkauf.tabelle.blatt",
      "erp",
      "erp.app",
      "erp.app.api",
      "erp.db",
      "erp.pps",
      "kunde",
      "mes",
      "presse",
    ];
    expect(await namesAt(`interface i <|>`, CATALOG_PROBE)).toEqual(endpoints);
    expect(await namesAt(`interface i erp -> <|>`, CATALOG_PROBE)).toEqual(endpoints);
  });

  test("an interface whose target did not parse: its body offers no endpoints", async () => {
    // Error recovery leaves `target` out of `erp -> "Name"`; the cursor is in the block.
    for (const body of ["protocol <|>", "<|>", "consumers <|>"]) {
      const text = `interface i erp -> "Aufträge" {\n  ${body}\n}`;
      const items = await itemsAt(text, CATALOG_PROBE);
      expect(
        items.filter((item) => item.label === "kunde" || item.label === "erp.app.api"),
        body,
      ).toEqual([]);
    }
  });

  test("relationship ->: parts, the system's own first", async () => {
    const system = `system s "S" { container a "A" container b "B" a -> <|> }`;
    expect(await namesAt(system, CATALOG_PROBE)).toEqual([
      "a",
      "b",
      "einkauf.tabelle.blatt",
      "erp.app",
      "erp.app.api",
      "erp.db",
      "erp.pps",
    ]);
  });

  test("carries, reads, writes: Stammdaten, attribute groups and transaction data", async () => {
    const data = ["auftrag", "material", "material.dispo"];
    expect(await namesAt(`interface i erp -> mes "I" { carries <|> }`, CATALOG_PROBE)).toEqual(
      data,
    );
    expect(await namesAt(inProcess(`step s1 "S" { reads <|> }`))).toEqual(data);
    expect(await namesAt(inProcess(`step s1 "S" { writes material, <|> }`))).toEqual(data);
  });

  test("via: interfaces", async () => {
    expect(await namesAt(inProcess(`step s1 "S" { via <|> }`))).toEqual(["erp_mes"]);
  });

  test("step role: roles, actors and departments; lane role: roles only", async () => {
    expect(await namesAt(inProcess(`step s1 "S" { role <|> }`))).toEqual([
      "disponent",
      "einkauf",
      "it",
      "kunde",
    ]);
    expect(await namesAt(inProcess(`lane l1 { role <|> }`))).toEqual(["disponent"]);
  });

  test("lane actor: actors", async () => {
    expect(await namesAt(inProcess(`lane l1 { actor <|> }`))).toEqual(["kunde"]);
  });

  test("asset zone: zones", async () => {
    expect(await namesAt(`asset a "A" { zone <|> }`, CATALOG_PROBE)).toEqual(["halle"]);
  });
});

test("a name is offered once, as the declaration it resolves to", async () => {
  // `planer` is first the local system (element namespace), then the role: a step's `role`
  // takes both namespaces and resolves the name to the kind it accepts, the role (spec §4), so
  // `planer` is offered once, as the role, and never as `einkauf.planer`.
  const text = inDepartment(`
local system planer "Planungstabelle" { }
role planer "Planer"
process p "P" { step s1 "S" { role <|> } }`);
  const items = (await itemsAt(text)).filter((item) => item.sortText?.startsWith("0"));
  expect(items.map((item) => item.label)).toEqual([
    "disponent",
    "planer",
    "einkauf",
    "it",
    "kunde",
  ]);
  expect(items.find((item) => item.label === "planer")?.detail).toBe("role");
});

describe("valid keywords", () => {
  test("follow the names where both fit, without punctuation", async () => {
    const labels = await labelsAt(
      `system s "S" { container a "A" container b "B" <|> }`,
      CATALOG_PROBE,
    );
    expect(labels.slice(0, 2)).toEqual(["a", "b"]);
    expect(labels.slice(labels.indexOf("erp.pps") + 1)).toEqual([
      "category",
      "container",
      "description",
      "external",
      "level",
      "module",
      "owner",
      "properties",
      "sites",
      "supports",
      "tags",
      "url",
      "vendor",
    ]);
  });

  test("after a complete reference: the statements of the block", async () => {
    expect(await labelsAt(inDepartment(`role r "R" { uses erp <|> }`))).toEqual([
      "count",
      "description",
      "properties",
      "tags",
      "url",
      "uses",
    ]);
    expect(await labelsAt(inProcess(`lane l1 { <|> }`))).toEqual(["actor", "department", "role"]);
  });

  test("at the top level: what the file's folder may declare (C4V-FILE-002)", async () => {
    expect(await labelsAt(`<|>`)).toEqual(["department"]);
    expect(await labelsAt(`department x "X" { }\n<|>`)).toEqual(["department"]);
    expect(await labelsAt(`<|>`, CATALOG_PROBE)).toEqual([
      "actor",
      "asset",
      "capability",
      "company",
      "document",
      "interface",
      "masterData",
      "propertyScale",
      "schema",
      "system",
      "transactionData",
      "valueStream",
      "zone",
    ]);
    expect(await labelsAt(`<|>`, "docs/notes.c4v")).toEqual([
      "actor",
      "asset",
      "capability",
      "company",
      "department",
      "document",
      "interface",
      "masterData",
      "propertyScale",
      "schema",
      "system",
      "transactionData",
      "valueStream",
      "zone",
    ]);
    // Inside a department block the `local` declarations stay.
    expect(await labelsAt(inDepartment(`local <|>`))).toEqual([
      "interface",
      "masterData",
      "system",
      "transactionData",
    ]);
  });
});

// The soft keywords (spec §2) are identifiers at an id, a reference, a property key and a
// value: never offered as keywords there.
describe("no soft keywords at an id or a value", () => {
  const soft = new Set<string>(SOFT_KEYWORDS);
  const offered = (labels: readonly string[]) => labels.filter((label) => soft.has(label));

  test("at a declaration id, a reference and a properties key", async () => {
    expect(await labelsAt(`system <|>`, CATALOG_PROBE)).toEqual([]);
    expect(offered(await labelsAt(inDepartment(`uses <|>`)))).toEqual([]);
    expect(offered(await labelsAt(`system s "S" { owner <|> }`, CATALOG_PROBE))).toEqual([]);
    expect(offered(await labelsAt(`system s "S" { properties { <|> } }`, CATALOG_PROBE))).toEqual(
      [],
    );
  });

  test("at a value: the set's values only", async () => {
    const labels = await labelsAt(inProcess(`category <|>`));
    expect(labels.length).toBeGreaterThan(0);
    expect(offered(labels)).toEqual([]);
    expect(labels.filter((label) => ["count", "site", "legalEntity"].includes(label))).toEqual([]);
  });
});

describe("no BPMN ids", () => {
  test("a step's or lane's id is not completed", async () => {
    expect(await labelsAt(inProcess(`step <|>`))).toEqual([]);
    expect(await labelsAt(inProcess(`lane <|>`))).toEqual([]);
  });

  test("steps and lanes are never reference candidates", async () => {
    const text = inDepartment(`
process q "Q" {
  bpmn "q.bpmn"
  lane Lane_Einkauf { role disponent }
  step Task_Bestellen "Bestellen" { role <|> }
}`);
    const labels = await labelsAt(text);
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.filter((label) => /Lane_|Task_/.test(label))).toEqual([]);
  });
});

describe("display names", () => {
  test("detail = kind, label detail = display name, documentation = the hover", async () => {
    const items = await itemsAt(`masterData m "M" { leading <|> }`, CATALOG_PROBE);
    const erp = items.find((item) => item.label === "erp");
    expect(erp?.detail).toBe("system");
    expect(erp?.labelDetails).toEqual({ description: "SAP S/4HANA" });
    expect(erp?.filterText).toBe("erp SAP S/4HANA");
    expect(erp?.documentation).toEqual({
      kind: "markdown",
      value: "**SAP S/4HANA** `system`\n\n`element:erp`  \nIT `org:it`  \ncatalog/systems\\.c4v",
    });
  });

  test("a candidate with a lone `owner` (no reference parsed) is offered with its hover", async () => {
    const items = await itemsAt(
      `system lone "Einsam" {\n  owner\n}\nmasterData m "M" { leading <|> }`,
      CATALOG_PROBE,
    );
    expect(items.find((item) => item.label === "lone")?.documentation).toEqual({
      kind: "markdown",
      value: "**Einsam** `system`\n\n`element:lone`  \ncatalog/probe\\.c4v",
    });
  });

  test("a department is named by its declaring block, also after an earlier contribution", async () => {
    // a.c4v sorts before einkauf.c4v and holds a contribution without a display name.
    const contributed = await lspWorkspace({
      ...catalog,
      "departments/einkauf/a.c4v": "department einkauf { }",
      [CATALOG_PROBE]: `system s "S" { owner <|> }`,
    });
    const einkauf = (await contributed.completion(CATALOG_PROBE)).find(
      (item) => item.label === "einkauf",
    );
    expect(einkauf?.labelDetails).toEqual({ description: "Einkauf" });
    expect(einkauf?.filterText).toBe("einkauf Einkauf");
    expect(einkauf?.documentation).toMatchObject({
      kind: "markdown",
      value: expect.stringMatching(/^\*\*Einkauf\*\* `department`/),
    });
  });

  test("what was typed also matches the display name", async () => {
    expect(await namesAt(`masterData m "M" { leading Produktions<|> }`, CATALOG_PROBE)).toEqual([
      "erp.pps",
    ]);
    expect(await namesAt(inDepartment(`role r "R" { uses Lieferanten<|> }`))).toEqual(["tabelle"]);
  });

  test("a dot completes the parts (trigger character)", async () => {
    expect(workspace.services.C4visual.lsp.CompletionProvider?.completionOptions).toEqual({
      triggerCharacters: ["."],
    });
    expect(await namesAt(inDepartment(`role r "R" { uses erp.<|> }`))).toEqual([
      "erp.app",
      "erp.db",
      "erp.pps",
    ]);
  });
});

describe("inner names first, without duplicate paths", () => {
  test("names at the innermost level rank first, through sortText", async () => {
    const items = await itemsAt(
      inDepartment(`local system s "S" { container a "A" a -> <|> }`),
      PROBE,
    );
    const names = items.filter((item) => item.sortText?.startsWith("0"));
    // Level 0: the system's parts; level 1: the department's names (`s.a` is `a`); level 2: the
    // full paths of the rest.
    expect(names.slice(0, 3).map((item) => [item.sortText, item.label])).toEqual([
      ["00a", "a"],
      ["01tabelle.blatt", "tabelle.blatt"],
      ["02erp.app", "erp.app"],
    ]);
  });

  test("a full path is dropped when an inner name resolves to the same declaration", async () => {
    // Inside `einkauf`: `tabelle`, not also `einkauf.tabelle`.
    const inside = await namesAt(inDepartment(`role r "R" { uses <|> }`));
    expect(inside).toContain("tabelle");
    expect(inside).toContain("tabelle.blatt");
    expect(inside.filter((name) => name.startsWith("einkauf."))).toEqual([]);
    // Outside the department only the full path reaches it.
    const outside = await namesAt(`masterData m "M" { consumers <|> }`, CATALOG_PROBE);
    expect(outside).toContain("einkauf.tabelle");
    expect(outside).not.toContain("tabelle");
    // A system's own parts: `a`, not also `s.a`, while another system's parts keep their path.
    const parts = await namesAt(`system s "S" { container a "A" a -> <|> }`, CATALOG_PROBE);
    expect(parts).toContain("a");
    expect(parts).toContain("erp.app");
    expect(parts).not.toContain("s.a");
  });

  test("another department's declaration keeps its full path", async () => {
    await workspace.write(
      "departments/vertrieb/vertrieb.c4v",
      `department vertrieb "Vertrieb" { role innendienst "Innendienst" }`,
    );
    try {
      expect(await namesAt(inProcess(`lane l1 { role <|> }`))).toEqual([
        "disponent",
        "vertrieb.innendienst",
      ]);
    } finally {
      await workspace.remove("departments/vertrieb/vertrieb.c4v");
    }
  });
});

describe("closed value sets offer their values", () => {
  /** The labels of the value items at the marker. */
  async function valuesAt(text: string, file = CATALOG_PROBE): Promise<string[]> {
    return (await itemsAt(text, file)).filter((item) => item.kind === 20).map((item) => item.label);
  }

  test("process category: the model's PROCESS_CATEGORIES, in their order", async () => {
    expect(await labelsAt(inDepartment(`process p "P" { category <|> }`))).toEqual([
      ...PROCESS_CATEGORIES,
    ]);
    expect(await valuesAt(inDepartment(`process p "P" { category <|> }`), PROBE)).toEqual([
      "core",
      "support",
      "management",
    ]);
  });

  test("interface trigger: the model's TRIGGER_KINDS, schedule included", async () => {
    expect(await labelsAt(`interface i erp -> mes "I" { trigger <|> }`, CATALOG_PROBE)).toEqual([
      ...TRIGGER_KINDS,
    ]);
    expect(TRIGGER_KINDS).toEqual(["event", "manual", "ondemand", "schedule"]);
  });

  test("asset kind: the model's ASSET_KINDS", async () => {
    expect(await labelsAt(`asset a "A" { kind <|> }`, CATALOG_PROBE)).toEqual([...ASSET_KINDS]);
  });

  test("ISA level on a system, a zone and an asset: the model's ISA_LEVELS", async () => {
    const levels = ISA_LEVELS.map(String);
    expect(levels).toEqual(["0", "1", "2", "3", "4"]);
    expect(await labelsAt(`system s "S" { level <|> }`, CATALOG_PROBE)).toEqual(levels);
    expect(await labelsAt(`zone z "Z" { level <|> }`, CATALOG_PROBE)).toEqual(levels);
    expect(await labelsAt(`asset a "A" { level <|> }`, CATALOG_PROBE)).toEqual(levels);
  });

  test("items: a value kind, ranked in the set's order, filtered by what was typed", async () => {
    const items = await itemsAt(`asset a "A" { kind <|> }`, CATALOG_PROBE);
    expect(items.map((item) => item.sortText)).toEqual(
      ASSET_KINDS.map((_, index) => `0${String(index).padStart(2, "0")}`),
    );
    expect(items.every((item) => item.kind === 20 && item.detail === undefined)).toBe(true);
    expect(await labelsAt(inDepartment(`process p "P" { category su<|> }`))).toEqual(["support"]);
    expect(await labelsAt(`asset a "A" { kind pl<|> }`, CATALOG_PROBE)).toEqual(["plc"]);
  });

  test("open sets offer no closed values: system category, protocol, format", async () => {
    expect(await valuesAt(`system s "S" { category <|> }`)).toEqual([]);
    expect(await valuesAt(`interface i erp -> mes "I" { protocol <|> }`)).toEqual([]);
    expect(await valuesAt(`interface i erp -> mes "I" { format <|> }`)).toEqual([]);
  });

  test("after a complete value: the statements of the block, not the values", async () => {
    const labels = await labelsAt(`asset a "A" { kind plc <|> }`, CATALOG_PROBE);
    expect(labels).toContain("zone");
    expect(labels).not.toContain("machine");
  });
});

describe("open value sets suggest their known values", () => {
  /** The labels of the known-value items (kind `Value`) at the marker. */
  async function knownAt(text: string, file = CATALOG_PROBE): Promise<string[]> {
    return (await itemsAt(text, file)).filter((item) => item.kind === 12).map((item) => item.label);
  }

  test("system category: KNOWN_SYSTEM_CATEGORIES, without the soft keyword manual", async () => {
    const labels = await labelsAt(`system s "S" { category <|> }`, CATALOG_PROBE);
    expect(labels).toEqual([...KNOWN_SYSTEM_CATEGORIES]);
    expect(labels).not.toContain("manual");
    expect(await knownAt(`system s "S" { category <|> }`)).toEqual([...KNOWN_SYSTEM_CATEGORIES]);
    // A local system in a department file: the same set.
    expect(await labelsAt(inDepartment(`local system s "S" { category <|> }`))).toEqual([
      ...KNOWN_SYSTEM_CATEGORIES,
    ]);
  });

  test("interface format: KNOWN_DATA_FORMATS, without the soft keyword manual", async () => {
    const labels = await labelsAt(`interface i erp -> mes "I" { format <|> }`, CATALOG_PROBE);
    expect(labels).toEqual([...KNOWN_DATA_FORMATS]);
    expect(labels).not.toContain("manual");
  });

  test("interface protocol: KNOWN_INTERFACE_PROTOCOLS, manual among them once", async () => {
    const labels = await labelsAt(`interface i erp -> mes "I" { protocol <|> }`, CATALOG_PROBE);
    expect(labels).toEqual([...KNOWN_INTERFACE_PROTOCOLS]);
    expect(labels.filter((label) => label === "manual")).toEqual(["manual"]);
  });

  test("items: a value kind of their own, in the list's order, filtered by what was typed", async () => {
    const items = await itemsAt(`interface i erp -> mes "I" { format <|> }`, CATALOG_PROBE);
    expect(items.map((item) => item.sortText)).toEqual(
      KNOWN_DATA_FORMATS.map((_, index) => `0${String(index).padStart(2, "0")}`),
    );
    expect(items.every((item) => item.kind === 12 && item.detail === undefined)).toBe(true);
    expect(await labelsAt(`system s "S" { category sca<|> }`, CATALOG_PROBE)).toEqual(["scada"]);
    expect(await labelsAt(`interface i erp -> mes "I" { protocol man<|> }`, CATALOG_PROBE)).toEqual(
      ["manual"],
    );
  });

  test("process category stays the closed set", async () => {
    expect(await knownAt(inDepartment(`process p "P" { category <|> }`), PROBE)).toEqual([]);
  });
});

describe("deterministic ranking", () => {
  test("the list is in sortText order: names by level, then by name, then keywords", async () => {
    const items = await itemsAt(
      `system s "S" { container a "A" container b "B" <|> }`,
      CATALOG_PROBE,
    );
    const sortTexts = items.map((item) => item.sortText ?? "");
    expect(sortTexts).toEqual([...sortTexts].sort());
    expect(new Set(sortTexts).size).toBe(sortTexts.length);
    expect(sortTexts.slice(0, 3)).toEqual(["00a", "00b", "01einkauf.tabelle.blatt"]);
  });

  test("the same items whatever order the files were loaded in", async () => {
    const files = { ...catalog, [PROBE]: inProcess(`step s1 "S" { role <|> }`) };
    const compact = (items: readonly CompletionItem[]) =>
      items.map((item) => `${item.sortText} ${item.label} ${item.detail}`);
    const forward = await lspWorkspace(files);
    const reversed = await lspWorkspace(Object.fromEntries(Object.entries(files).reverse()));
    const items = await forward.completion(PROBE);
    expect(items.length).toBe(4);
    expect(compact(await reversed.completion(PROBE))).toEqual(compact(items));
  });
});

describe("snippets for a client with snippet support", () => {
  let snippets: LspWorkspace;

  beforeAll(async () => {
    snippets = await lspWorkspace({ ...catalog, [CATALOG_PROBE]: "", [PROBE]: "" });
    await snippets.services.shared.lsp.LanguageServer.initialize({
      processId: null,
      rootUri: null,
      capabilities: { textDocument: { completion: { completionItem: { snippetSupport: true } } } },
    });
  });

  /** The items at the marker of `text`, written as `file` into the snippet workspace. */
  async function snippetItemsAt(text: string, file: string): Promise<CompletionItem[]> {
    await snippets.write(file, text);
    return snippets.completion(file);
  }

  /** `label insertText` of the snippet items. */
  function snippetsOf(items: readonly CompletionItem[]): string[] {
    return items
      .filter((item) => item.kind === 15)
      .map((item) => `${item.label} ${item.textEdit?.newText}`);
  }

  /** The templates (`data.template`) of the snippet items, in the list's order. */
  function templatesOf(items: readonly CompletionItem[]): string[] {
    return items
      .filter((item) => item.kind === 15)
      .map((item) => String((item.data as { template?: unknown } | undefined)?.template));
  }

  /** The snippet text of a template without words (`templateSnippet`). */
  function snippetOf(id: string, skip = ""): string {
    const template = DECLARATION_TEMPLATES.find((candidate) => candidate.id === id);
    if (template === undefined) throw new Error(`no template ${id}`);
    return templateSnippet(template, () => "", skip);
  }

  test("each declaration keyword at the top level, right after its keyword", async () => {
    const items = await snippetItemsAt(`<|>`, CATALOG_PROBE);
    expect(items.map((item) => `${item.kind} ${item.label}`).slice(0, 4)).toEqual([
      "14 actor",
      "15 actor",
      "14 asset",
      "15 asset",
    ]);
    // The templates of `@c4visual/dsl/templates`, by keyword.
    expect(templatesOf(items)).toEqual([
      "actor",
      "asset",
      "capability",
      "company",
      "systemGuide",
      "interface",
      "masterData",
      "propertyScale",
      "schemaWithTable",
      "system",
      "transactionData",
      "valueStream",
      "zoneAndAsset",
    ]);
    expect(snippetsOf(items)).toContain(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: snippet tab stops.
      'system system $1 "$2" {\n\tcategory ${3:erp}\n\tvendor "$4"\n\towner $5\n}',
    );
    expect(snippetsOf(items)).toContain(`zone ${snippetOf("zoneAndAsset")}`);
    expect(items.filter((item) => item.kind === 15).map((item) => item.insertTextFormat)).toEqual(
      Array(13).fill(2),
    );
    expect(snippetsOf(await snippetItemsAt(`<|>`, PROBE))).toEqual([
      `department ${snippetOf("department")}`,
    ]);
  });

  test("inside blocks: the declarations, not statements with the same keyword", async () => {
    const department = await snippetItemsAt(`department einkauf {\n<|>\n}`, PROBE);
    expect(templatesOf(department)).toEqual([
      "document",
      "localSystem",
      "localInterface",
      "localMasterData",
      "localTransactionData",
      "measureFromData",
      "measureFormula",
      "process",
      "report",
      "role",
    ]);
    expect(snippetsOf(department)).toContain(`local system ${snippetOf("localSystem")}`);
    // After a written `local`: the rest of each local declaration.
    const local = await snippetItemsAt(`department einkauf {\nlocal <|>\n}`, PROBE);
    expect(snippetsOf(local)).toEqual([
      `interface ${snippetOf("localInterface", "local ")}`,
      `masterData ${snippetOf("localMasterData", "local ")}`,
      `system ${snippetOf("localSystem", "local ")}`,
      `transactionData ${snippetOf("localTransactionData", "local ")}`,
    ]);
    // A step's `system` and `role` are references, a lane needs no display name.
    const step = await snippetItemsAt(
      `department einkauf {\nprocess p "P" {\nstep s1 "S" { <|> }\n}\n}`,
      PROBE,
    );
    expect(step.some((item) => item.label === "system")).toBe(true);
    expect(snippetsOf(step)).toEqual([]);
    const process = await snippetItemsAt(`department einkauf {\nprocess p "P" {\n<|>\n}\n}`, PROBE);
    expect(snippetsOf(process)).toEqual([
      "lane lane $1 {\n\trole $2\n}",
      'step step $1 "$2" {\n\tsystem $3\n}',
    ]);
  });

  test("the completion offers the templates the editor's panel lists at the same place", async () => {
    const places: readonly (readonly [string, string])[] = [
      [CATALOG_PROBE, "<|>"],
      [PROBE, "<|>"],
      [PROBE, `department einkauf {\n<|>\n}`],
      [PROBE, `department einkauf {\nprocess p "P" {\n<|>\n}\n}`],
      [CATALOG_PROBE, `system s "S" {\n<|>\n}`],
      [CATALOG_PROBE, `system s "S" {\ncontainer c "C" {\n<|>\n}\n}`],
      [CATALOG_PROBE, `company c "C" {\n<|>\n}`],
      [CATALOG_PROBE, `masterData m "M" {\n<|>\n}`],
      [CATALOG_PROBE, `masterData m "M" {\ngroup g "G" {\n<|>\n}\n}`],
      [CATALOG_PROBE, `transactionData t "T" {\n<|>\n}`],
      [CATALOG_PROBE, `schema p "P" {\n<|>\n}`],
      [CATALOG_PROBE, `schema p "P" {\ntable t "T" {\n<|>\n}\n}`],
      [CATALOG_PROBE, `capability c "C" {\n<|>\n}`],
      [CATALOG_PROBE, `interface i erp -> mes "I" {\n<|>\n}`],
      [CATALOG_PROBE, `system s "S" {\nproperties {\n<|>\n}\n}`],
    ];
    for (const [file, text] of places) {
      const offered = templatesOf(await snippetItemsAt(text, file)).sort();
      const { place } = declarationPlaceAt(file, text.replace("<|>", ""), text.indexOf("<|>"));
      const listed = templatesAt(place)
        .map((template) => template.id)
        .sort();
      expect(offered, `${file}: ${text}`).toEqual(listed);
    }
  });

  test("a field in a group, at object level and in transaction data (spec 1.1)", async () => {
    const field = `field ${snippetOf("field")}`;
    for (const text of [
      `transactionData t "T" {\n<|>\n}`,
      `masterData m "M" {\ngroup g "G" {\n<|>\n}\n}`,
      `masterData m "M" {\n<|>\n}`,
    ]) {
      expect(snippetsOf(await snippetItemsAt(text, CATALOG_PROBE)), text).toContain(field);
    }
    // Inside a measure and a field only statements: no snippets (a field's `key` is a flag).
    const measure = await snippetItemsAt(`department einkauf {\nmeasure m "M" { <|> }\n}`, PROBE);
    expect(measure.some((item) => item.label === "aggregation")).toBe(true);
    expect(snippetsOf(measure)).toEqual([]);
    const inField = await snippetItemsAt(
      `transactionData t "T" {\nfield f "F" { <|> }\n}`,
      CATALOG_PROBE,
    );
    expect(inField.some((item) => item.label === "references")).toBe(true);
    expect(snippetsOf(inField)).toEqual([]);
  });

  test("trigger schedule comes with its quotes", async () => {
    const items = await snippetItemsAt(`interface i erp -> mes "I" { trigger <|> }`, CATALOG_PROBE);
    const schedule = items.find((item) => item.label === "schedule");
    expect(schedule?.textEdit?.newText).toBe('schedule "$1"');
    expect(schedule?.insertTextFormat).toBe(2);
    expect(items.find((item) => item.label === "event")?.insertTextFormat).toBeUndefined();
  });

  test("the place and the token before are found once per request, not once per keyword", async () => {
    // A department block offers many keywords and nine templates; each lexing of the whole text
    // is one `tokenize`: Langium's own and one per completion context, never one per keyword
    // (15 before).
    await snippets.write(PROBE, "department einkauf {\n<|>\n}");
    const tokenize = vi.spyOn(snippets.services.C4visual.parser.Lexer, "tokenize");
    try {
      const items = await snippets.completion(PROBE);
      expect(templatesOf(items)).toHaveLength(10);
      expect(tokenize.mock.calls.length).toBeLessThanOrEqual(4);
    } finally {
      tokenize.mockRestore();
    }
  });

  test("a client without snippet support gets no snippets", async () => {
    expect(snippetsOf(await itemsAt(`<|>`, CATALOG_PROBE))).toEqual([]);
    const schedule = (
      await itemsAt(`interface i erp -> mes "I" { trigger <|> }`, CATALOG_PROBE)
    ).find((item) => item.label === "schedule");
    expect(schedule?.textEdit?.newText).toBe("schedule");
  });
});

// Spec 1.1: the closed value sets of measures, fields and transaction data at their value
// positions, the fields after a path's `->`, and the reference positions of measures and reports.
// A workspace of its own, so the shared one's listings above stay as they are.
describe("measures, reports and fields (spec 1.1)", () => {
  let kpis: LspWorkspace;
  const KPI_PROBE = "departments/controlling/probe.c4v";

  beforeAll(async () => {
    kpis = await lspWorkspace({
      "catalog/systems.c4v": `system erp "ERP"\nsystem crm "CRM"\nsystem bi "BI"`,
      "catalog/data.c4v": `
masterData kunde "Kundenstamm" {
  group allgemein "Allgemeine Daten" {
    leading crm
    field nummer "Kundennummer" { key  type text }
    field gruppe "Kundengruppe" { references kundengruppe }
  }
}
masterData kundengruppe "Kundengruppe" { field code "Code" { key  type code } }
transactionData rechnung "Ausgangsrechnung" {
  origin erp
  field nummer "Rechnungsnummer" { key }
  field auftraggeber "Auftraggeber" { references kunde }
  field datum "Rechnungsdatum" { type date }
  field type "Rechnungsart" { type code  value "RE" "Rechnung" }
}
transactionData position "Rechnungsposition" {
  origin erp
  partOf rechnung
  field nr "Position" { key }
  field nettowert "Nettowert" { type amount  unit "EUR" }
}`,
      "departments/controlling/controlling.c4v": `
department controlling "Controlling" {
  measure umsatz "Umsatz" { from position.nettowert  aggregation sum }
  role leitung "Leitung"
}`,
      [KPI_PROBE]: "",
    });
  });

  async function kpiItemsAt(text: string, file = KPI_PROBE): Promise<CompletionItem[]> {
    await kpis.write(file, text);
    return kpis.completion(file);
  }

  const inMeasure = (body: string) => `department controlling {\nmeasure m "M" {\n${body}\n}\n}`;
  const labels = async (text: string, file = KPI_PROBE) =>
    (await kpiItemsAt(text, file)).map((item) => item.label);

  test("each closed value set at its value: the model's list, in its order, as values", async () => {
    const sets: [string, string, readonly string[]][] = [
      [inMeasure("aggregation <|>"), KPI_PROBE, MEASURE_AGGREGATIONS],
      [inMeasure("overTime <|>"), KPI_PROBE, OVER_TIME_AGGREGATIONS],
      [inMeasure("direction <|>"), KPI_PROBE, MEASURE_DIRECTIONS],
      [`transactionData t "T" { field f "F" { type <|> } }`, "catalog/probe.c4v", FIELD_TYPES],
      [`transactionData t "T" { snapshot <|> }`, "catalog/probe.c4v", SNAPSHOT_KINDS],
    ];
    for (const [text, file, values] of sets) {
      const items = await kpiItemsAt(text, file);
      expect(
        items.map((item) => item.label),
        text,
      ).toEqual([...values]);
      expect(items.every((item) => item.kind === 20)).toBe(true);
    }
    // `site` and `legalEntity` are field types here, though keywords elsewhere (spec 1.1).
    expect(FIELD_TYPES).toContain("site");
    expect(await labels(inMeasure("aggregation di<|>"))).toEqual(["distinct"]);
    await kpis.remove("catalog/probe.c4v");
  });

  test("after ->: the fields of the object the field before references", async () => {
    // rechnung.auftraggeber references kunde: the fields of its record, across its groups.
    const hop = await kpiItemsAt(inMeasure("by rechnung.auftraggeber -> <|>"));
    expect(hop.map((item) => `${item.label} ${item.detail}`)).toEqual([
      "gruppe field",
      "nummer field",
    ]);
    // One hop more: kunde.gruppe references kundengruppe.
    expect(await labels(inMeasure("by rechnung.auftraggeber -> gruppe -> <|>"))).toEqual(["code"]);
    // A line's header (`position.rechnung`, its `partOf`) reaches the header's fields; a field
    // named like a soft keyword (`type`) is a name there.
    expect(await labels(inMeasure("time position.rechnung -> <|>"))).toEqual([
      "auftraggeber",
      "datum",
      "nummer",
      "type",
    ]);
    // What was typed filters, also at a later hop.
    expect(await labels(inMeasure("where position.rechnung -> ty<|>"))).toEqual(["type"]);
    expect(await labels(inMeasure("by rechnung.auftraggeber -> gruppe -> c<|>"))).toEqual(["code"]);
  });

  test("a path's start, from, measures and recipients: their kinds, no soft keywords", async () => {
    const soft = new Set<string>(SOFT_KEYWORDS);
    const start = await labels(inMeasure("by <|>"));
    expect(start).toContain("rechnung.auftraggeber");
    expect(start).toContain("position.nettowert");
    expect(start.filter((label) => soft.has(label))).toEqual([]);
    const from = await labels(inMeasure("from <|>"));
    expect(from).toContain("position");
    expect(from).toContain("position.nettowert");
    expect(from).not.toContain("erp");
    const report = `department controlling {\nreport r "R" {\n<|>\n}\n}`;
    expect(await labels(report.replace("<|>", "measures <|>"))).toEqual(["umsatz"]);
    expect(await labels(report.replace("<|>", "recipients <|>"))).toEqual([
      "leitung",
      "controlling",
    ]);
    expect(await labels(report.replace("<|>", "system <|>"))).toEqual(["bi", "crm", "erp"]);
  });
});
