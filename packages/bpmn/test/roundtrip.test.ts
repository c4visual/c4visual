import { parseBpmn, stepOrder } from "@c4visual/bpmn";
import { BpmnModdle, type BpmnModdleInstance, type ModdleElement } from "bpmn-moddle";
import { describe, expect, test } from "vitest";
import { documentOf, FIXTURE_NAMES, fixture, parseFixture } from "./helpers";
import { addedNamespaces, scanXml, vendorExtensions } from "./xml-scan";

// The bpmn-js modeler saves a diagram by serialising bpmn-moddle's tree with
// `saveXML({ format: true })` (ADR-0025). This guards that such a save keeps everything the engine
// reads and every vendor extension. XML comments, formatting and attribute order may change.

// The imported-file writer half of bpmn-moddle is typed only here, not in src/bpmn-moddle.d.ts.
// New structured diagrams use generateBpmn's own serializer; source cannot reserialize imports.
interface Writer {
  toXML(element: ModdleElement, options?: { readonly format?: boolean }): Promise<{ xml: string }>;
}

const moddle = BpmnModdle() as BpmnModdleInstance & Writer;

/** The fixture as a modeler save writes it: bpmn-moddle `fromXML` → `toXML({ format: true })`. */
async function saved(name: string): Promise<string> {
  const { rootElement } = await moddle.fromXML(fixture(name));
  const { xml } = await moddle.toXML(rootElement, { format: true });
  return xml;
}

test("the round trip covers every fixture", () => {
  expect(FIXTURE_NAMES).toEqual([
    "collaboration-pools.bpmn",
    "gateways-loop.bpmn",
    "generated-interview-flows.bpmn",
    "generated-interview-joined.bpmn",
    "generated-interview-terminal.bpmn",
    "modeler-colors-camunda.bpmn",
    "no-di.bpmn",
    "order-to-cash.bpmn",
    "signavio-reklamation.bpmn",
    "two-pools-message-flows.bpmn",
  ]);
});

describe.each(FIXTURE_NAMES)("a modeler save of %s", (name) => {
  test("parses to the same document and step order", async () => {
    const original = await parseFixture(name);
    const after = documentOf(await parseBpmn(await saved(name)));
    expect(after).toEqual(original);
    expect(stepOrder(after)).toEqual(stepOrder(original));
    for (const id of [...original.processes, ...original.participants].map((p) => p.id)) {
      expect(stepOrder(after, id)).toEqual(stepOrder(original, id));
    }
  });

  test("keeps vendor elements and attributes and declares no new namespace", async () => {
    const xml = await saved(name);
    expect(vendorExtensions(scanXml(xml))).toEqual(vendorExtensions(scanXml(fixture(name))));
    expect(addedNamespaces(fixture(name), xml)).toEqual([]);
  });
});

const BIOC = "http://bpmn.io/schema/bpmn/biocolor/1.0";
const COLOR = "http://www.omg.org/spec/BPMN/non-normative/color/1.0";
const CAMUNDA = "http://camunda.org/schema/1.0/bpmn";
const DI = "http://www.omg.org/spec/BPMN/20100524/DI";
const MODEL = "http://www.omg.org/spec/BPMN/20100524/MODEL";

/** How often `xml` declares the namespace `uri`, under any prefix. */
function declarations(xml: string, uri: string): number {
  return xml.split(/\s+xmlns(?::[^\s=]+)?\s*=\s*/).filter((rest) => rest.startsWith(`"${uri}"`))
    .length;
}

describe("a modeler save of a file with bpmn-js colours and Camunda extension elements", () => {
  const name = "modeler-colors-camunda.bpmn";

  test("keeps the colours of shapes, edges and labels", async () => {
    const lines = vendorExtensions(scanXml(await saved(name)));
    expect(lines).toEqual(
      expect.arrayContaining([
        `Lane_Meister_di: {${DI}}BPMNShape @{${BIOC}}fill=#bbdefb`,
        `Activity_Auftrag_di: {${DI}}BPMNShape @{${BIOC}}stroke=#831311`,
        `Activity_Auftrag_di: {${DI}}BPMNShape @{${COLOR}}background-color=#ffcdd2`,
        `Activity_Auftrag_di: {${DI}}BPMNShape @{${COLOR}}border-color=#831311`,
        `Flow_Ja_di: {${DI}}BPMNEdge @{${BIOC}}stroke=#205022`,
        `Flow_Ja_di: {${DI}}BPMNLabel @{${COLOR}}color=#205022`,
        `StartEvent_Stoerung_di: {${DI}}BPMNLabel @{${COLOR}}color=#205022`,
      ]),
    );
  });

  test("keeps the Camunda extension elements with their attributes and text", async () => {
    const lines = vendorExtensions(scanXml(await saved(name)));
    expect(lines).toEqual(
      expect.arrayContaining([
        `Process_Wartung: <{${CAMUNDA}}properties > `,
        `Process_Wartung: <{${CAMUNDA}}property name=owner value=instandhaltung> `,
        `Process_Wartung: <{${CAMUNDA}}property name=werk value=Werk A> `,
        `Process_Wartung: {${MODEL}}process @{${CAMUNDA}}versionTag=2026-11`,
        `Activity_Auftrag: <{${CAMUNDA}}inputParameter name=anlage> \${anlageId}`,
        `Activity_Auftrag: <{${CAMUNDA}}outputParameter name=auftrag> \${auftragNr}`,
        `Activity_Auftrag: <{${CAMUNDA}}property name=system value=sap_pm> `,
        `Activity_Bestellen: <{${CAMUNDA}}executionListener class=de.muster.wartung.BestellListener event=end> `,
        `Activity_Bestellen: {${MODEL}}serviceTask @{${CAMUNDA}}topic=ersatzteil-bestellen`,
      ]),
    );
  });

  test("declares bioc, color and camunda once each, as the file already did", async () => {
    const input = fixture(name);
    const xml = await saved(name);
    expect(addedNamespaces(input, xml)).toEqual([]);
    for (const uri of [BIOC, COLOR, CAMUNDA]) {
      expect(declarations(input, uri), uri).toBe(1);
      expect(declarations(xml, uri), uri).toBe(1);
    }
  });
});

describe("the guard itself", () => {
  test("finds the vendor extensions of the Signavio and Camunda fixtures", () => {
    const signavio = vendorExtensions(scanXml(fixture("signavio-reklamation.bpmn")));
    expect(
      signavio.some((line) => line.includes("{http://www.signavio.com}signavioMetaData")),
    ).toBe(true);
    const camunda = vendorExtensions(scanXml(fixture("gateways-loop.bpmn")));
    expect(camunda).toContain(
      "Activity_Erfassen: {http://www.omg.org/spec/BPMN/20100524/MODEL}userTask @{http://camunda.org/schema/1.0/bpmn}assignee=innendienst",
    );
  });

  test("fails when the output declares a namespace the input did not", () => {
    const input = fixture("order-to-cash.bpmn");
    const output = input.replace(
      "<bpmn:definitions ",
      '<bpmn:definitions xmlns:bioc="http://bpmn.io/schema/bpmn/biocolor/1.0" ',
    );
    expect(addedNamespaces(input, output)).toEqual(["http://bpmn.io/schema/bpmn/biocolor/1.0"]);
    expect(() => expect(addedNamespaces(input, output)).toEqual([])).toThrow();
  });

  test("counts a namespace declared again under another prefix", () => {
    const input = fixture("modeler-colors-camunda.bpmn");
    const output = input.replace("<bpmn:definitions ", `<bpmn:definitions xmlns:bioc_1="${BIOC}" `);
    expect(addedNamespaces(input, output)).toEqual([]);
    expect(declarations(output, BIOC)).toBe(2);
  });

  test("fails when a vendor element or attribute is lost", () => {
    const input = fixture("gateways-loop.bpmn");
    const output = input.replace(' camunda:assignee="innendienst"', "");
    expect(output).not.toBe(input);
    expect(vendorExtensions(scanXml(output))).not.toEqual(vendorExtensions(scanXml(input)));
  });

  test("resolves prefixes, so renaming one is not a loss", () => {
    const input = fixture("gateways-loop.bpmn");
    const output = input.replaceAll("camunda:", "cam:").replace("xmlns:camunda=", "xmlns:cam=");
    expect(vendorExtensions(scanXml(output))).toEqual(vendorExtensions(scanXml(input)));
  });
});
