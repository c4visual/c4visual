import { classifyFile, compile, type FileClassification } from "@c4visual/engine";
import { describe, expect, test } from "vitest";
import { fileSet, summary } from "./helpers";

// Spec §3: the folder and the extension decide what a file is.
describe("classifyFile", () => {
  test.each<[string, FileClassification]>([
    ["c4visual.json", { kind: "config" }],
    ["catalog/systems.c4v", { kind: "catalog" }],
    ["catalog/it/ot/zones.c4v", { kind: "catalog" }],
    ["departments/einkauf/einkauf.c4v", { kind: "department", department: "einkauf" }],
    ["departments/einkauf/prozesse/p2p.c4v", { kind: "department", department: "einkauf" }],
    ["departments/vertrieb/processes/order-to-cash.bpmn", { kind: "bpmn", department: "vertrieb" }],
    ["departments/vertrieb/o2c.bpmn", { kind: "bpmn", department: "vertrieb" }],
    // the texts of documents (spec 1.6)
    ["catalog/README.md", { kind: "document" }],
    ["departments/einkauf/anleitungen/bestellen.md", { kind: "document" }],
  ])("%s", (path, expected) => {
    expect(classifyFile(path)).toEqual(expected);
  });

  test.each([
    "README.md",
    "docs/catalog/README.md",
    "catalog/README.MD",
    "departments/README.md",
    "departments/ein-kauf/README.md",
    "departments/einkauf/logo.png",
    // .c4v and .bpmn files outside the layout
    "model.c4v",
    "departments/einkauf.c4v",
    "departments//x.c4v",
    "catalog/o2c.bpmn",
    "process.bpmn",
    "other/catalog/systems.c4v",
    // case-sensitive
    "Catalog/systems.c4v",
    "catalog/systems.C4V",
    "C4visual.json",
    // c4visual.json only at the root
    "catalog/c4visual.json",
    "departments/einkauf/c4visual.json",
  ])("%s is ignored", (path) => {
    expect(classifyFile(path)).toEqual({ kind: "ignored" });
  });
});

describe("compile: which files take part", () => {
  test("ignored files and texts are not parsed, even when they are not valid; a .c4v one is reported", async () => {
    const result = await compile(
      fileSet({
        "catalog/org.c4v": `company muster "Muster GmbH" { }`,
        "model.c4v": "this is not { valid",
        "catalog/README.md": "# Katalog {",
        "departments/notes.c4v": "nor { is this",
      }),
    );
    expect(summary(result.diagnostics)).toEqual([
      "warning C4V-FILE-006 - @departments/notes.c4v:0:0-0:0",
      "warning C4V-FILE-006 - @model.c4v:0:0-0:0",
    ]);
    expect(result.stats.files).toEqual({
      config: 1,
      catalog: 1,
      department: 0,
      bpmn: 0,
      document: 0,
      ignored: 2,
    });
  });

  test("a BPMN file outside a department folder is not part of the workspace (PR-001, FILE-006)", async () => {
    const result = await compile(
      fileSet({
        "catalog/org.c4v": `company muster "Muster GmbH" { }`,
        "catalog/o2c.bpmn": "<definitions/>",
        "departments/vertrieb/vertrieb.c4v": [
          `department vertrieb "Vertrieb" {`,
          `  process o2c "Order-to-Cash" {`,
          `    bpmn "../../catalog/o2c.bpmn"`,
          `  }`,
          `}`,
        ].join("\n"),
      }),
    );
    expect(summary(result.diagnostics)).toEqual([
      "warning C4V-FILE-006 - @catalog/o2c.bpmn:0:0-0:0",
      "error C4V-PR-001 process:o2c @departments/vertrieb/vertrieb.c4v:1:10-1:13",
    ]);
    expect(result.diagnostics[1]?.params).toEqual({
      process: "process:o2c",
      file: "catalog/o2c.bpmn",
    });
  });
});
