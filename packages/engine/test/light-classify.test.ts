import * as classification from "@c4visual/engine/classify";
import { expect, test, vi } from "vitest";

// Source hosts load modules before bundler tree-shaking. The classifier must not
// evaluate either compiler entry, directly or through another package's barrel.
vi.mock("@c4visual/dsl", () => {
  throw new Error("the lightweight classifier loaded the DSL compiler entry");
});
vi.mock("langium", () => {
  throw new Error("the lightweight classifier loaded Langium");
});

test("the lightweight entry exposes the classifier without loading the compiler", () => {
  expect(Object.keys(classification).sort()).toEqual([
    "FILE_KINDS",
    "WORKSPACE_CONFIG_FILE",
    "classifyFile",
  ]);
  expect(classification.WORKSPACE_CONFIG_FILE).toBe("c4visual.json");
  expect(classification.FILE_KINDS).toEqual([
    "config",
    "catalog",
    "department",
    "bpmn",
    "document",
    "ignored",
  ]);
  expect(classification.classifyFile("c4visual.json")).toEqual({ kind: "config" });
  expect(classification.classifyFile("catalog/systems.c4v")).toEqual({ kind: "catalog" });
  expect(classification.classifyFile("departments/einkauf/einkauf.c4v")).toEqual({
    kind: "department",
    department: "einkauf",
  });
  expect(classification.classifyFile("departments/einkauf/processes/p2p.bpmn")).toEqual({
    kind: "bpmn",
    department: "einkauf",
  });
  expect(classification.classifyFile("catalog/process.bpmn")).toEqual({ kind: "ignored" });
});
