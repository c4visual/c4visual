import type { ElementKey } from "@c4visual/model";
import { type AstNode, AstUtils } from "langium";
import { beforeAll, describe, expect, test } from "vitest";
import { ast, findDeclaration, type LinkedWorkspace } from "../src/index.js";
import {
  compareSourceOrder,
  departmentRelativeName,
  inNamespaces,
  scopeLevelsAt,
  systemParts,
} from "../src/scope-levels.js";
import { fileOf, link } from "./link-helpers.js";

const FILES = {
  "catalog/systems.c4v": `system erp "ERP" {
  container app "App" {
    component api "API"
  }
  module pps "PPS"
  container db "DB"
}

actor kunde "Kunde"
`,
  "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in"

  local system tabelle "Tabelle" {
    container blatt "Blatt"
  }
}
`,
};

// Linked in `beforeAll`: a link at collection time would fail the whole file, outside
// every test and hook timeout.
let linked: LinkedWorkspace;
beforeAll(async () => {
  linked = await link(FILES);
});

function node(key: ElementKey): AstNode {
  const found = findDeclaration(linked, key)?.node;
  if (found === undefined) throw new Error(`no ${key}`);
  return found;
}

/** The levels at `key`, as their kind and system or department id. */
function levelsAt(key: ElementKey): string[] {
  return scopeLevelsAt(node(key)).map((level) =>
    level.kind === "system"
      ? `system ${level.system.name}`
      : level.kind === "department"
        ? `department ${level.department}`
        : "global",
  );
}

describe("scopeLevelsAt", () => {
  test("is the global level alone outside systems and departments", () => {
    expect(levelsAt("element:kunde")).toEqual(["global"]);
  });

  test("starts with the system's parts inside a system block", () => {
    expect(levelsAt("element:erp")).toEqual(["system erp", "global"]);
    expect(levelsAt("element:erp.app.api")).toEqual(["system erp", "global"]);
  });

  test("has the department level inside a department block, after a local system's parts", () => {
    expect(levelsAt("role:einkauf.einkaeufer")).toEqual(["department einkauf", "global"]);
    expect(levelsAt("element:einkauf.tabelle.blatt")).toEqual([
      "system tabelle",
      "department einkauf",
      "global",
    ]);
  });

  test("has no department level when the department id did not parse", async () => {
    const malformed = await link({
      "departments/einkauf/einkauf.c4v": `department "Einkauf" {
  role einkaeufer "Einkäufer/in"
}
`,
    });
    const root = fileOf(malformed, "departments/einkauf/einkauf.c4v").ast;
    const department = AstUtils.streamAst(root).find(ast.isDepartment);
    expect(department).toBeDefined();
    const role = AstUtils.streamAst(root).find(ast.isRole);
    expect(role).toBeDefined();
    if (department === undefined || role === undefined) return;
    expect(department.name).toBeUndefined();
    expect(scopeLevelsAt(role).map((level) => level.kind)).toEqual(["global"]);
  });
});

describe("systemParts", () => {
  test("lists the modules, then each container followed by its components, relative to the system", () => {
    const erp = node("element:erp");
    if (!ast.isSystem(erp)) throw new Error("erp is no system");
    expect(systemParts(erp).map((part) => part.name)).toEqual(["pps", "app", "app.api", "db"]);
  });
});

describe("departmentRelativeName", () => {
  test("is the path relative to the department, or undefined outside it", () => {
    expect(departmentRelativeName("einkauf", "einkauf.tabelle.blatt")).toBe("tabelle.blatt");
    expect(departmentRelativeName("einkauf", "einkaufsliste")).toBeUndefined();
    expect(departmentRelativeName("einkauf", "vertrieb.innendienst")).toBeUndefined();
  });
});

describe("inNamespaces", () => {
  test("accepts the reference type's namespaces, every namespace without a type", () => {
    expect(inNamespaces("Role", "Performer")).toBe(true);
    expect(inNamespaces("Actor", "Performer")).toBe(true);
    expect(inNamespaces("Role", "ArchitectureElement")).toBe(false);
    expect(inNamespaces("Role", undefined)).toBe(true);
  });
});

describe("compareSourceOrder", () => {
  test("orders by file path in code units, then position", () => {
    const positions = [
      { file: "departments/a.c4v", offset: 5 },
      { file: "catalog/z.c4v", offset: 40 },
      { file: "catalog/z.c4v", offset: 3 },
      { file: "Catalog/b.c4v", offset: 9 },
    ];
    expect(positions.sort(compareSourceOrder)).toEqual([
      { file: "Catalog/b.c4v", offset: 9 },
      { file: "catalog/z.c4v", offset: 3 },
      { file: "catalog/z.c4v", offset: 40 },
      { file: "departments/a.c4v", offset: 5 },
    ]);
  });
});
