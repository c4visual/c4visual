import type { AstNode } from "langium";
import { describe, expect, test } from "vitest";
import { ast, referencePosition } from "../src/index.js";
import { link, linkClean, only, summary, target } from "./link-helpers.js";

// The accepted kinds per reference position (spec §16): C4V-REF-002 for a target of the wrong
// kind, C4V-REF-001 for an unknown target, with "did you mean …?".

/** A small workspace in a file outside catalog/ and departments/, so no placement rules apply. */
const declarations = `
company muster "Muster" {
  legalEntity le "Legal Entity"
  site werk_a "Werk A" { legalEntity le }
}
actor kunde "Kunde"
system erp "ERP" {
  external
  module m "Modul"
  container app "App" { component api "API" }
}
masterData material "Material" { group g "Gruppe" { leading erp } }
transactionData auftrag "Auftrag"
interface erp_kunde erp -> kunde "Kunde" { carries material.g }
capability cap "Capability"
zone z "Zone" { site werk_a }
asset a "Asset" { zone z }
department d "D" {
  role r "Rolle"
}`;

async function wrongKinds(text: string): Promise<unknown[]> {
  const workspace = await link({ "model/declarations.c4v": declarations, "model/test.c4v": text });
  expect(only(workspace, "C4V-REF-001")).toEqual([]);
  return only(workspace, "C4V-REF-002").map((diagnostic) => {
    const { params } = diagnostic as { params: Record<string, unknown> };
    return [params.keyword, params.reference, params.kind, params.expected];
  });
}

describe("C4V-REF-002: wrong kind (spec §16)", () => {
  test("the declarations themselves link cleanly", async () => {
    await linkClean({ "model/declarations.c4v": declarations });
  });

  test("organization: legalEntity, owner, sites, partOf, maintainedBy, site", async () => {
    expect(
      await wrongKinds(`
        company c "C" { site s "S" { legalEntity werk_a } }
        system s1 "S1" { owner werk_a  sites le }
        masterData md "MD" { leading erp  maintainedBy le }
        zone z2 "Z2" { site d }
        department d2 "D2" { partOf werk_a }`),
    ).toEqual([
      ["legalEntity", "werk_a", "site", ["legalEntity"]],
      ["owner", "werk_a", "site", ["department"]],
      ["sites", "le", "legalEntity", ["site"]],
      ["maintainedBy", "le", "legalEntity", ["department"]],
      ["site", "d", "department", ["site"]],
      ["partOf", "werk_a", "site", ["department"]],
    ]);
  });

  test("systems: supports, relationships, leading, origin, middleware, consumers, uses", async () => {
    expect(
      await wrongKinds(`
        system s1 "S1" {
          external
          supports cap
          container x "X"
          x -> erp
          x -> kunde
        }
        masterData md "MD" { leading kunde  consumers erp.app.api, kunde }
        transactionData t "T" { origin erp.app }
        interface i erp -> erp.m "I" { middleware a }
        actor k2 "K2" { uses z }`),
    ).toEqual([
      ["->", "erp", "system", ["module", "container", "component"]],
      ["->", "kunde", "actor", ["module", "container", "component"]],
      ["leading", "kunde", "actor", ["system", "module"]],
      ["consumers", "erp.app.api", "component", ["system", "module", "container", "asset"]],
      ["consumers", "kunde", "actor", ["system", "module", "container", "asset"]],
      ["origin", "erp.app", "container", ["system", "module"]],
      ["middleware", "a", "asset", ["system", "module"]],
      ["uses", "z", "zone", ["system", "module", "container", "asset"]],
    ]);
  });

  test("interfaces: endpoints and carries", async () => {
    expect(
      await wrongKinds(`
        interface i1 z -> erp.app.api "I1" { carries material, material.g, auftrag }
        asset a2 "A2" { zone erp }`),
    ).toEqual([
      ["interface", "z", "zone", ["system", "module", "container", "component", "asset", "actor"]],
      ["zone", "erp", "system", ["zone"]],
    ]);
  });

  test("processes: lanes and step attributes", async () => {
    expect(
      await wrongKinds(`
        department d2 "D2" {
          process p "P" {
            lane L1 { role kunde }
            lane L2 { role d }
            lane L3 { actor erp }
            lane L4 { department werk_a }
            step s "S" { system erp.app  role werk_a }
            step t "T" { role kunde }
            step u "U" { role d }
            step v "V" { role d.r }
          }
        }`),
    ).toEqual([
      ["role", "kunde", "actor", ["role"]],
      ["role", "d", "department", ["role"]],
      ["actor", "erp", "system", ["actor"]],
      ["department", "werk_a", "site", ["department"]],
      ["system", "erp.app", "container", ["system", "module"]],
      ["role", "werk_a", "site", ["role", "actor", "department"]],
    ]);
  });

  test("a declaration of another namespace is a wrong kind, not an unknown reference", async () => {
    expect(
      await wrongKinds(`
        system s1 "S1" { external  supports material  owner erp }
        department d2 "D2" {
          role r2 "R2" { uses d.r }
          process p "P" {
            capabilities erp_kunde
            step s "S" { reads erp  writes cap  via auftrag  calls erp }
          }
        }`),
    ).toEqual([
      ["supports", "material", "masterData", ["capability"]],
      ["owner", "erp", "system", ["department"]],
      ["uses", "d.r", "role", ["system", "module", "container", "asset"]],
      ["capabilities", "erp_kunde", "interface", ["capability"]],
      ["reads", "erp", "system", ["masterData", "group", "transactionData"]],
      ["writes", "cap", "capability", ["masterData", "group", "transactionData"]],
      ["via", "auftrag", "transactionData", ["interface"]],
      ["calls", "erp", "system", ["process"]],
    ]);
  });

  test("with a suggestion when an element of an accepted kind is close", async () => {
    const workspace = await link({
      "catalog/systems.c4v": `system erp "ERP" { external  module einkauf "Einkauf" }`,
      "departments/einkauf/einkauf.c4v": `
        department einkauf "Einkauf" { role r "R" { uses einkauf } }`,
    });
    expect(summary(workspace.diagnostics)).toEqual([
      {
        code: "C4V-REF-002",
        params: {
          reference: "einkauf",
          kind: "department",
          keyword: "uses",
          expected: ["system", "module", "container", "asset"],
          named: "org:einkauf",
          suggestion: "erp.einkauf",
        },
        at: "departments/einkauf/einkauf.c4v:1:57",
        target: "role:einkauf.r",
      },
    ]);
  });

  test("a target of the wrong kind still resolves (for the model builder)", async () => {
    const workspace = await link({
      "model/declarations.c4v": declarations,
      "model/test.c4v": `masterData md "MD" { leading kunde }`,
    });
    expect(target(workspace, "model/test.c4v", "kunde")).toBe("element:kunde");
  });

  test("the diagnostic sits on the reference and targets the enclosing element", async () => {
    const workspace = await link({
      "model/declarations.c4v": declarations,
      "model/test.c4v": `masterData md "MD" {\n  group g "G" { leading kunde }\n}`,
    });
    expect(workspace.diagnostics).toEqual([
      {
        code: "C4V-REF-002",
        severity: "error",
        params: {
          reference: "kunde",
          kind: "actor",
          keyword: "leading",
          expected: ["system", "module"],
          named: "element:kunde",
        },
        target: "data:md.g",
        source: {
          file: "model/test.c4v",
          range: { start: { line: 1, character: 24 }, end: { line: 1, character: 29 } },
        },
      },
    ]);
  });

  test("the hint param named: the key of the declaration the text names", async () => {
    const workspace = await link({
      "model/declarations.c4v": declarations,
      "model/test.c4v": `
        system s1 "S1" {
          container c "C"
          c -> erp
        }
        actor k2 "K2" { uses material.g, kunde, d.r, cap }
        department d2 "D2" {
          local masterData liste "Liste" { group blatt "Blatt" }
          uses liste.blatt, d2
        }
        department d3 "D3" { uses d2.liste.blatt }`,
    });
    expect(only(workspace, "C4V-REF-001")).toEqual([]);
    expect(
      only(workspace, "C4V-REF-002").map((diagnostic) => {
        const { params } = diagnostic as { params: Record<string, unknown> };
        return [params.reference, params.named];
      }),
    ).toEqual([
      // Resolved in the position's namespace, but of a kind it rejects.
      ["erp", "element:erp"],
      // Declared in another namespace only, as the check looks the text up.
      ["material.g", "data:material.g"],
      ["kunde", "element:kunde"],
      ["d.r", "role:d.r"],
      ["cap", "capability:cap"],
      // Department-relative and by the full path: the same key.
      ["liste.blatt", "data:d2.liste.blatt"],
      ["d2", "org:d2"],
      ["d2.liste.blatt", "data:d2.liste.blatt"],
    ]);
  });

  test("accepted kinds of every position link cleanly", async () => {
    await linkClean({
      "model/declarations.c4v": declarations,
      "model/test.c4v": `
        system s1 "S1" {
          owner d
          sites werk_a
          supports cap
          module m1 "M1" { supports cap }
          container x "X" { component y "Y" }
          m1 -> x
          x.y -> x
        }
        masterData md "MD" {
          owner d
          group g1 "G1" { leading erp  maintainedBy d  consumers erp, erp.m, erp.app, a }
          group g2 "G2" { leading erp.m }
        }
        transactionData t "T" { origin erp.m }
        interface i1 erp.app.api <-> kunde "I1" { middleware erp.m  carries material, material.g, auftrag  owner d }
        interface i2 a -> erp.m "I2" {}
        actor k2 "K2" { uses erp, erp.m, erp.app, a }
        department d2 "D2" {
          partOf d
          process p "P" {
            capabilities cap
            lane L1 { role d.r }
            lane L2 { actor kunde }
            lane L3 { department d }
            step s "S" { system erp.m  reads material  writes auftrag  via i1  role d.r }
            step t "T" { system erp  role kunde }
            step u "U" { role d  calls p2 }
          }
          process p2 "P2" {}
        }`,
    });
  });
});

describe("C4V-REF-001: unknown reference", () => {
  test("with the closest known path as suggestion, among the accepted kinds", async () => {
    const workspace = await link({
      "model/declarations.c4v": declarations,
      "model/test.c4v": `
        system s1 "S1" { external  supports capp }
        masterData md "MD" { leading ERP  consumers erp.ap }
        actor k2 "K2" { uses erp.api }
        department d2 "D2" { process p "P" { lane L { role r } } }`,
    });
    expect(
      only(workspace, "C4V-REF-001").map(
        (diagnostic) => (diagnostic as { params: unknown }).params,
      ),
    ).toEqual([
      { reference: "capp", suggestion: "cap" },
      { reference: "ERP", suggestion: "erp" },
      { reference: "erp.ap", prefix: "element:erp", suggestion: "erp.app" },
      // `erp.app.api` is a component, which `uses` does not accept.
      { reference: "erp.api", prefix: "element:erp", suggestion: "erp.app" },
      { reference: "r", suggestion: "d.r" },
    ]);
  });

  test("without a suggestion when nothing is close", async () => {
    const workspace = await link({
      "model/declarations.c4v": declarations,
      "model/test.c4v": `actor k2 "K2" { uses buchhaltung }`,
    });
    expect(workspace.diagnostics).toEqual([
      {
        code: "C4V-REF-001",
        severity: "error",
        params: { reference: "buchhaltung" },
        target: "element:k2",
        source: {
          file: "model/test.c4v",
          range: { start: { line: 0, character: 21 }, end: { line: 0, character: 32 } },
        },
      },
    ]);
  });

  test("a dot path is reported once, as written", async () => {
    const workspace = await link({
      "model/declarations.c4v": declarations,
      "model/test.c4v": `actor k2 "K2" { uses erp . nix }`,
    });
    expect(only(workspace, "C4V-REF-001")).toEqual([
      {
        code: "C4V-REF-001",
        params: { reference: "erp.nix", prefix: "element:erp" },
        at: "model/test.c4v:0:21",
        target: "element:k2",
      },
    ]);
  });

  test("the hint param prefix: the key the longest resolving prefix names", async () => {
    const workspace = await link({
      "model/declarations.c4v": declarations,
      "model/test.c4v": `
        system s1 "S1" {
          container c "C"
          c.x -> c
        }
        actor k2 "K2" { uses erp.app.x.y, erp.x.y, nix.y, muster.y }
        interface i2 erp -> kunde "I2" { carries material.x }
        department d2 "D2" { process p "P" { lane L { role d.x } } }`,
    });
    expect(
      only(workspace, "C4V-REF-001").map((diagnostic) => {
        const { params } = diagnostic as { params: Record<string, unknown> };
        return [params.reference, params.prefix];
      }),
    ).toEqual([
      // Inside the system: the relative path of its part.
      ["c.x", "element:s1.c"],
      ["erp.app.x.y", "element:erp.app"],
      ["erp.x.y", "element:erp"],
      ["nix.y", undefined],
      // The company is no element: `uses` looks up elements only.
      ["muster.y", undefined],
      // The prefix in the reference's namespaces: the masterData, a department for a role.
      ["material.x", "data:material"],
      ["d.x", "org:d"],
    ]);
  });

  test("the hint param prefix of a field path's start: its object, as `from` names it", async () => {
    const workspace = await link({
      "model/declarations.c4v": declarations,
      "model/test.c4v": `
        transactionData position "Position" {
          partOf auftrag
          field menge "Menge" { type quantity }
        }
        department d2 "D2" {
          measure m "M" {
            from auftrag.fehlt
            time auftrag.fehlt
            by material.g.fehlt
            where position.fehlt in "A"
          }
        }
        schema s "dbo" { table t "T" { column c "C" { maps auftrag.fehlt } } }`,
    });
    expect(
      only(workspace, "C4V-REF-001").map((diagnostic) => {
        const { params } = diagnostic as { params: Record<string, unknown> };
        return [params.reference, params.prefix];
      }),
    ).toEqual([
      ["auftrag.fehlt", "data:auftrag"],
      ["auftrag.fehlt", "data:auftrag"],
      // A group is a prefix too, as in `from material.g.fehlt`.
      ["material.g.fehlt", "data:material.g"],
      ["position.fehlt", "data:position"],
      ["auftrag.fehlt", "data:auftrag"],
    ]);
  });
});

describe("accepted-kinds table", () => {
  test("every reference of the grammar has a position", () => {
    const missing: string[] = [];
    for (const type of ast.reflection.getAllTypes()) {
      const properties = Object.values(ast.reflection.getTypeMetaData(type).properties);
      if (!properties.some((property) => property.referenceType !== undefined)) continue;
      const containers =
        type === ast.RoleStatement.$type ? [ast.Lane.$type, ast.Step.$type] : [undefined];
      for (const container of containers) {
        const node = { $type: type, $container: container && { $type: container } };
        if (referencePosition(node as unknown as AstNode) === undefined) missing.push(type);
      }
    }
    expect(missing).toEqual([]);
  });
});
