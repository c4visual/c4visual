import { readdirSync, readFileSync } from "node:fs";
import { AstUtils, isReference } from "langium";
import { beforeAll, describe, expect, test } from "vitest";
import {
  ast,
  type LinkedWorkspace,
  linkWorkspace,
  type ParsedFile,
  parseSource,
  referenceKey,
} from "../src/index.js";
import { services } from "./helpers.js";
import { target, targets } from "./link-helpers.js";

// Golden fixture (root CLAUDE.md): every `.c4v` file of the example workspace parses cleanly, and
// the whole workspace links without diagnostics.
const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
const sources: [string, string][] = readdirSync(workspace, { recursive: true, encoding: "utf8" })
  .map((name) => name.replaceAll("\\", "/"))
  .filter((name) => name.endsWith(".c4v"))
  .sort()
  .map((name) => [name, readFileSync(new URL(name, workspace), "utf8")]);
const parsed: ParsedFile[] = sources.map(([name, text]) => parseSource(services, name, text));
// Linked in `beforeAll`: a link at collection time would fail the whole file, outside
// every test and hook timeout.
let linked: LinkedWorkspace;
beforeAll(async () => {
  linked = await linkWorkspace(sources);
});

const catalog = parsed.filter((file) => file.file.startsWith("catalog/"));
const departments = parsed.filter((file) => file.file.startsWith("departments/"));

/** Number of nodes per `$type`. */
function countTypes(nodes: readonly { readonly $type: string }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const node of nodes) counts[node.$type] = (counts[node.$type] ?? 0) + 1;
  return counts;
}

describe("examples/muster-fertigung", () => {
  test("contains the catalog and department files", () => {
    expect(parsed.map((file) => file.file)).toEqual([
      "catalog/actors.c4v",
      "catalog/capabilities.c4v",
      "catalog/documents.c4v",
      "catalog/interfaces.c4v",
      "catalog/masterdata.c4v",
      "catalog/organization.c4v",
      "catalog/ot.c4v",
      "catalog/schemas/erp.c4v",
      "catalog/schemas/wms.c4v",
      "catalog/systems.c4v",
      "catalog/value-streams.c4v",
      "departments/einkauf/einkauf.c4v",
      "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v",
      "departments/it/it.c4v",
      "departments/konstruktion/konstruktion.c4v",
      "departments/logistik/logistik.c4v",
      "departments/produktion/produktion.c4v",
      "departments/vertrieb/vertrieb.c4v",
    ]);
  });

  test.each(parsed)("$file parses without lexer or parser errors", (file) => {
    expect(file.diagnostics).toEqual([]);
    expect(file.ast.declarations.length).toBeGreaterThan(0);
  });

  test.each(catalog)("$file contains only catalog declarations", (file) => {
    expect(
      file.ast.declarations.every(
        (declaration) => ast.isCatalogDeclaration(declaration) || ast.isPropertyScale(declaration),
      ),
    ).toBe(true);
  });

  test.each(departments)("$file declares the department of its folder", (file) => {
    const [department, ...rest] = file.ast.declarations;
    expect(rest).toEqual([]);
    if (!ast.isDepartment(department)) throw new Error(`${file.file}: no department block`);
    expect(department.name).toBe(file.file.split("/")[1]);
    expect(department.displayName).toBeTypeOf("string");
  });

  test("catalog declarations per kind", () => {
    expect(countTypes(catalog.flatMap((file) => file.ast.declarations))).toEqual({
      Actor: 3,
      Asset: 5,
      Capability: 5,
      Company: 1,
      Document: 1,
      Interface: 19,
      MasterData: 5,
      PropertyScale: 1,
      Schema: 3,
      System: 10,
      TransactionData: 12,
      ValueStream: 1,
      Zone: 2,
    });
  });

  test("department contents", () => {
    const blocks = departments.flatMap((file) => file.ast.declarations).filter(ast.isDepartment);
    expect(blocks).toHaveLength(7);
    expect(blocks.flatMap((department) => department.roles)).toHaveLength(10);
    expect(countTypes(blocks.flatMap((department) => department.locals))).toEqual({
      Interface: 1,
      System: 2,
    });
    const processes = blocks.flatMap((department) => department.processes);
    expect(
      processes.map((process) => [process.name, process.lanes.length, process.steps.length]),
    ).toEqual([
      ["p2p", 0, 6],
      ["ware_annehmen", 0, 2],
      ["plan_to_produce", 0, 4],
      ["o2c", 2, 6],
      ["auftrag_fax", 0, 1],
    ]);
  });
});

describe("examples/muster-fertigung: linking (spec §4)", () => {
  test("the whole workspace links without diagnostics (no SYN, REF, ID or FILE findings)", () => {
    expect(linked.diagnostics).toEqual([]);
    expect(linked.files.map((file) => file.file)).toEqual(parsed.map((file) => file.file));
  });

  test("every reference resolves to a keyed declaration", () => {
    const references = linked.files.flatMap((file) =>
      AstUtils.streamAst(file.ast)
        .flatMap((node) => AstUtils.streamReferences(node))
        .map((info) => info.reference)
        .filter(isReference)
        .toArray(),
    );
    expect(references.length).toBeGreaterThan(250);
    expect(references.filter((reference) => referenceKey(reference) === undefined)).toEqual([]);
  });

  test("typed namespaces: actor and Stammdaten `kunde`, department and module `vertrieb`", () => {
    expect(targets(linked, "catalog/interfaces.c4v", "kunde")).toEqual(["element:kunde"]);
    expect(targets(linked, "catalog/interfaces.c4v", "lieferant")).toEqual([
      "element:lieferant",
      "data:lieferant",
    ]);
    expect(targets(linked, "departments/vertrieb/vertrieb.c4v", "erp.vertrieb")).toEqual(
      Array(3).fill("element:erp.vertrieb"),
    );
    expect(targets(linked, "catalog/masterdata.c4v", "vertrieb")).toEqual([
      "org:vertrieb",
      "org:vertrieb",
      "org:vertrieb",
      "org:vertrieb",
    ]);
  });

  test("parts by dot path and, inside their system, by bare id", () => {
    expect(target(linked, "catalog/interfaces.c4v", "kunde.kontakt")).toBe("data:kunde.kontakt");
    expect(targets(linked, "departments/produktion/produktion.c4v", "erp.pps")).toEqual(
      Array(3).fill("element:erp.pps"),
    );
    expect(target(linked, "catalog/systems.c4v", "app")).toBe("element:erp.app");
    expect(target(linked, "catalog/systems.c4v", "db")).toBe("element:erp.db");
  });

  test("department-local first, other departments by path", () => {
    const einkauf = "departments/einkauf/einkauf.c4v";
    expect(targets(linked, einkauf, "lieferantenbewertung")).toEqual([
      "element:einkauf.lieferantenbewertung",
      "element:einkauf.lieferantenbewertung",
    ]);
    expect(targets(linked, einkauf, "einkaeufer")).toEqual(
      Array(4).fill("role:einkauf.einkaeufer"),
    );
    expect(target(linked, einkauf, "logistik.lager")).toBe("role:logistik.lager");
    expect(target(linked, einkauf, "erp_edi_bestellung")).toBe("interface:erp_edi_bestellung");
    expect(target(linked, "departments/vertrieb/vertrieb.c4v", "logistik.versand")).toBe(
      "role:logistik.versand",
    );
    // Its role's `uses` and its Excel report's `system` (spec 1.1).
    expect(targets(linked, "departments/produktion/produktion.c4v", "schichtplan")).toEqual([
      "element:produktion.schichtplan",
      "element:produktion.schichtplan",
    ]);
  });
});
