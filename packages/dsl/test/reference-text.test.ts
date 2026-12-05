import { readdirSync, readFileSync } from "node:fs";
import type { ElementKey } from "@c4visual/model";
import { type AstNode, AstUtils, isReference } from "langium";
import { beforeAll, describe, expect, test } from "vitest";
import {
  ast,
  createWorkspaceEdit,
  findDeclaration,
  insertStatement,
  type KeyedDeclaration,
  type LinkedWorkspace,
  linkWorkspace,
  promotedKeys,
  type ReferenceSite,
  type ReferenceType,
  referenceKey,
  referenceText,
  resolveReferenceText,
} from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { link, target } from "./link-helpers.js";

const SYSTEMS = "catalog/systems.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const PRODUKTION = "departments/produktion/produktion.c4v";

/**
 * Catalog `dms` and `erp`, shadowed inside einkauf by its local `dms` and inside produktion by its
 * local `erp`; an actor `kunde` that a role `kunde` of einkauf shadows for performers only.
 */
const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: `system erp "ERP" {
  module pps "PPS"
  container app "App" {
    component api "API"
  }
  container db "DB"
  app -> db
}

system dms "DMS" {}

actor kunde "Kunde"
`,
  [EINKAUF]: `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in"
  role kunde "Kundenbetreuung"

  local system dms "DMS-Ablage" {
    container share "Freigabe"
  }

  process p2p "Procure-to-Pay" {
    step bestellen "Bestellen" {
      role einkaeufer
    }
  }
}
`,
  [VERTRIEB]: `department vertrieb "Vertrieb" {
  role innendienst "Innendienst"
}
`,
  [PRODUKTION]: `department produktion "Produktion" {
  local system erp "Excel-ERP" {}
}
`,
};

// Linked in `beforeAll`: a link at collection time would fail the whole file, outside
// every test and hook timeout.
let linked: LinkedWorkspace;
beforeAll(async () => {
  linked = await link(FILES);
});

/** The node of `key`, as the place a reference is written. */
function node(workspace: LinkedWorkspace, key: ElementKey): AstNode {
  const found = findDeclaration(workspace, key)?.node;
  if (found === undefined) throw new Error(`no ${key}`);
  return found;
}

function textAt(at: ElementKey, key: ElementKey, type?: ReferenceType): unknown {
  const site: ReferenceSite =
    type === undefined ? { node: node(linked, at) } : { node: node(linked, at), type };
  return referenceText(linked, site, key);
}

describe("referenceText", () => {
  test("is the full path outside departments and systems", () => {
    expect(textAt("org:vertrieb", "element:erp")).toBe("erp");
    expect(textAt("org:vertrieb", "element:erp.pps")).toBe("erp.pps");
    expect(textAt("org:vertrieb", "element:erp.app.api")).toBe("erp.app.api");
    expect(textAt("element:dms", "element:erp.pps")).toBe("erp.pps");
  });

  test("is relative to the system inside its block", () => {
    expect(textAt("element:erp", "element:erp.pps")).toBe("pps");
    expect(textAt("element:erp.app", "element:erp.app.api")).toBe("app.api");
    expect(textAt("element:erp.db", "element:erp.db")).toBe("db");
  });

  test("is relative to the department inside it, department-local first", () => {
    expect(textAt("org:einkauf", "role:einkauf.einkaeufer")).toBe("einkaeufer");
    expect(textAt("role:einkauf.einkaeufer", "element:einkauf.dms")).toBe("dms");
    expect(textAt("process:p2p", "element:einkauf.dms.share")).toBe("dms.share");
    expect(textAt("org:vertrieb", "role:einkauf.einkaeufer")).toBe("einkauf.einkaeufer");
    expect(textAt("org:vertrieb", "element:einkauf.dms")).toBe("einkauf.dms");
  });

  test("fails with shadowed_reference when a department-local id hides the key", () => {
    expect(textAt("org:einkauf", "element:dms")).toEqual({
      reason: "shadowed_reference",
      params: { element: "element:dms" },
    });
    expect(textAt("role:einkauf.einkaeufer", "element:dms")).toMatchObject({
      reason: "shadowed_reference",
    });
    expect(textAt("org:produktion", "element:erp")).toMatchObject({ reason: "shadowed_reference" });
    // The local `erp` has no part `pps`, so the full path still reaches the catalog's.
    expect(textAt("org:produktion", "element:erp.pps")).toBe("erp.pps");
    // Outside the department the catalog id is free again.
    expect(textAt("org:vertrieb", "element:dms")).toBe("dms");
  });

  test("declarations in `without` are resolved as if they were gone", () => {
    const local = node(linked, "element:einkauf.dms");
    const without = new Set<AstNode>(AstUtils.streamAst(local));
    const site = { node: node(linked, "role:einkauf.einkaeufer") };
    expect(referenceText(linked, site, "element:dms", { without })).toBe("dms");
    const typed = { ...site, type: "ArchitectureElement" as const };
    expect(resolveReferenceText(linked, typed, "dms")).toBe(local);
    expect(resolveReferenceText(linked, typed, "dms", { without })).toBe(
      node(linked, "element:dms"),
    );
    // The local's part is gone as well.
    expect(resolveReferenceText(linked, typed, "dms.share", { without })).toBeUndefined();
  });

  test("a promoted declaration resolves under its new path, its old key is gone", () => {
    // The local `erp` of produktion, promoted as `excel_erp` (its id is taken in the catalog).
    const local = node(linked, "element:produktion.erp");
    const promoted = { declaration: local as KeyedDeclaration, id: "excel_erp" };
    const at = (key: ElementKey) => ({ node: node(linked, key) });
    expect(referenceText(linked, at("org:produktion"), "element:excel_erp", { promoted })).toBe(
      "excel_erp",
    );
    expect(referenceText(linked, at("org:vertrieb"), "element:excel_erp", { promoted })).toBe(
      "excel_erp",
    );
    // Inside produktion the catalog's `erp` is no longer hidden.
    expect(referenceText(linked, at("org:produktion"), "element:erp", { promoted })).toBe("erp");
    expect(
      referenceText(linked, at("org:produktion"), "element:produktion.erp", { promoted }),
    ).toEqual({ reason: "not_found", params: { element: "element:produktion.erp" } });
    // A site inside it resolves the new path, and its old path no longer.
    const inside = { node: local, type: "ArchitectureElement" as const };
    expect(resolveReferenceText(linked, inside, "excel_erp", { promoted })).toBe(local);
    expect(resolveReferenceText(linked, inside, "produktion.erp", { promoted })).toBeUndefined();
    // Parts follow: a promoted system's part by its new full path.
    const dms = {
      declaration: node(linked, "element:einkauf.dms") as KeyedDeclaration,
      id: "ablage",
    };
    expect(
      referenceText(linked, at("org:einkauf"), "element:ablage.share", { promoted: dms }),
    ).toBe("ablage.share");
    expect(promotedKeys(dms)).toEqual(
      new Map([
        [dms.declaration, "element:ablage"],
        [node(linked, "element:einkauf.dms.share"), "element:ablage.share"],
      ]),
    );
  });

  test("shadowing depends on the position's type: a role hides an actor for performers only", () => {
    expect(textAt("process:p2p", "element:kunde", "Performer")).toMatchObject({
      reason: "shadowed_reference",
    });
    expect(textAt("process:p2p", "element:kunde", "ArchitectureElement")).toBe("kunde");
    expect(textAt("process:p2p", "role:einkauf.kunde")).toBe("kunde");
  });

  test("fails with not_found for an undeclared key and wrong_kind for another type", () => {
    expect(textAt("org:vertrieb", "element:nope")).toEqual({
      reason: "not_found",
      params: { element: "element:nope" },
    });
    // A process is referenced by `triggers` and `notTriggers` (spec 1.3), by its global id.
    expect(textAt("org:vertrieb", "process:p2p")).toBe("p2p");
    expect(textAt("org:vertrieb", "process:p2p", "DataElement")).toMatchObject({
      reason: "wrong_kind",
    });
    expect(textAt("org:vertrieb", "role:einkauf.einkaeufer", "DataElement")).toMatchObject({
      reason: "wrong_kind",
    });
  });

  test("the text resolves to the key after relinking, and a shadowed text would not", async () => {
    const write = (department: ElementKey, key: ElementKey) =>
      roundTrip(
        FILES,
        (workspace) => {
          const block = node(workspace, department);
          const text = referenceText(workspace, { node: block }, key);
          if (typeof text !== "string") throw new Error(text.reason);
          const file = findDeclaration(workspace, department)?.file ?? "";
          return createWorkspaceEdit({
            files: [{ file, edits: insertStatement(block, `uses ${text}`) }],
          });
        },
        { idempotent: false },
      );

    const inVertrieb = await write("org:vertrieb", "element:einkauf.dms");
    expect(target(inVertrieb.linked, VERTRIEB, "einkauf.dms")).toBe("element:einkauf.dms");
    const inEinkauf = await write("org:einkauf", "element:erp.pps");
    expect(target(inEinkauf.linked, EINKAUF, "erp.pps")).toBe("element:erp.pps");

    // What `shadowed_reference` protects against: `dms` written in einkauf is the local one.
    const shadowed = await link({
      ...FILES,
      [EINKAUF]: (FILES[EINKAUF] ?? "").replace(
        'role einkaeufer "Einkäufer/in"',
        'role einkaeufer "Einkäufer/in" { uses dms }',
      ),
    });
    expect(target(shadowed, EINKAUF, "dms")).toBe("element:einkauf.dms");
  });
});

describe("examples/muster-fertigung", () => {
  const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
  const sources: [string, string][] = readdirSync(workspace, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => name.endsWith(".c4v"))
    .sort()
    .map((name) => [name, readFileSync(new URL(name, workspace), "utf8")]);

  test("resolveReferenceText resolves every written reference as the linker did", async () => {
    const example = await linkWorkspace(sources);
    let count = 0;
    for (const { ast: root } of example.files) {
      for (const container of AstUtils.streamAst(root)) {
        for (const info of AstUtils.streamReferences(container)) {
          if (!isReference(info.reference)) continue;
          const type = ast.reflection.getReferenceType(info) as ReferenceType;
          const site = { node: container, type };
          const key = referenceKey(info.reference);
          // A field path's `<line>.<header>` start (spec 1.1) resolves to the line's `partOf`
          // statement; the text names the header. No planner writes that form: `<header>.<field>`
          // is the same path.
          const ref = info.reference.ref;
          const header = ast.isHeaderStatement(ref);
          expect(resolveReferenceText(example, site, info.reference.$refText)).toBe(
            header ? ref.target?.ref : ref,
          );
          // The shortest text is never longer than what the author wrote, and resolves to the key.
          if (key === undefined || header) continue;
          const text = referenceText(example, site, key);
          if (typeof text !== "string") throw new Error(`${key}: ${text.reason}`);
          expect(text.length).toBeLessThanOrEqual(info.reference.$refText.length);
          expect(resolveReferenceText(example, site, text)).toBe(info.reference.ref);
          count++;
        }
      }
    }
    expect(count).toBeGreaterThan(200);
  });
});
