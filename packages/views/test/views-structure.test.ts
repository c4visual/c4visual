import type { CompanyModel, ModelElement } from "@c4visual/model";
import { deriveView, type ViewRequest } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { exampleDiagnostics, exampleElements, exampleModel, exampleStepSequences } from "./example";
import { outline } from "./outline";
import { heatmap, journey, masterDataMap } from "./request";

// Graph-structure snapshots of the process journey, Stammdaten map and capability heatmap of the
// example workspace (no positions). Review a changed snapshot like code.

const cases: readonly [string, ViewRequest][] = [
  ["journey Order-to-Cash (Key user, BPMN order)", journey("process:o2c")],
  ["journey Order-to-Cash (Expert)", journey("process:o2c", { audience: "expert" })],
  ["journey Procure-to-Pay (Key user, written order)", journey("process:p2p")],
  [
    "journey Plan-to-Produce (Management)",
    journey("process:plan_to_produce", { audience: "management" }),
  ],
  [
    "Stammdaten map Materialstamm (Expert)",
    masterDataMap({ focus: "data:material", audience: "expert" }),
  ],
  ["Stammdaten map Kundenstamm (Key user)", masterDataMap({ focus: "data:kunde" })],
  [
    "Stammdaten map Lieferantenstamm (Management)",
    masterDataMap({ focus: "data:lieferant", audience: "management" }),
  ],
  ["Stammdaten map, all objects (Management)", masterDataMap({ audience: "management" })],
  ["capability heatmap by coverage (Management)", heatmap()],
  [
    "capability heatmap Supply Chain by local share (Key user)",
    heatmap({ focus: "capability:supply_chain", colorBy: "local", audience: "keyUser" }),
  ],
];

function derive(request: ViewRequest, built: CompanyModel = exampleModel()) {
  return deriveView(built, request, exampleDiagnostics(), {
    stepSequences: exampleStepSequences(),
  });
}

describe("view structure of the example workspace", () => {
  for (const [name, request] of cases) {
    test(name, () => {
      expect(outline(derive(request))).toMatchSnapshot();
    });
  }
});

describe("view data", () => {
  test("is plain JSON: graphs equal their JSON round trip", () => {
    for (const [name, request] of cases) {
      const graph = derive(request);
      expect(JSON.parse(JSON.stringify(graph)), name).toEqual(graph);
    }
  });

  test("does not depend on the order of the model's elements or diagnostics", () => {
    const index: Record<string, ModelElement> = {};
    for (const element of exampleElements().reverse()) index[element.key] = element;
    const reversed: CompanyModel = { elements: index as CompanyModel["elements"] };
    for (const [name, request] of cases) {
      const shuffled = deriveView(reversed, request, exampleDiagnostics().reverse(), {
        stepSequences: exampleStepSequences(),
      });
      expect(shuffled, name).toEqual(derive(request));
    }
  });
});
