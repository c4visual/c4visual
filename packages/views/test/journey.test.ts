import type { ElementKey, ModelElement, StepSequences } from "@c4visual/model";
import { deriveView, ViewRequestError } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import {
  actor,
  department,
  finding,
  iface,
  model,
  module,
  process,
  role,
  system,
  transactionData,
} from "./builders";
import { exampleDiagnostics, exampleModel, exampleStepSequences } from "./example";
import { journey } from "./request";

/** crm writes an offer, erp reads it (no interface: Medienbruch) and writes an order, wms reads it. */
function shop(...extra: ModelElement[]) {
  return model(
    department("vertrieb"),
    role("vertrieb.innendienst"),
    system("crm"),
    system("erp"),
    module("erp.vertrieb"),
    system("wms"),
    transactionData("angebot", { name: "Angebot" }),
    transactionData("auftrag", { name: "Auftrag" }),
    iface("erp_wms", "erp", "wms", { carries: ["auftrag"], protocol: "rest" }),
    process("o2c", {
      department: "vertrieb",
      steps: [
        { id: "angebot", name: "Angebot", system: "crm", writes: ["angebot"] },
        {
          id: "auftrag",
          name: "Auftrag",
          system: "erp.vertrieb",
          reads: ["angebot"],
          writes: ["auftrag"],
          role: "vertrieb.innendienst",
        },
        { id: "liefern", name: "Liefern", system: "wms", reads: ["auftrag"] },
      ],
    }),
    ...extra,
  );
}

const medienbruch = finding("C4V-PR-003", "warning", "process:o2c", {
  process: "process:o2c",
  data: "data:angebot",
  fromStep: "angebot",
  fromSystem: "element:crm",
  toStep: "auftrag",
  toSystem: "element:erp",
});

describe("process journey", () => {
  test("needs a process as focus", () => {
    const error = (focus?: ElementKey) => {
      try {
        deriveView(shop(), { ...journey("process:o2c"), focus });
      } catch (thrown) {
        return thrown instanceof ViewRequestError ? [thrown.code, thrown.focus] : thrown;
      }
      return undefined;
    };
    expect(error()).toEqual(["focusRequired", undefined]);
    expect(error("process:nope")).toEqual(["focusNotFound", "process:nope"]);
    expect(error("element:crm")).toEqual(["focusKind", "element:crm"]);
  });

  test("draws the touched systems with step elements nested and numbered", () => {
    const graph = deriveView(shop(), journey("process:o2c"));
    expect(graph.nodes.map((n) => [n.id, n.parent, n.details.steps])).toEqual([
      ["element:crm", undefined, [1]],
      ["element:erp", undefined, undefined],
      ["element:erp.vertrieb", "element:erp", [2]],
      ["element:wms", undefined, [3]],
    ]);
    expect(graph.journey?.steps.map((s) => [s.number, s.id, s.node])).toEqual([
      [1, "angebot", "element:crm"],
      [2, "auftrag", "element:erp.vertrieb"],
      [3, "liefern", "element:wms"],
    ]);
  });

  test("a Medienbruch is a handover edge between the step nodes, with the finding on it", () => {
    const graph = deriveView(shop(), journey("process:o2c"), [medienbruch]);
    const handover = graph.edges.find((edge) => edge.kind === "handover");
    expect(handover).toEqual({
      id: "edge:handover:element:crm|element:erp.vertrieb",
      kind: "handover",
      source: "element:crm",
      target: "element:erp.vertrieb",
      elements: ["data:angebot", "process:o2c"],
      label: { text: "Angebot" },
      bidirectional: false,
      status: [],
      severity: "warning",
      details: { carries: ["data:angebot"], steps: [2] },
    });
    expect(graph.badges.map((badge) => [badge.target, badge.kind])).toEqual([
      ["edge:handover:element:crm|element:erp.vertrieb", "finding"],
    ]);
    expect(graph.legend.filter((entry) => entry.facet === "edge")).toEqual([
      { facet: "edge", value: "interface", label: { key: "views.legend.edge.interface" } },
      { facet: "edge", value: "handover", label: { key: "views.legend.edge.handover" } },
    ]);
    expect(graph.legend.filter((entry) => entry.facet === "step")).toEqual([
      { facet: "step", value: "number", label: { key: "views.legend.step.number" } },
    ]);
    // Without the finding the handover is still drawn, from the analysis.
    const plain = deriveView(shop(), journey("process:o2c"));
    expect(plain.edges.find((edge) => edge.kind === "handover")?.severity).toBeUndefined();
  });

  test("the steps list their findings; handovers name the edges that draw them", () => {
    const step = finding("C4V-PR-005", "warning", "process:o2c", {
      process: "process:o2c",
      step: "liefern",
      data: "data:auftrag",
      system: "element:wms",
    });
    const data = deriveView(shop(), journey("process:o2c"), [medienbruch, step]).journey;
    expect(data?.steps.map((s) => [s.id, s.severity, s.codes])).toEqual([
      ["angebot", undefined, undefined],
      ["auftrag", "warning", ["C4V-PR-003"]],
      ["liefern", "warning", ["C4V-PR-005"]],
    ]);
    expect(data?.handovers).toEqual([
      {
        data: "data:angebot",
        from: 1,
        to: 2,
        fromSystem: "element:crm",
        toSystem: "element:erp",
        interfaces: [],
        medienbruch: true,
        edges: ["edge:handover:element:crm|element:erp.vertrieb"],
      },
      {
        data: "data:auftrag",
        from: 2,
        to: 3,
        fromSystem: "element:erp",
        toSystem: "element:wms",
        interfaces: ["interface:erp_wms"],
        medienbruch: false,
        edges: ["edge:interface:erp_wms"],
      },
    ]);
  });

  test("a manual interface documents the Medienbruch: both its edge and the handover edge draw it", () => {
    const manual = iface("crm_erp", "crm", "erp", { carries: ["angebot"], protocol: "manual" });
    const graph = deriveView(shop(manual), journey("process:o2c"), [
      {
        ...medienbruch,
        params: { ...medienbruch.params, manualInterfaces: ["interface:crm_erp"] },
      },
    ]);
    expect(graph.edges.map((edge) => [edge.id, edge.kind])).toContainEqual([
      "edge:handover:element:crm|element:erp.vertrieb",
      "handover",
    ]);
    expect(graph.edges.map((edge) => [edge.id, edge.kind])).toContainEqual([
      "edge:interface:crm_erp",
      "interface",
    ]);
    expect(graph.journey?.handovers[0]).toEqual({
      data: "data:angebot",
      from: 1,
      to: 2,
      fromSystem: "element:crm",
      toSystem: "element:erp",
      interfaces: ["interface:crm_erp"],
      medienbruch: true,
      edges: ["edge:handover:element:crm|element:erp.vertrieb", "edge:interface:crm_erp"],
    });
  });

  test("a handover through an integration hub draws the hub and both interfaces, no handover edge", () => {
    const graph = deriveView(
      shop(
        system("esb"),
        iface("crm_esb", "crm", "esb", { carries: ["angebot"], protocol: "rest" }),
        iface("esb_erp", "esb", "erp", { carries: ["angebot"], protocol: "rest" }),
      ),
      journey("process:o2c"),
    );
    // The hub is a node although no step runs on it.
    expect(graph.nodes.map((node) => [node.id, node.details.steps])).toContainEqual([
      "element:esb",
      undefined,
    ]);
    const edges = graph.edges.map((edge) => [edge.id, edge.kind, edge.source, edge.target]);
    expect(edges).toContainEqual([
      "edge:interface:crm_esb",
      "interface",
      "element:crm",
      "element:esb",
    ]);
    expect(edges).toContainEqual([
      "edge:interface:esb_erp",
      "interface",
      "element:esb",
      "element:erp",
    ]);
    expect(graph.edges.filter((edge) => edge.kind === "handover")).toEqual([]);
    expect(graph.journey?.handovers[0]).toEqual({
      data: "data:angebot",
      from: 1,
      to: 2,
      fromSystem: "element:crm",
      toSystem: "element:erp",
      interfaces: ["interface:crm_esb", "interface:esb_erp"],
      medienbruch: false,
      edges: ["edge:interface:crm_esb", "edge:interface:esb_erp"],
    });
  });

  test("interface edges carry the steps they serve; Experts see the technicalities", () => {
    const edge = (audience: "keyUser" | "expert") =>
      deriveView(shop(), journey("process:o2c", { audience })).edges.find(
        (e) => e.id === "edge:interface:erp_wms",
      );
    expect(edge("keyUser")).toMatchObject({
      source: "element:erp",
      target: "element:wms",
      label: { text: "erp_wms" },
      details: { carries: ["data:auftrag"], steps: [3] },
    });
    expect(edge("keyUser")?.details.protocol).toBeUndefined();
    expect(edge("expert")?.details.protocol).toBe("rest");
  });

  test("follows the BPMN step order of the context; unplaced steps are listed, not numbered", () => {
    const sequences: StepSequences = {
      "process:o2c": { order: ["start", "liefern", "angebot"], lanes: {} },
    };
    const data = deriveView(shop(), journey("process:o2c"), [], {
      stepSequences: sequences,
    }).journey;
    expect(data?.steps.map((s) => [s.number, s.id])).toEqual([
      [1, "liefern"],
      [2, "angebot"],
    ]);
    expect(data?.unplacedSteps).toEqual(["auftrag"]);
  });

  // A writer in a pool drawn below the reader's counts along a message flow, so a handover
  // can lead from a later step to an earlier one (`Handover.fromIndex > toIndex`).
  test("a handover from a later step: the writer sits in a pool drawn below the reader's", () => {
    const built = model(
      department("vertrieb"),
      system("crm"),
      system("erp"),
      transactionData("angebot", { name: "Angebot" }),
      process("o2c", {
        department: "vertrieb",
        steps: [
          { id: "W", name: "Angebot", system: "crm", writes: ["angebot"] },
          { id: "R", name: "Auftrag", system: "erp", reads: ["angebot"] },
        ],
      }),
    );
    // The reader's pool P1 comes first in step order; W in P2 reaches it over the message flow
    // W → S1.
    const sequences: StepSequences = {
      "process:o2c": {
        order: ["S1", "R", "S2", "W"],
        lanes: {},
        flow: {
          successors: { S1: ["R"], S2: ["W"], W: ["S1"] },
          pools: { R: "P1", S1: "P1", S2: "P2", W: "P2" },
          unreached: [],
        },
      },
    };
    const graph = deriveView(built, journey("process:o2c"), [], { stepSequences: sequences });
    expect(graph.journey?.steps.map((s) => [s.number, s.id])).toEqual([
      [1, "R"],
      [2, "W"],
    ]);
    expect(graph.journey?.handovers).toEqual([
      {
        data: "data:angebot",
        from: 2,
        to: 1,
        fromSystem: "element:crm",
        toSystem: "element:erp",
        interfaces: [],
        medienbruch: true,
        edges: ["edge:handover:element:crm|element:erp"],
      },
    ]);
    // The Medienbruch edge still points from the writing step's node to the reading step's.
    expect(graph.edges.filter((edge) => edge.kind === "handover")).toEqual([
      {
        id: "edge:handover:element:crm|element:erp",
        kind: "handover",
        source: "element:crm",
        target: "element:erp",
        elements: ["data:angebot", "process:o2c"],
        label: { text: "Angebot" },
        bidirectional: false,
        status: [],
        details: { carries: ["data:angebot"], steps: [1] },
      },
    ]);
  });

  test("a step without a role takes the performer of its BPMN lane", () => {
    const graph = deriveView(exampleModel(), journey("process:o2c"), exampleDiagnostics(), {
      stepSequences: exampleStepSequences(),
    });
    expect(graph.journey?.steps.map((s) => [s.id, s.performer])).toEqual([
      ["Task_Angebot", "role:vertrieb.innendienst"],
      ["Task_Auftrag", "role:vertrieb.innendienst"],
      ["Task_Auftragsbestaetigung", "role:vertrieb.innendienst"],
      ["Task_Kommissionieren", "role:logistik.versand"],
      ["Task_Versand", "role:logistik.versand"],
      ["Task_Rechnung", "role:vertrieb.innendienst"],
    ]);
    expect(graph.journey?.bpmnFile).toBe("departments/vertrieb/processes/order-to-cash.bpmn");
  });

  test("two Medienbrüche between the same step nodes are one edge without a label", () => {
    const built = model(
      department("vertrieb"),
      system("crm"),
      system("erp"),
      transactionData("angebot"),
      transactionData("notiz"),
      process("o2c", {
        department: "vertrieb",
        steps: [
          { id: "a", name: "A", system: "crm", writes: ["angebot", "notiz"] },
          { id: "b", name: "B", system: "erp", reads: ["angebot", "notiz"] },
        ],
      }),
    );
    const edges = deriveView(built, journey("process:o2c")).edges;
    expect(edges).toEqual([
      {
        id: "edge:handover:element:crm|element:erp",
        kind: "handover",
        source: "element:crm",
        target: "element:erp",
        elements: ["data:angebot", "data:notiz", "process:o2c"],
        bidirectional: false,
        status: [],
        details: { carries: ["data:angebot", "data:notiz"], steps: [2] },
      },
    ]);
  });

  test("refs name every referenced element, with the system of a module", () => {
    const refs = deriveView(shop(), journey("process:o2c")).journey?.refs ?? {};
    expect(Object.keys(refs)).toEqual([
      "data:angebot",
      "data:auftrag",
      "element:crm",
      "element:erp",
      "element:erp.vertrieb",
      "element:wms",
      "interface:erp_wms",
      "process:o2c",
      "role:vertrieb.innendienst",
    ]);
    expect(refs["element:erp.vertrieb"]).toEqual({
      kind: "module",
      name: "vertrieb",
      system: "element:erp",
    });
  });

  test("findings about other elements of the journey resolve by target", () => {
    const local = finding("C4V-IF-002", "info", "interface:erp_wms");
    const graph = deriveView(shop(), journey("process:o2c"), [local]);
    expect(graph.edges.find((e) => e.id === "edge:interface:erp_wms")?.severity).toBe("info");
  });
});

describe("called processes (ADR-0048)", () => {
  /** The quality department's process, with an own part unknown to the calling steps. */
  const inspection = process("pruefen", {
    name: "Ware prüfen",
    department: "qualitaet",
    properties: { review_status: "draft" },
    steps: [
      { id: "messen", system: "qms", reads: ["pruefplan"], writes: ["befund"], calls: "alt" },
      { id: "buchen", system: "erp.lager", reads: ["befund", "pruefplan"] },
    ],
  });

  function receiving(calls: { readonly first?: string; readonly second?: string }) {
    return model(
      department("logistik"),
      department("qualitaet"),
      system("wms"),
      system("qms"),
      system("erp"),
      module("erp.lager"),
      transactionData("lieferung"),
      transactionData("pruefplan"),
      transactionData("befund"),
      iface("wms_erp", "wms", "erp", { carries: ["lieferung"] }),
      process("wareneingang", {
        department: "logistik",
        steps: [
          { id: "annehmen", system: "wms", writes: ["lieferung"], calls: calls.first },
          { id: "einlagern", system: "erp", reads: ["lieferung"], calls: calls.second },
        ],
      }),
      inspection,
      process("alt", { department: "qualitaet", properties: { lifecycle: "end_of_life" } }),
    );
  }

  test("a step names the process that describes it, and `called` says what that one is", () => {
    const view = deriveView(receiving({ first: "pruefen" }), journey("process:wareneingang"));
    expect(view.journey?.steps.map((step) => step.calls)).toEqual(["process:pruefen", undefined]);
    // One level deep: the called process's own call is not followed.
    expect(view.journey?.called).toEqual([
      {
        process: "process:pruefen",
        department: "org:qualitaet",
        archived: false,
        reviewStatus: "draft",
        systems: ["element:erp", "element:qms"],
        reads: ["data:befund", "data:pruefplan"],
        writes: ["data:befund"],
      },
    ]);
    expect(Object.keys(view.journey?.refs ?? {})).toEqual(
      expect.arrayContaining([
        "data:befund",
        "data:pruefplan",
        "element:qms",
        "org:qualitaet",
        "process:pruefen",
      ]),
    );
  });

  test("two steps that call one process give one entry; entries are in key order", () => {
    const one = deriveView(
      receiving({ first: "pruefen", second: "pruefen" }),
      journey("process:wareneingang"),
    );
    expect(one.journey?.called?.map((called) => called.process)).toEqual(["process:pruefen"]);
    const two = deriveView(
      receiving({ first: "pruefen", second: "alt" }),
      journey("process:wareneingang"),
    );
    expect(two.journey?.called?.map((called) => [called.process, called.archived])).toEqual([
      ["process:alt", true],
      ["process:pruefen", false],
    ]);
    expect(two.journey?.called?.[0]).not.toHaveProperty("reviewStatus");
  });

  test("a call that names no process is left out", () => {
    const view = deriveView(receiving({ first: "fehlt" }), journey("process:wareneingang"));
    expect(view.journey?.steps[0]).not.toHaveProperty("calls");
    expect(view.journey).not.toHaveProperty("called");
  });

  test("a call changes no node, edge or handover: the system path stays the calling process's", () => {
    const plain = deriveView(receiving({}), journey("process:wareneingang"));
    const linked = deriveView(receiving({ first: "pruefen" }), journey("process:wareneingang"));
    expect(linked.nodes).toEqual(plain.nodes);
    expect(linked.edges).toEqual(plain.edges);
    expect(linked.journey?.handovers).toEqual(plain.journey?.handovers);
    expect(plain.journey?.handovers).toHaveLength(1);
  });

  test("an external party the called process talks to is none of its systems", () => {
    const plain = receiving({ first: "pruefen" });
    const view = deriveView(
      model(
        ...Object.values(plain.elements).filter((element) => element.key !== "process:pruefen"),
        actor("labor"),
        iface("qms_labor", "qms", "labor"),
        process("pruefen", {
          department: "qualitaet",
          steps: [{ id: "beauftragen", system: "qms", via: ["qms_labor"] }],
        }),
      ),
      journey("process:wareneingang"),
    );
    expect(view.journey?.called?.[0]?.systems).toEqual(["element:qms"]);
    expect(view.journey?.refs).not.toHaveProperty("element:labor");
  });

  test("the data of a step outside the called process's BPMN order counts too", () => {
    const view = deriveView(receiving({ first: "pruefen" }), journey("process:wareneingang"), [], {
      stepSequences: { "process:pruefen": { order: ["buchen"] } },
    });
    expect(view.journey?.called?.[0]?.writes).toEqual(["data:befund"]);
  });
});
