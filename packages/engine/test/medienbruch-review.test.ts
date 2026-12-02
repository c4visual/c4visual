import { compile } from "@c4visual/engine";
import { describe, expect, test } from "vitest";
import { fileSet } from "./helpers";

// The Medienbruch cases of the release review, end to end from the DSL and BPMN to the
// findings: a by-hand step between two systems, an integration hub modelled as two interfaces,
// object vs. group data and link events. The rules are tested one by one in packages/model
// (journey.test.ts, journey-hub.test.ts, rules/pr) and packages/bpmn (link-events.test.ts).

const CATALOG = {
  "catalog/org.c4v": `company acme "Acme" { }`,
  "catalog/systems.c4v": [
    `system crm "CRM" { owner it }`,
    `system erp "ERP" { owner it }`,
    `system esb "Integration platform" { owner it }`,
    `system mes "MES" { owner it }`,
  ].join("\n"),
  "catalog/data.c4v": [
    `transactionData order "Order" { origin crm }`,
    `masterData kunde "Kunde" {`,
    `  group adresse "Adresse" { leading crm }`,
    `  group bonitaet "Bonitaet" { leading erp }`,
    `}`,
  ].join("\n"),
};

/** The process findings of a workspace with the given process blocks, as `code process …`. */
async function findings(processes: readonly string[], more: Readonly<Record<string, string>> = {}) {
  const department = [`department it "IT" {`, `  uses crm, erp, esb, mes`, ...processes, `}`];
  const result = await compile(
    fileSet({ ...CATALOG, "departments/it/it.c4v": department.join("\n"), ...more }),
  );
  expect(result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  return result.diagnostics
    .filter((d) => d.code === "C4V-PR-003" || d.code === "C4V-PR-005")
    .map((d) =>
      d.code === "C4V-PR-003"
        ? `${d.code} ${d.params.process} ${d.params.data} ${d.params.fromStep}→${d.params.toStep}`
        : `${d.code} ${d.params.process} ${d.params.data} ${d.params.step}`,
    );
}

describe("Medienbruch analysis", () => {
  test("a by-hand step between two systems keeps the Medienbruch", async () => {
    const found = await findings([
      `  process p0 "Direct" {`,
      `    step a "A" { system crm writes order }`,
      `    step c "C" { system erp reads order }`,
      `  }`,
      `  process p1 "Print, sign, carry over" {`,
      `    step a "A" { system crm writes order }`,
      `    step b "B" { manual writes order }`,
      `    step c "C" { system erp reads order }`,
      `  }`,
      `  process p2 "Paper only, then the ERP" {`,
      `    step b "B" { manual writes order }`,
      `    step c "C" { system erp reads order }`,
      `  }`,
    ]);
    expect(found).toEqual([
      "C4V-PR-003 process:p0 data:order a→c",
      "C4V-PR-003 process:p1 data:order a→c",
      // No system wrote the order and the ERP neither starts nor receives it.
      "C4V-PR-005 process:p2 data:order c",
    ]);
  });

  test("an integration hub modelled as two interfaces carries the data", async () => {
    const hub = [
      `  process p "Two hops" {`,
      `    step a "Create order" { system crm writes order }`,
      `    step b "Produce" { system mes reads order }`,
      `  }`,
    ];
    expect(await findings(hub)).toEqual(["C4V-PR-003 process:p data:order a→b"]);
    const interfaces = [
      `interface crm_esb crm -> esb "Orders out" { protocol rest carries order }`,
      `interface esb_mes esb -> mes "Orders in" { protocol rest carries order }`,
    ];
    expect(await findings(hub, { "catalog/interfaces.c4v": interfaces.join("\n") })).toEqual([]);
    // One hop by hand: the data still changes hands on its way.
    const manual = [interfaces[0], interfaces[1]?.replace("protocol rest", "protocol manual")];
    expect(await findings(hub, { "catalog/interfaces.c4v": manual.join("\n") })).toEqual([
      "C4V-PR-003 process:p data:order a→b",
    ]);
  });

  test("writer and reader may name master data at different granularity", async () => {
    const found = await findings([
      `  process p3 "Group written, object read" {`,
      `    step a "A" { system crm writes kunde.adresse }`,
      `    step c "C" { system erp reads kunde }`,
      `  }`,
      `  process p4 "Object written, group read" {`,
      `    step a "A" { system crm writes kunde }`,
      `    step c "C" { system erp reads kunde.bonitaet }`,
      `  }`,
      `  process p5 "Sibling groups" {`,
      `    step a "A" { system crm writes kunde.adresse }`,
      `    step c "C" { system erp reads kunde.bonitaet }`,
      `  }`,
    ]);
    expect(found).toEqual([
      "C4V-PR-003 process:p3 data:kunde a→c",
      "C4V-PR-003 process:p4 data:kunde.bonitaet a→c",
    ]);
  });

  test("a link event leads to its catching event: the writer of the linked branch hands over", async () => {
    // Start → Split → A → throw "L"; catch "L" → B → End; Split → X → End.
    const bpmn = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs" targetNamespace="urn:test">
  <bpmn:process id="P">
    <bpmn:startEvent id="S" /><bpmn:exclusiveGateway id="G" />
    <bpmn:task id="A" /><bpmn:task id="X" /><bpmn:task id="B" /><bpmn:endEvent id="E" />
    <bpmn:intermediateThrowEvent id="T"><bpmn:linkEventDefinition id="T_def" name="L" /></bpmn:intermediateThrowEvent>
    <bpmn:intermediateCatchEvent id="K"><bpmn:linkEventDefinition id="K_def" name="L" /></bpmn:intermediateCatchEvent>
    <bpmn:sequenceFlow id="f1" sourceRef="S" targetRef="G" />
    <bpmn:sequenceFlow id="f2" sourceRef="G" targetRef="A" />
    <bpmn:sequenceFlow id="f3" sourceRef="G" targetRef="X" />
    <bpmn:sequenceFlow id="f4" sourceRef="A" targetRef="T" />
    <bpmn:sequenceFlow id="f5" sourceRef="K" targetRef="B" />
    <bpmn:sequenceFlow id="f6" sourceRef="B" targetRef="E" />
    <bpmn:sequenceFlow id="f7" sourceRef="X" targetRef="E" />
  </bpmn:process>
</bpmn:definitions>`;
    const found = await findings(
      [
        `  process p "Link" {`,
        `    bpmn "p.bpmn"`,
        `    step A { system crm writes order }`,
        `    step X { system crm writes order }`,
        `    step B { system erp reads order }`,
        `  }`,
      ],
      { "departments/it/p.bpmn": bpmn },
    );
    // The catch side is the step that catches, not the closest step by position, X.
    expect(found).toEqual(["C4V-PR-003 process:p data:order A→B"]);
  });
});
