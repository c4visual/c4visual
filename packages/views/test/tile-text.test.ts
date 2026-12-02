// What a capability tile shows under its name (`tileText`), from the approved designs
// `Capabilities` (coverage: systems, then processes) and `CapabilitiesLocal` (other facets: the
// bucket, then the systems).
import type { LandscapeKey } from "@c4visual/model";
import {
  deriveView,
  type HeatmapColorBy,
  tileText,
  type ViewElementRefs,
  type ViewHeatmapBucket,
  type ViewNode,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { exampleDiagnostics, exampleModel, exampleStepSequences } from "./example";
import { heatmap } from "./request";

const REFS: ViewElementRefs = {
  "element:cad": { kind: "system", name: "CAD" },
  "element:erp": { kind: "system", name: "ERP" },
  "element:erp.einkauf": { kind: "module", name: "Einkauf", system: "element:erp" as LandscapeKey },
  "element:erp.vertrieb": {
    kind: "module",
    name: "Vertrieb",
    system: "element:erp" as LandscapeKey,
  },
  "element:lvs": { kind: "system", name: "LVS" },
  "process:o2c": { kind: "process", name: "Order-to-Cash" },
  "process:p2p": { kind: "process", name: "Procure-to-Pay" },
};

function tile(supportedBy: string[], processes: string[] = []): Pick<ViewNode, "details"> {
  return {
    details: {
      ...(supportedBy.length > 0 ? { supportedBy: supportedBy as LandscapeKey[] } : {}),
      ...(processes.length > 0 ? { processes: processes as never } : {}),
    },
  };
}

const bucket = (value: string, key: string): Pick<ViewHeatmapBucket, "value" | "label"> => ({
  value,
  label: { key },
});
const SINGLE = bucket("single", "views.heatmap.coverage.single");
const OVERLAP = bucket("overlap", "views.heatmap.coverage.overlap");
const GAP = bucket("gap", "views.heatmap.coverage.gap");

describe("tileText by coverage", () => {
  test("one system: its name, a module after its system; then the process", () => {
    expect(
      tileText(tile(["element:erp.vertrieb"], ["process:o2c"]), "coverage", SINGLE, REFS),
    ).toEqual({
      second: { kind: "systems", names: ["ERP · Vertrieb"] },
      third: {
        kind: "processes",
        label: { key: "views.heatmap.tile.processes", params: { count: 1 } },
        names: ["Order-to-Cash"],
      },
    });
    // two modules of one system are one system: no count
    expect(
      tileText(tile(["element:erp.einkauf", "element:erp.vertrieb"]), "coverage", SINGLE, REFS),
    ).toEqual({ second: { kind: "systems", names: ["ERP · Einkauf", "ERP · Vertrieb"] } });
  });

  test("several systems: the count of distinct systems, then every name in key order", () => {
    const text = tileText(
      tile(
        ["element:erp.einkauf", "element:erp.vertrieb", "element:lvs"],
        ["process:o2c", "process:p2p"],
      ),
      "coverage",
      OVERLAP,
      REFS,
    );
    expect(text.second).toEqual({
      kind: "systems",
      label: { key: "views.heatmap.tile.systems", params: { count: 2 } },
      names: ["ERP · Einkauf", "ERP · Vertrieb", "LVS"],
    });
    expect(text.third).toEqual({
      kind: "processes",
      label: { key: "views.heatmap.tile.processes", params: { count: 2 } },
      names: ["Order-to-Cash", "Procure-to-Pay"],
    });
  });

  test("the gap: 'Lücke: kein System', no process line without processes", () => {
    expect(tileText(tile([]), "coverage", GAP, REFS)).toEqual({
      second: { kind: "bucket", label: { key: "views.heatmap.tile.gap" } },
    });
  });

  test("without refs, or keys they do not name: the bucket's label, never a key", () => {
    expect(tileText(tile(["element:cad"], ["process:o2c"]), "coverage", SINGLE, undefined)).toEqual(
      { second: { kind: "bucket", label: SINGLE.label } },
    );
    expect(tileText(tile(["element:plm"]), "coverage", OVERLAP, REFS)).toEqual({
      second: { kind: "bucket", label: OVERLAP.label },
    });
  });
});

describe("tileText by another facet", () => {
  test.each(["local", "property", "systemProperty"] as const)(
    "%s: the bucket, then the systems; no process line",
    (colorBy: HeatmapColorBy) => {
      const none = bucket("none", "views.heatmap.local.none");
      expect(
        tileText(
          tile(["element:cad", "element:erp.vertrieb"], ["process:o2c"]),
          colorBy,
          none,
          REFS,
        ),
      ).toEqual({
        second: { kind: "bucket", label: none.label },
        third: { kind: "systems", names: ["CAD", "ERP · Vertrieb"] },
      });
      expect(tileText(tile([]), colorBy, none, REFS)).toEqual({
        second: { kind: "bucket", label: none.label },
      });
    },
  );
});

test("the example heatmap: Auftragsabwicklung names ERP · Vertrieb and Order-to-Cash", () => {
  const graph = deriveView(exampleModel(), heatmap(), exampleDiagnostics(), {
    stepSequences: exampleStepSequences(),
  });
  const node = graph.nodes.find((candidate) => candidate.id === "capability:auftragsabwicklung");
  const found = graph.heatmap?.buckets.find((b) => b.capabilities.includes(node?.id as never));
  expect(node && found).toBeTruthy();
  if (node === undefined || found === undefined) return;
  expect(tileText(node, "coverage", found, graph.heatmap?.refs)).toEqual({
    second: { kind: "systems", names: ["ERP · Vertrieb"] },
    third: {
      kind: "processes",
      label: { key: "views.heatmap.tile.processes", params: { count: 1 } },
      names: ["Order-to-Cash"],
    },
  });
});
