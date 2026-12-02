import { deriveView, type LandscapeRequest } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { exampleDiagnostics, exampleModel } from "./example";
import { outline } from "./outline";
import { landscape } from "./request";

// Graph-structure snapshots of the example workspace (no positions). Review a changed snapshot
// like code: it shows exactly what a view draws.

const cases: readonly [string, Partial<LandscapeRequest>][] = [
  ["L0 by department (Key user)", { level: "L0", grouping: "department" }],
  ["L0 by site (Key user)", { level: "L0", grouping: "site" }],
  ["L0 by ISA-95 level (Key user)", { level: "L0", grouping: "isa95" }],
  ["L0 by ISA-95 level (Management)", { level: "L0", grouping: "isa95", audience: "management" }],
  ["L1 department Einkauf (Key user)", { level: "L1", focus: "org:einkauf" }],
  [
    "L1 department Vertrieb (Management)",
    { level: "L1", focus: "org:vertrieb", audience: "management" },
  ],
  ["L1 site Werk B (Key user)", { level: "L1", grouping: "site", focus: "org:werk_b" }],
  ["L2 system context MES (Key user)", { level: "L2", focus: "element:mes" }],
  [
    "L2 system context ERP (Expert, ISA-95)",
    { level: "L2", grouping: "isa95", focus: "element:erp", audience: "expert" },
  ],
  ["L3 ERP modules (Key user)", { level: "L3", focus: "element:erp" }],
  [
    "L3 ERP containers (Expert)",
    { level: "L3", grouping: "isa95", focus: "element:erp", audience: "expert" },
  ],
];

describe("landscape structure of the example workspace", () => {
  for (const [name, request] of cases) {
    test(name, () => {
      const graph = deriveView(exampleModel(), landscape(request), exampleDiagnostics());
      expect(outline(graph)).toMatchSnapshot();
    });
  }
});
