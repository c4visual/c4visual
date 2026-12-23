import { type BpmnFlowNode, parseBpmn, parseBpmnFiles } from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { bpmnXml, documentOf, FIXTURE_NAMES, fixture, parseFixture } from "./helpers";

const SID = {
  process: "sid-2A3B4C5D-6E7F-4801-9213-A4B5C6D7E8F9",
  participant: "sid-1F2E3D4C-5B6A-4798-8A9B-0C1D2E3F4A5B",
  laneKundendienst: "sid-4C5D6E7F-8091-4A23-B435-C6D7E8F9A0B1",
  laneQualitaet: "sid-5D6E7F80-91A2-4B34-C546-D7E8F9A0B1C2",
  lanePrueflabor: "sid-7F8091A2-B3C4-4D56-E768-F9A0B1C2D3E4",
  laneQsLeitung: "sid-8091A2B3-C4D5-4E67-F879-A0B1C2D3E4F5",
  start: "sid-9A0B1C2D-3E4F-4A5B-8C6D-7E8F9A0B1C2D",
  pruefen: "sid-B2C3D4E5-F6A7-4B8C-9DAE-1F2A3B4C5D6E",
  gateway: "sid-C3D4E5F6-A7B8-4C9D-AEBF-2A3B4C5D6E7F",
} as const;

function node(nodes: readonly BpmnFlowNode[], id: string): BpmnFlowNode | undefined {
  return nodes.find((candidate) => candidate.id === id);
}

function isSortedById(list: readonly { readonly id: string }[]): boolean {
  return list.every((item, i) => i === 0 || (list[i - 1] as { id: string }).id < item.id);
}

describe("parseBpmn", () => {
  test("reads the example order-to-cash: pool, lanes, flow nodes, flows and DI bounds", async () => {
    const result = await parseBpmn(fixture("order-to-cash.bpmn"));
    expect(result.ok && result.warnings).toEqual([]);
    const document = documentOf(result);

    expect(document.processes).toEqual([
      { id: "Process_O2C", name: "Order-to-Cash", participant: "Participant_O2C" },
    ]);
    expect(document.participants).toEqual([
      {
        id: "Participant_O2C",
        name: "Order-to-Cash",
        process: "Process_O2C",
        bounds: { x: 160, y: 60, width: 1300, height: 340 },
      },
    ]);
    expect(document.lanes).toEqual([
      {
        id: "Lane_Innendienst",
        name: "Vertriebsinnendienst",
        process: "Process_O2C",
        flowNodes: [
          "EndEvent_Abgeschlossen",
          "StartEvent_Anfrage",
          "Task_Angebot",
          "Task_Auftrag",
          "Task_Auftragsbestaetigung",
          "Task_Rechnung",
        ],
        bounds: { x: 190, y: 60, width: 1270, height: 170 },
      },
      {
        id: "Lane_Versand",
        name: "Versand",
        process: "Process_O2C",
        flowNodes: ["Task_Kommissionieren", "Task_Versand"],
        bounds: { x: 190, y: 230, width: 1270, height: 170 },
      },
    ]);
    expect(document.flowNodes.map((n) => n.id)).toEqual([
      "EndEvent_Abgeschlossen",
      "StartEvent_Anfrage",
      "Task_Angebot",
      "Task_Auftrag",
      "Task_Auftragsbestaetigung",
      "Task_Kommissionieren",
      "Task_Rechnung",
      "Task_Versand",
    ]);
    expect(node(document.flowNodes, "Task_Auftragsbestaetigung")).toEqual({
      id: "Task_Auftragsbestaetigung",
      type: "bpmn:SendTask",
      category: "activity",
      task: true,
      name: "Auftragsbestätigung senden",
      process: "Process_O2C",
      lane: "Lane_Innendienst",
      bounds: { x: 650, y: 105, width: 140, height: 80 },
    });
    expect(node(document.flowNodes, "StartEvent_Anfrage")).toMatchObject({
      type: "bpmn:StartEvent",
      category: "event",
      task: false,
    });
    expect(document.sequenceFlows).toHaveLength(7);
    expect(document.sequenceFlows[0]).toEqual({
      id: "Flow_1",
      source: "StartEvent_Anfrage",
      target: "Task_Angebot",
      process: "Process_O2C",
    });
  });

  test("reads a Signavio-style export: sid ids, default namespace, vendor metadata", async () => {
    const result = await parseBpmn(fixture("signavio-reklamation.bpmn"));
    expect(result.ok && result.warnings).toEqual([]);
    const document = documentOf(result);

    expect(document.processes).toEqual([
      { id: SID.process, name: "Reklamationsbearbeitung", participant: SID.participant },
    ]);
    // Line breaks in labels collapse to spaces.
    expect(node(document.flowNodes, SID.start)?.name).toBe("Reklamation eingegangen");
    expect(node(document.flowNodes, SID.gateway)).toMatchObject({
      type: "bpmn:ExclusiveGateway",
      category: "gateway",
      task: false,
      name: "Mangel bestätigt?",
    });
    // Data objects, annotations and associations are not flow nodes.
    expect(document.flowNodes).toHaveLength(8);
    expect(document.sequenceFlows.map((flow) => flow.name).filter(Boolean)).toEqual(["ja", "nein"]);
    // Bounds written as "450.0" arrive as numbers.
    expect(document.participants[0]?.bounds).toEqual({ x: 30, y: 30, width: 1100, height: 450 });
  });

  test("nested lanes: lanes know their parent, flow nodes their innermost lane", async () => {
    const document = await parseFixture("signavio-reklamation.bpmn");
    expect(document.lanes.map((lane) => [lane.id, lane.name, lane.parent])).toEqual([
      [SID.laneKundendienst, "Kundendienst", undefined],
      [SID.laneQualitaet, "Qualitätssicherung", undefined],
      [SID.lanePrueflabor, "Prüflabor", SID.laneQualitaet],
      [SID.laneQsLeitung, "QS-Leitung", SID.laneQualitaet],
    ]);
    expect(node(document.flowNodes, SID.pruefen)?.lane).toBe(SID.lanePrueflabor);
    expect(node(document.flowNodes, SID.gateway)?.lane).toBe(SID.laneQsLeitung);
    expect(node(document.flowNodes, SID.start)?.lane).toBe(SID.laneKundendienst);
  });

  test("collaboration: black-box pools, collapsed and expanded sub-processes", async () => {
    const document = await parseFixture("collaboration-pools.bpmn");
    expect(document.participants.map((p) => [p.id, p.process])).toEqual([
      ["Participant_Kunde", undefined],
      ["Participant_Lager", "Process_Lager"],
      ["Participant_Vertrieb", "Process_Vertrieb"],
    ]);
    expect(document.processes).toEqual([
      { id: "Process_Lager", name: "Ware ausliefern", participant: "Participant_Lager" },
      { id: "Process_Vertrieb", name: "Bestellung annehmen", participant: "Participant_Vertrieb" },
    ]);
    // A collapsed sub-process counts as a task, an expanded one does not; its contents do and
    // inherit its lane.
    expect(node(document.flowNodes, "SubProcess_Bonitaet")).toMatchObject({
      type: "bpmn:SubProcess",
      task: true,
    });
    expect(node(document.flowNodes, "SubProcess_Kommissionieren")).toMatchObject({
      type: "bpmn:SubProcess",
      task: false,
      lane: "Lane_Versand",
    });
    expect(node(document.flowNodes, "Task_Entnehmen")).toEqual({
      id: "Task_Entnehmen",
      type: "bpmn:ManualTask",
      category: "activity",
      task: true,
      name: "Ware entnehmen",
      process: "Process_Lager",
      subProcess: "SubProcess_Kommissionieren",
      lane: "Lane_Versand",
      bounds: { x: 400, y: 460, width: 100, height: 80 },
    });
    expect(document.sequenceFlows.find((flow) => flow.id === "Flow_S1")).toMatchObject({
      process: "Process_Lager",
      subProcess: "SubProcess_Kommissionieren",
    });
    // Message flows are not sequence flows; they end on a flow node or a pool's border.
    expect(document.sequenceFlows.map((flow) => flow.id)).not.toContain("MessageFlow_Auftrag");
    expect(document.messageFlows).toEqual([
      { id: "MessageFlow_Auftrag", source: "Task_Auftrag", target: "StartEvent_Lager" },
      {
        id: "MessageFlow_Bestellung",
        name: "Bestellung",
        source: "Participant_Kunde",
        target: "StartEvent_Bestellung",
      },
    ]);
    // Lanes list only the top-level nodes they reference.
    expect(document.lanes[0]?.flowNodes).not.toContain("Task_Entnehmen");
  });

  test("a call activity is a task; its calledElement is not read (ADR-0048)", async () => {
    const document = documentOf(
      await parseBpmn(
        bpmnXml(
          '<bpmn:callActivity id="Call_1" name="Ware prüfen" calledElement="Process_Pruefung" />',
        ),
      ),
    );
    expect(document.flowNodes).toEqual([
      {
        id: "Call_1",
        type: "bpmn:CallActivity",
        category: "activity",
        task: true,
        name: "Ware prüfen",
        process: "P",
      },
    ]);
    expect(JSON.stringify(document)).not.toContain("Process_Pruefung");
  });

  test("boundary events record the activity they are attached to", async () => {
    const document = await parseFixture("gateways-loop.bpmn");
    expect(node(document.flowNodes, "BoundaryEvent_Frist")).toMatchObject({
      type: "bpmn:BoundaryEvent",
      category: "event",
      task: false,
      attachedTo: "Activity_Technik",
    });
    expect(document.participants).toEqual([]);
    expect(document.processes).toEqual([{ id: "Process_Angebot", name: "Angebotserstellung" }]);
  });

  test("a file without DI has no bounds", async () => {
    const document = await parseFixture("no-di.bpmn");
    expect(document.flowNodes).toHaveLength(8);
    expect(document.flowNodes.every((n) => n.bounds === undefined)).toBe(true);
    expect(document.lanes.every((lane) => lane.bounds === undefined)).toBe(true);
    expect(document.participants).toEqual([]);
  });

  test.each(FIXTURE_NAMES)("%s: plain, sorted, deterministic data", async (name) => {
    const document = await parseFixture(name);
    expect(JSON.parse(JSON.stringify(document))).toEqual(document);
    expect(await parseFixture(name)).toEqual(document);
    for (const list of [
      document.processes,
      document.participants,
      document.lanes,
      document.flowNodes,
      document.sequenceFlows,
    ]) {
      expect(isSortedById(list)).toBe(true);
    }
    // Absent values are omitted, never undefined or null.
    expect(JSON.stringify(document)).not.toContain("null");
    for (const flowNode of document.flowNodes) {
      expect(Object.values(flowNode)).not.toContain(undefined);
    }
  });

  test("drops flows whose source or target does not resolve, with a warning", async () => {
    const result = await parseBpmn(
      bpmnXml(`<bpmn:task id="A" /><bpmn:sequenceFlow id="F" sourceRef="A" targetRef="Missing" />`),
    );
    expect(result.ok).toBe(true);
    expect(documentOf(result).sequenceFlows).toEqual([]);
    expect(result.warnings).toEqual(["unresolved reference <Missing>"]);
  });

  test("an empty definitions element is a valid, empty document", async () => {
    const result = await parseBpmn(
      `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" />`,
    );
    expect(documentOf(result)).toEqual({
      processes: [],
      participants: [],
      lanes: [],
      flowNodes: [],
      sequenceFlows: [],
      messageFlows: [],
    });
  });

  // The reason is what C4V-PR-007 tells the user: `invalid` for anything that is not
  // well-formed XML (also a prolog without a root element), `notBpmn` for well-formed XML with
  // another root, `doctype` in test/xxe.test.ts.
  test.each([
    ["not XML at all", "invalid", "this is not xml"],
    ["an empty file", "invalid", ""],
    ["only whitespace", "invalid", " \n\t"],
    ["only an XML declaration", "invalid", `<?xml version="1.0"?>`],
    ["only a comment", "invalid", "<!-- x -->"],
    ["an XML declaration and a comment", "invalid", `<?xml version="1.0"?>\n<!-- x -->\n`],
    [
      "truncated BPMN",
      "invalid",
      `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"><bpmn:process id="P"><bpmn:task id="T"></bpmn:process>`,
    ],
    [
      "an unclosed root tag",
      "invalid",
      `<?xml version="1.0"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"`,
    ],
    [
      "BPMN cut off at the end",
      "invalid",
      `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"><bpmn:process id="P">`,
    ],
    ["XML that is not BPMN", "notBpmn", `<?xml version="1.0"?><project><name>x</name></project>`],
    ["an SVG", "notBpmn", `<svg xmlns="http://www.w3.org/2000/svg"><rect /></svg>`],
    ["BPMN without its namespace", "notBpmn", `<definitions><process id="P" /></definitions>`],
    [
      "a BPMN process as the root",
      "notBpmn",
      `<bpmn:process xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="P" />`,
    ],
  ])("refuses %s as %s, without throwing", async (_label, reason, xml) => {
    const result = await parseBpmn(xml);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.reason).toBe(reason);
    expect(!result.ok && result.error.message).not.toBe("");
  });

  // moddle-xml reads an id only inside its ASCII pattern and only once per document. In lax mode
  // it leaves any other element out with its whole subtree and only warns (#305); such a file is
  // refused instead of being read in part. The warning texts are moddle-xml's: an update that
  // changes them fails here.
  test.each([
    [
      "a task id with an umlaut",
      `<bpmn:task id="Prüfung_1" /><bpmn:task id="B" />
       <bpmn:sequenceFlow id="F" sourceRef="Prüfung_1" targetRef="B" />`,
      "illegal ID <Prüfung_1>",
    ],
    ["a task id that starts with a digit", `<bpmn:task id="1abc" />`, "illegal ID <1abc>"],
    ["a task id with a space", `<bpmn:task id="Task 1" />`, "illegal ID <Task 1>"],
    [
      "a lane id with an accent",
      `<bpmn:laneSet id="LS"><bpmn:lane id="Lane_Qualité" /></bpmn:laneSet>`,
      "illegal ID <Lane_Qualité>",
    ],
    [
      "a shape id with an umlaut",
      `<bpmn:task id="T" /></bpmn:process><bpmndi:BPMNDiagram id="D"><bpmndi:BPMNPlane id="Pl" bpmnElement="P"><bpmndi:BPMNShape id="Prüfung_di" bpmnElement="T" /></bpmndi:BPMNPlane></bpmndi:BPMNDiagram><bpmn:process id="P2">`,
      "illegal ID <Prüfung_di>",
    ],
    [
      // The unsupported id wins over a duplicate one, wherever each stands.
      "a duplicate id before an unsupported one",
      `<bpmn:task id="T" /><bpmn:task id="T" /><bpmn:task id="Größe" />`,
      "illegal ID <Größe>",
    ],
  ])(
    "refuses %s as unsupportedId instead of dropping the element",
    async (_label, content, message) => {
      const result = await parseBpmn(bpmnXml(content));
      expect(result.ok).toBe(false);
      expect(!result.ok && result.error).toEqual({ reason: "unsupportedId", message });
      expect(result.warnings.some((warning) => warning.includes(`nested error: ${message}`))).toBe(
        true,
      );
    },
  );

  test("refuses a process id with an umlaut, which would drop the whole process", async () => {
    const xml = bpmnXml(`<bpmn:task id="A" />`).replace(`id="P"`, `id="Auftragsprüfung"`);
    const result = await parseBpmn(xml);
    expect(!result.ok && result.error).toEqual({
      reason: "unsupportedId",
      message: "illegal ID <Auftragsprüfung>",
    });
  });

  test("refuses an element id used twice as invalid", async () => {
    const result = await parseBpmn(bpmnXml(`<bpmn:task id="A" /><bpmn:task id="A" />`));
    expect(!result.ok && result.error).toEqual({ reason: "invalid", message: "duplicate ID <A>" });
  });

  test("reads the ids the pattern allows, and any id of a vendor extension element", async () => {
    const result = await parseBpmn(
      bpmnXml(
        `<bpmn:task id="_a-b.c_1"><bpmn:extensionElements>
           <x:check xmlns:x="urn:vendor" id="Prüfung 1" /><x:check xmlns:x="urn:vendor" id="Prüfung 1" />
         </bpmn:extensionElements></bpmn:task>
         <bpmn:task id="A" name="Prüfung" />`,
      ),
    );
    expect(result.warnings).toEqual([]);
    expect(documentOf(result).flowNodes.map(({ id }) => id)).toEqual(["A", "_a-b.c_1"]);
  });

  // In lax mode moddle-xml also leaves out, with its whole subtree, an element of the BPMN model
  // namespace that it does not know or does not accept where it stands, and only warns (#357).
  // The nested texts are moddle-xml's, which names the element by its own prefix `bpmn:` whatever
  // prefix the file uses: an update that changes them fails here.
  test.each([
    [
      "a misspelt <bpmn:usertask>, which would vanish with its flow",
      bpmnXml(
        `<bpmn:usertask id="A" /><bpmn:task id="B" />
         <bpmn:sequenceFlow id="F" sourceRef="A" targetRef="B" />`,
      ),
      "unknown type <bpmn:Usertask>",
    ],
    [
      "an unknown <bpmn:foo> around a task and a flow",
      bpmnXml(
        `<bpmn:task id="A" />
         <bpmn:foo><bpmn:task id="B" /><bpmn:sequenceFlow id="F" sourceRef="A" targetRef="B" /></bpmn:foo>
         <bpmn:task id="C" /><bpmn:sequenceFlow id="G" sourceRef="B" targetRef="C" />`,
      ),
      "unknown type <bpmn:Foo>",
    ],
    [
      "a known type in the wrong place (a task inside a task)",
      bpmnXml(`<bpmn:task id="A"><bpmn:task id="B" /></bpmn:task>`),
      "unrecognized element <bpmn:task>",
    ],
    [
      "an unknown wrapper at root level around a whole process",
      bpmnXml(`<bpmn:task id="A" />`).replace(
        "</bpmn:definitions>",
        `<bpmn:foo><bpmn:process id="Q"><bpmn:task id="B" /></bpmn:process></bpmn:foo></bpmn:definitions>`,
      ),
      "unknown type <bpmn:Foo>",
    ],
    [
      "an unknown element of the BPMN namespace under another prefix",
      `<sem:definitions xmlns:sem="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D"><sem:process id="P"><sem:foo id="X" /></sem:process></sem:definitions>`,
      "unknown type <bpmn:Foo>",
    ],
    [
      "an unknown element of the BPMN namespace as the default namespace",
      `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D"><process id="P"><task id="A"><task id="B" /></task></process></definitions>`,
      "unrecognized element <bpmn:task>",
    ],
    [
      "a BPMN element directly in extensionElements",
      bpmnXml(
        `<bpmn:task id="A"><bpmn:extensionElements><bpmn:task id="B" /></bpmn:extensionElements></bpmn:task>`,
      ),
      "unrecognized element <bpmn:task>",
    ],
    [
      // The unsupported element wins over a duplicate id, wherever each stands.
      "a duplicate id before an unknown element",
      bpmnXml(`<bpmn:task id="T" /><bpmn:task id="T" /><bpmn:foo />`),
      "unknown type <bpmn:Foo>",
    ],
  ])(
    "refuses %s as unsupportedElement instead of dropping the element",
    async (_label, xml, message) => {
      const result = await parseBpmn(xml);
      expect(result.ok).toBe(false);
      expect(!result.ok && result.error).toEqual({ reason: "unsupportedElement", message });
      expect(result.warnings.some((warning) => warning.includes(`nested error: ${message}`))).toBe(
        true,
      );
    },
  );

  test("an unsupported id wins over an unsupported element, wherever each stands", async () => {
    const result = await parseBpmn(bpmnXml(`<bpmn:foo /><bpmn:task id="Größe" />`));
    expect(!result.ok && result.error).toEqual({
      reason: "unsupportedId",
      message: "illegal ID <Größe>",
    });
  });

  // Not part of the model the reader builds: these keep their warning and the file is read.
  test.each([
    [
      "an unknown bpmndi: element",
      bpmnXml(`<bpmn:task id="A" />`, `<bpmndi:Foo id="X" />`),
      "unknown type <bpmndi:Foo>",
    ],
    [
      "a bpmndi: element in the wrong place",
      bpmnXml(
        `<bpmn:task id="A" />`,
        `<bpmndi:BPMNShape id="S" bpmnElement="A"><bpmndi:BPMNShape id="S2" bpmnElement="A" /></bpmndi:BPMNShape>`,
      ),
      "unrecognized element <bpmndi:BPMNShape>",
    ],
    [
      "an unknown attribute",
      bpmnXml(`<bpmn:task id="A" bogus="1" />`),
      "unknown attribute <bogus>",
    ],
    [
      "a vendor element outside extensionElements",
      bpmnXml(`<x:foo xmlns:x="urn:vendor"><x:bar /></x:foo><bpmn:task id="A" />`),
      "unrecognized element <x:foo>",
    ],
    [
      "a vendor element whose prefix is bpmn",
      `<sem:definitions xmlns:sem="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmn="urn:vendor" id="D"><sem:process id="P"><bpmn:foo /><sem:task id="A" /></sem:process></sem:definitions>`,
      "unrecognized element <ns0:foo>",
    ],
  ])("still reads a file with %s, with a warning", async (_label, xml, warning) => {
    const result = await parseBpmn(xml);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain(warning);
    expect(documentOf(result).flowNodes.map(({ id }) => id)).toEqual(["A"]);
  });

  test("keeps a vendor extension element opaque, whatever it contains", async () => {
    const result = await parseBpmn(
      bpmnXml(
        `<bpmn:task id="A"><bpmn:extensionElements>
           <x:foo xmlns:x="urn:vendor" pruefung="1"><x:bar /><bpmn:foo /><bpmn:task id="B" /></x:foo>
         </bpmn:extensionElements></bpmn:task>`,
      ),
    );
    expect(result.warnings).toEqual([]);
    expect(documentOf(result).flowNodes.map(({ id }) => id)).toEqual(["A"]);
  });

  // saxen, below moddle-xml, reads ASCII tag names only and stops at any other (#357). A valid XML
  // name is an element the reader does not support; a name XML does not allow is not XML. saxen
  // says the same of both (`invalid nodeName`, `illegal first char nodeName`): an update that
  // changes the texts, or reads such names, fails here.
  const inExtension = (elements: string) =>
    bpmnXml(
      `<bpmn:task id="A"><bpmn:extensionElements>${elements}</bpmn:extensionElements></bpmn:task>`,
    );
  test.each([
    ["a vendor tag with an umlaut", `<x:prüfung xmlns:x="urn:vendor" />`, "invalid nodeName"],
    [
      "an unprefixed vendor tag with an umlaut",
      `<prüfung xmlns="urn:vendor" />`,
      "invalid nodeName",
    ],
    [
      "a vendor tag that starts with an umlaut",
      `<übergabe xmlns="urn:vendor" />`,
      "illegal first char nodeName",
    ],
    [
      "a vendor prefix with an umlaut",
      `<prüf:check xmlns:prüf="urn:vendor" />`,
      "invalid nodeName",
    ],
    [
      "such a tag over several lines, behind a quoted `>`",
      `<x:ok xmlns:x="urn:vendor"\n a="ü>" />\n<x:prüfung\n xmlns:x="urn:vendor"\n/>`,
      "invalid nodeName",
    ],
    [
      "a tag in Greek letters",
      `<έλεγχος xmlns="urn:vendor"></έλεγχος>`,
      "illegal first char nodeName",
    ],
    [
      // The parser stops at the first: the valid name comes before the malformed one.
      "such a tag before a malformed one",
      `<x:prüfung xmlns:x="urn:vendor" /><1a />`,
      "invalid nodeName",
    ],
  ])("refuses %s as unsupportedElement, not as invalid XML", async (_label, elements, nested) => {
    const result = await parseBpmn(inExtension(elements));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.reason).toBe("unsupportedElement");
    expect(!result.ok && result.error.message).toMatch(
      new RegExp(`^unparsable content <[^]*\\n\\tnested error: ${nested}$`),
    );
  });

  test("refuses a BPMN tag with an umlaut as unsupportedElement", async () => {
    const result = await parseBpmn(bpmnXml(`<bpmn:prüfung id="A" />`));
    expect(!result.ok && result.error.reason).toBe("unsupportedElement");
  });

  test.each([
    ["a tag that starts with a digit", `<1a />`, "illegal first char nodeName"],
    ["a tag with a `$`", `<a$b />`, "invalid nodeName"],
    ["a tag with a `;`", `<a;b />`, "invalid nodeName"],
    ["a tag with a multiplication sign", `<a×b />`, "invalid nodeName"],
    ["a tag that starts with a combining accent", `<́a />`, "illegal first char nodeName"],
    ["a `<` before a space", `< a />`, "illegal first char nodeName"],
    ["an empty tag", `<>`, "illegal first char nodeName"],
    [
      // The parser stops at the first: the malformed name comes before the valid one.
      "a malformed tag before one with an umlaut",
      `<1a /><x:prüfung xmlns:x="urn:vendor" />`,
      "illegal first char nodeName",
    ],
    [
      // Text of a comment and of an attribute value is no tag.
      "a malformed tag behind a comment and a value that hold a tag with an umlaut",
      `<!-- <prüfung /> --><x:ok xmlns:x="urn:vendor" a="<prüfung />" /><1a />`,
      "illegal first char nodeName",
    ],
  ])("still refuses %s as invalid", async (_label, elements, nested) => {
    const result = await parseBpmn(inExtension(elements));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.reason).toBe("invalid");
    expect(!result.ok && result.error.message).toMatch(new RegExp(`nested error: ${nested}$`));
  });

  test("an end tag with an umlaut that closes nothing is invalid, not an element", async () => {
    const result = await parseBpmn(inExtension(`<x:a xmlns:x="urn:vendor"></x:ä>`));
    expect(!result.ok && result.error.reason).toBe("invalid");
  });

  test("still reads a vendor attribute with an umlaut in its name, with a warning", async () => {
    const result = await parseBpmn(inExtension(`<x:check xmlns:x="urn:vendor" prüfung="1" />`));
    expect(result.ok).toBe(true);
    expect(result.warnings).toHaveLength(1);
  });

  test("a sub-process's own lanes list its nodes, inside the lane it sits in", async () => {
    const document = documentOf(
      await parseBpmn(
        bpmnXml(`
          <bpmn:laneSet id="LS"><bpmn:lane id="Lane_Outer">
            <bpmn:flowNodeRef>S</bpmn:flowNodeRef><bpmn:flowNodeRef>Sub</bpmn:flowNodeRef>
          </bpmn:lane></bpmn:laneSet>
          <bpmn:startEvent id="S" />
          <bpmn:subProcess id="Sub">
            <bpmn:laneSet id="LS_Sub">
              <bpmn:lane id="Lane_Pruefung"><bpmn:flowNodeRef>Check</bpmn:flowNodeRef></bpmn:lane>
              <bpmn:lane id="Lane_Freigabe"><bpmn:flowNodeRef>Approve</bpmn:flowNodeRef></bpmn:lane>
            </bpmn:laneSet>
            <bpmn:task id="Check" /><bpmn:task id="Approve" /><bpmn:task id="Note" />
            <bpmn:subProcess id="Inner"><bpmn:task id="Deep" /></bpmn:subProcess>
          </bpmn:subProcess>`),
      ),
    );
    expect(document.lanes.map(({ id, parent, flowNodes }) => [id, parent, flowNodes])).toEqual([
      ["Lane_Freigabe", "Lane_Outer", ["Approve"]],
      ["Lane_Outer", undefined, ["S", "Sub"]],
      ["Lane_Pruefung", "Lane_Outer", ["Check"]],
    ]);
    expect(
      ["Check", "Approve", "Note", "Inner", "Deep"].map((id) => node(document.flowNodes, id)?.lane),
    ).toEqual(["Lane_Pruefung", "Lane_Freigabe", "Lane_Outer", "Lane_Outer", "Lane_Outer"]);
  });

  test("elements nested more than 100 levels deep are refused before parsing", async () => {
    // Root, process and 98 sub-processes: 100 levels, the task inside the last is the 101st.
    const nested = (subProcesses: number) => {
      const open = Array.from({ length: subProcesses }, (_, i) => `<bpmn:subProcess id="S${i}">`);
      const close = "</bpmn:subProcess>".repeat(subProcesses);
      return `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D"><bpmn:process id="P">${open.join("")}<bpmn:task id="T"></bpmn:task>${close}</bpmn:process></bpmn:definitions>`;
    };
    const deepest = documentOf(await parseBpmn(nested(97)));
    expect(node(deepest.flowNodes, "T")?.subProcess).toBe("S96");
    const refused = await parseBpmn(nested(98));
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.error.reason).toBe("tooDeep");
    // Far deeper than any parser stack: the same refusal, at once.
    const hostile = await parseBpmn(nested(20_000));
    expect(!hostile.ok && hostile.error.reason).toBe("tooDeep");
  });

  test("the depth counts elements only: not comments, CDATA or a quoted '/>'", async () => {
    // `levels` elements deep: the root, the process and sub-processes named with a quoted "/>".
    const xml = (levels: number, inside: string) => {
      const open = Array.from(
        { length: levels - 2 },
        (_, i) => `<bpmn:subProcess id="S${i}" name="a/>b">`,
      ).join("");
      const close = "</bpmn:subProcess>".repeat(levels - 2);
      return `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D"><bpmn:process id="P">${open}${inside}${close}</bpmn:process></bpmn:definitions>`;
    };
    const noise = `<!-- <a><b><c> --><![CDATA[<a><b>]]><?pi <a>?>`;
    expect((await parseBpmn(xml(100, noise))).ok).toBe(true);
    const refused = await parseBpmn(xml(101, ""));
    expect(!refused.ok && refused.error.reason).toBe("tooDeep");
    // An empty element is as deep written `<x/>` as `<x></x>`: both fit at level 100, neither at 101.
    const empty = `<bpmn:task id="T" />`;
    const openClose = `<bpmn:task id="T"></bpmn:task>`;
    expect((await parseBpmn(xml(99, empty))).ok).toBe(true);
    expect((await parseBpmn(xml(99, openClose))).ok).toBe(true);
    for (const inside of [empty, openClose]) {
      const result = await parseBpmn(xml(100, inside));
      expect(!result.ok && result.error.reason, inside).toBe("tooDeep");
    }
  });

  // The parser (saxen) searches a comment's `-->` and a processing instruction's `?>` from the
  // `<` itself and ignores a quote that nothing closes: the scan must not read on where it stops.
  test.each([
    ["an empty processing instruction `<?>`", "<?>", "", "<?x ?>"],
    ["the comment `<!-->`", "<!-->", "", "<!-- -->"],
    ["the comment `<!--->`", "<!--->", "", "<!-- -->"],
    ["a declaration with a lone quote", `<!x ">`, "", ""],
    ["a start tag with a lone quote", "", ` x="`, ""],
  ])("the depth scan reads %s as the parser does", async (_label, before, rootAttribute, after) => {
    // Single-quoted attributes, so the lone double quote of a case stays the document's only one.
    const xml = (subProcesses: number, declaration: string) => {
      const open = Array.from({ length: subProcesses }, (_, i) => `<bpmn:subProcess id='S${i}'>`);
      const close = "</bpmn:subProcess>".repeat(subProcesses);
      return `${declaration}${before}<bpmn:definitions xmlns:bpmn='http://www.omg.org/spec/BPMN/20100524/MODEL' id='D'${rootAttribute}><bpmn:process id='P'>${open.join("")}<bpmn:task id='T'></bpmn:task>${close}</bpmn:process></bpmn:definitions>${after}`;
    };
    for (const declaration of [`<?xml version='1.0'?>`, ""]) {
      const deepest = documentOf(await parseBpmn(xml(97, declaration)));
      expect(node(deepest.flowNodes, "T")?.subProcess).toBe("S96");
      for (const subProcesses of [98, 2000, 20_000]) {
        const refused = await parseBpmn(xml(subProcesses, declaration));
        expect(!refused.ok && refused.error.reason, `${subProcesses}`).toBe("tooDeep");
      }
    }
  });
});

describe("parseBpmnFiles", () => {
  test("parses the requested paths that exist, in path order", async () => {
    const files = new Map([
      ["departments/vertrieb/processes/b.bpmn", fixture("no-di.bpmn")],
      ["departments/vertrieb/processes/a.bpmn", fixture("order-to-cash.bpmn")],
      ["departments/vertrieb/processes/unrequested.bpmn", fixture("no-di.bpmn")],
      ["departments/vertrieb/vertrieb.c4v", "department vertrieb {}"],
    ]);
    const parsed = await parseBpmnFiles(files, [
      "departments/vertrieb/processes/b.bpmn",
      "departments/vertrieb/processes/missing.bpmn",
      "departments/vertrieb/processes/a.bpmn",
      "departments/vertrieb/processes/b.bpmn",
    ]);
    expect([...parsed.keys()]).toEqual([
      "departments/vertrieb/processes/a.bpmn",
      "departments/vertrieb/processes/b.bpmn",
    ]);
    expect(parsed.get("departments/vertrieb/processes/a.bpmn")).toEqual(
      await parseBpmn(fixture("order-to-cash.bpmn")),
    );
  });
});
