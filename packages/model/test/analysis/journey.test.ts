import {
  type CompanyModel,
  flowReaches,
  type ModelElement,
  type Process,
  type ProcessJourney,
  type ProcessKey,
  processJourney,
  type StepFlow,
  type StepSequence,
  sequenceOf,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { relatedData } from "../../src/analysis/journey";
import {
  actor,
  group,
  iface,
  masterData,
  model,
  module,
  process,
  type StepSpec,
  system,
  transactionData,
} from "../builders";
import { musterMaschinenbau, O2C_SEQUENCE } from "../fixtures/muster-fertigung";

function processOf(m: CompanyModel, key: ProcessKey): Process {
  const found = m.elements[key];
  if (found === undefined) throw new Error(`No process ${key}`);
  return found;
}

/** A model with the given extra elements plus one process `p` with these steps. */
function journeyOf(
  steps: readonly StepSpec[],
  elements: readonly ModelElement[],
  sequence?: StepSequence,
) {
  const m = model(...elements, process("p", { department: "d", steps }));
  return processJourney(m, processOf(m, "process:p"), sequence);
}

const handoversOf = (journey: ProcessJourney) =>
  journey.handovers.map((h) => `${h.data} ${h.fromStep}→${h.toStep} [${h.interfaces.join(",")}]`);

describe("processJourney on the example workspace", () => {
  const m = musterMaschinenbau();

  test("Order-to-Cash in BPMN order: CRM → ERP (Medienbruch) → WMS → carrier portal → ERP → DMS", () => {
    const journey = processJourney(m, processOf(m, "process:o2c"), O2C_SEQUENCE);
    expect(journey.process).toBe("process:o2c");
    expect(journey.steps.map((s) => [s.id, s.element, s.system, s.performer])).toEqual([
      ["Task_Angebot", "element:crm", "element:crm", "role:vertrieb.innendienst"],
      ["Task_Auftrag", "element:erp.vertrieb", "element:erp", "role:vertrieb.innendienst"],
      [
        "Task_Auftragsbestaetigung",
        "element:erp.vertrieb",
        "element:erp",
        "role:vertrieb.innendienst",
      ],
      ["Task_Kommissionieren", "element:wms", "element:wms", "role:logistik.versand"],
      ["Task_Versand", "element:wms", "element:wms", "role:logistik.versand"],
      ["Task_Rechnung", "element:erp.fibu", "element:erp", "role:vertrieb.innendienst"],
    ]);
    expect(journey.handovers).toEqual([
      {
        data: "data:angebot",
        fromIndex: 0,
        toIndex: 1,
        fromStep: "Task_Angebot",
        toStep: "Task_Auftrag",
        fromSystem: "element:crm",
        toSystem: "element:erp",
        interfaces: [],
        medienbruch: true,
      },
      {
        data: "data:kundenauftrag",
        fromIndex: 1,
        toIndex: 3,
        fromStep: "Task_Auftrag",
        toStep: "Task_Kommissionieren",
        fromSystem: "element:erp",
        toSystem: "element:wms",
        interfaces: ["interface:erp_wms"],
        medienbruch: false,
      },
      {
        data: "data:lieferschein",
        fromIndex: 3,
        toIndex: 5,
        fromStep: "Task_Kommissionieren",
        toStep: "Task_Rechnung",
        fromSystem: "element:wms",
        toSystem: "element:erp",
        interfaces: ["interface:wms_erp"],
        medienbruch: false,
      },
    ]);
    expect(journey.interfaces).toEqual([
      "interface:erp_dms_belege",
      "interface:erp_wms",
      "interface:wms_erp",
      "interface:wms_spedition",
    ]);
    expect(journey.elements).toEqual([
      "element:crm",
      "element:dms",
      "element:erp",
      "element:speditionsportal",
      "element:wms",
    ]);
    expect(journey.unplacedSteps).toEqual([]);
  });

  test("Procure-to-Pay in written order: every handover has an interface", () => {
    const journey = processJourney(m, processOf(m, "process:p2p"));
    expect(journey.steps.map((s) => s.id)).toEqual([
      "bedarf",
      "bestellen",
      "freigabe",
      "versenden",
      "wareneingang",
      "rechnungspruefung",
    ]);
    const freigabe = journey.steps[2];
    expect(freigabe?.system).toBeUndefined();
    expect(freigabe?.manual).toBe(true);
    expect(freigabe?.performer).toBe("role:einkauf.einkaeufer");
    expect(handoversOf(journey)).toEqual([
      "data:bestellung bestellen→versenden [interface:erp_edi_bestellung]",
      "data:bestellung bestellen→wareneingang [interface:erp_wms]",
      "data:wareneingang wareneingang→rechnungspruefung [interface:wms_erp]",
    ]);
    expect(journey.elements).toEqual([
      "element:edi",
      "element:erp",
      "element:lieferant",
      "element:wms",
    ]);
  });

  test("Plan-to-Produce reaches the shop floor through the MES interfaces", () => {
    const journey = processJourney(m, processOf(m, "process:plan_to_produce"));
    expect(handoversOf(journey)).toEqual([
      "data:fertigungsauftrag planen→feinplanung [interface:erp_mes_fa]",
      "data:rueckmeldung fertigen→abschliessen [interface:mes_erp_rm]",
    ]);
    expect(journey.elements).toEqual([
      "element:bde_werk_a",
      "element:edge_werk_b",
      "element:erp",
      "element:mes",
    ]);
  });

  test("is plain JSON", () => {
    const journey = processJourney(m, processOf(m, "process:o2c"), O2C_SEQUENCE);
    expect(JSON.parse(JSON.stringify(journey))).toStrictEqual(journey);
  });
});

describe("handovers", () => {
  const twoSystems = [system("a"), system("b"), transactionData("d")];
  const aToB: readonly StepSpec[] = [
    { id: "w", system: "a", writes: ["d"] },
    { id: "r", system: "b", reads: ["d"] },
  ];

  test("without an interface carrying the data, a handover is a Medienbruch", () => {
    expect(journeyOf(aToB, twoSystems).handovers).toMatchObject([
      { data: "data:d", fromSystem: "element:a", toSystem: "element:b", medienbruch: true },
    ]);
  });

  test("an interface in the other direction, or carrying other data, does not count", () => {
    const elements = [
      ...twoSystems,
      transactionData("other"),
      iface("b_a", "b", "a", { carries: ["d"] }),
      iface("a_b", "a", "b", { carries: ["other"] }),
    ];
    expect(journeyOf(aToB, elements).handovers[0]?.medienbruch).toBe(true);
  });

  test("a manual interface is listed but leaves the Medienbruch; an automated one resolves it", () => {
    const manual = iface("a_b_excel", "a", "b", { protocol: "manual", carries: ["d"] });
    const journey = journeyOf(aToB, [...twoSystems, manual]);
    expect(journey.handovers).toMatchObject([
      { data: "data:d", interfaces: ["interface:a_b_excel"], medienbruch: true },
    ]);
    expect(journey.interfaces).toEqual(["interface:a_b_excel"]);

    const rest = iface("a_b_rest", "a", "b", { protocol: "rest", carries: ["d"] });
    expect(journeyOf(aToB, [...twoSystems, manual, rest]).handovers).toMatchObject([
      { interfaces: ["interface:a_b_excel", "interface:a_b_rest"], medienbruch: false },
    ]);
  });

  test("a bidirectional interface counts both ways", () => {
    const elements = [
      ...twoSystems,
      iface("ab", "b", "a", { bidirectional: true, carries: ["d"] }),
    ];
    expect(journeyOf(aToB, elements).handovers[0]?.interfaces).toEqual(["interface:ab"]);
  });

  test("interface endpoints and step systems are compared at system level", () => {
    const elements = [
      ...twoSystems,
      module("a.x"),
      module("b.y"),
      iface("ab", "a.x", "b", { carries: ["d"] }),
    ];
    const steps: readonly StepSpec[] = [
      { id: "w", system: "a", writes: ["d"] },
      { id: "r", system: "b.y", reads: ["d"] },
    ];
    expect(journeyOf(steps, elements).handovers).toMatchObject([
      { fromSystem: "element:a", toSystem: "element:b", interfaces: ["interface:ab"] },
    ]);
  });

  test("steps on parts of the same system hand nothing over", () => {
    const elements = [...twoSystems, module("a.x"), module("a.y")];
    const steps: readonly StepSpec[] = [
      { id: "w", system: "a.x", writes: ["d"] },
      { id: "r", system: "a.y", reads: ["d"] },
    ];
    expect(journeyOf(steps, elements).handovers).toEqual([]);
  });

  test("middleware counts: source → middleware, middleware → target, source → target", () => {
    const elements = [
      ...twoSystems,
      system("mw"),
      actor("partner"),
      iface("a_partner", "a", "partner", { middleware: "mw", carries: ["d"] }),
    ];
    const via = (from: string, to: string) =>
      journeyOf(
        [
          { id: "w", system: from, writes: ["d"] },
          { id: "r", system: to, reads: ["d"] },
        ],
        elements,
      ).handovers[0]?.interfaces;
    expect(via("a", "mw")).toEqual(["interface:a_partner"]);
    expect(via("mw", "element:partner")).toEqual(["interface:a_partner"]);
    expect(via("a", "element:partner")).toEqual(["interface:a_partner"]);
    expect(via("mw", "a")).toEqual([]);
  });

  test("an interface may carry the data's master-data object or one of its groups", () => {
    const elements = [
      system("a"),
      system("b"),
      masterData("material"),
      group("material.dispo"),
      group("material.vertrieb"),
      iface("object", "a", "b", { carries: ["material"] }),
      iface("group", "a", "b", { carries: ["material.dispo"] }),
      iface("sibling", "a", "b", { carries: ["material.vertrieb"] }),
    ];
    const carriers = (data: string) =>
      journeyOf(
        [
          { id: "w", system: "a", writes: [data] },
          { id: "r", system: "b", reads: [data] },
        ],
        elements,
      ).handovers[0]?.interfaces;
    expect(carriers("material.dispo")).toEqual(["interface:group", "interface:object"]);
    expect(carriers("material")).toEqual([
      "interface:group",
      "interface:object",
      "interface:sibling",
    ]);
  });

  test("the closest preceding writer counts, not an earlier one or the reader itself", () => {
    const elements = [...twoSystems, system("c"), iface("c_b", "c", "b", { carries: ["d"] })];
    const steps: readonly StepSpec[] = [
      { id: "first", system: "a", writes: ["d"] },
      { id: "second", system: "c", writes: ["d"] },
      { id: "r", system: "b", reads: ["d"], writes: ["d"] },
    ];
    expect(handoversOf(journeyOf(steps, elements))).toEqual(["data:d second→r [interface:c_b]"]);
  });

  test("reads without a preceding writer are no handovers", () => {
    const steps: readonly StepSpec[] = [
      { id: "r", system: "b", reads: ["d"] },
      { id: "w", system: "a", writes: ["d"] },
    ];
    expect(journeyOf(steps, twoSystems).handovers).toEqual([]);
  });

  describe("a step without a system is transparent", () => {
    test("the last system writer hands over: print, sign on paper, retype", () => {
      const steps: readonly StepSpec[] = [
        { id: "w", system: "a", writes: ["d"] },
        { id: "paper", manual: true, reads: ["d"], writes: ["d"] },
        { id: "r", system: "b", reads: ["d"] },
      ];
      const journey = journeyOf(steps, twoSystems);
      expect(handoversOf(journey)).toEqual(["data:d w→r []"]);
      expect(journey.handovers[0]).toMatchObject({ fromIndex: 0, toIndex: 2, medienbruch: true });
      // The by-hand step itself neither receives the data nor hands it over.
      expect(journey.steps[1]).toMatchObject({ id: "paper", manual: true });
      expect(journey.steps[1]?.system).toBeUndefined();
    });

    test("so does a step with data linked but no system yet", () => {
      const steps: readonly StepSpec[] = [
        { id: "w", system: "a", writes: ["d"] },
        { id: "open", writes: ["d"] },
        { id: "r", system: "b", reads: ["d"] },
      ];
      expect(handoversOf(journeyOf(steps, twoSystems))).toEqual(["data:d w→r []"]);
    });

    test("an interface between the two systems resolves the handover as without the step", () => {
      const steps: readonly StepSpec[] = [
        { id: "w", system: "a", writes: ["d"] },
        { id: "paper", manual: true, writes: ["d"] },
        { id: "r", system: "b", reads: ["d"] },
      ];
      const elements = [...twoSystems, iface("a_b", "a", "b", { carries: ["d"] })];
      expect(journeyOf(steps, elements).handovers).toMatchObject([
        { fromStep: "w", interfaces: ["interface:a_b"], medienbruch: false },
      ]);
    });

    test("data written only by hand has no writer: no handover", () => {
      const steps: readonly StepSpec[] = [
        { id: "paper", manual: true, writes: ["d"] },
        { id: "r", system: "b", reads: ["d"] },
      ];
      expect(journeyOf(steps, twoSystems).handovers).toEqual([]);
    });

    test("a by-hand step after a writer on the reading system hides nothing", () => {
      const steps: readonly StepSpec[] = [
        { id: "w", system: "a", writes: ["d"] },
        { id: "own", system: "b", writes: ["d"] },
        { id: "paper", manual: true, writes: ["d"] },
        { id: "r", system: "b", reads: ["d"] },
      ];
      expect(journeyOf(steps, twoSystems).handovers).toEqual([]);
    });

    test("across pools too: a by-hand writer in the pool below is passed through", () => {
      // P1: S1 → R; P2: S2 → W → Paper → (message) → S1.
      const order = ["S1", "R", "S2", "W", "Paper"];
      const flow: StepFlow = {
        successors: { Paper: ["S1"], S1: ["R"], S2: ["W"], W: ["Paper"] },
        pools: { Paper: "P2", R: "P1", S1: "P1", S2: "P2", W: "P2" },
        unreached: [],
      };
      const steps: readonly StepSpec[] = [
        { id: "R", system: "b", reads: ["d"] },
        { id: "W", system: "a", writes: ["d"] },
        { id: "Paper", manual: true, writes: ["d"] },
      ];
      expect(handoversOf(journeyOf(steps, twoSystems, { order, flow }))).toEqual(["data:d W→R []"]);
    });
  });

  describe("writer and reader name master data at different granularity", () => {
    const kunde = [
      system("a"),
      system("b"),
      system("c"),
      masterData("kunde"),
      group("kunde.adresse"),
      group("kunde.bonitaet"),
    ];
    const handed = (steps: readonly StepSpec[], ...more: readonly ModelElement[]) =>
      journeyOf(steps, [...kunde, ...more]).handovers;

    test("a group written, its object read: a handover of the object", () => {
      const steps: readonly StepSpec[] = [
        { id: "w", system: "a", writes: ["kunde.adresse"] },
        { id: "r", system: "b", reads: ["kunde"] },
      ];
      expect(handed(steps)).toMatchObject([
        { data: "data:kunde", fromStep: "w", toStep: "r", medienbruch: true },
      ]);
    });

    test("the object written, one of its groups read: a handover of the group", () => {
      const steps: readonly StepSpec[] = [
        { id: "w", system: "a", writes: ["kunde"] },
        { id: "r", system: "b", reads: ["kunde.bonitaet"] },
      ];
      expect(handed(steps)).toMatchObject([
        { data: "data:kunde.bonitaet", fromStep: "w", toStep: "r", medienbruch: true },
      ]);
    });

    test("a sibling group is no writer", () => {
      const steps: readonly StepSpec[] = [
        { id: "w", system: "a", writes: ["kunde.adresse"] },
        { id: "r", system: "b", reads: ["kunde.bonitaet"] },
      ];
      expect(handed(steps)).toEqual([]);
    });

    test("a step writing exactly the data wins over a closer one at another granularity", () => {
      const steps: readonly StepSpec[] = [
        { id: "exact", system: "a", writes: ["kunde"] },
        { id: "closer", system: "c", writes: ["kunde.adresse"] },
        { id: "r", system: "b", reads: ["kunde"] },
      ];
      expect(handed(steps).map((h) => h.fromStep)).toEqual(["exact"]);
    });

    test("of several at another granularity the closest one counts", () => {
      const steps: readonly StepSpec[] = [
        { id: "first", system: "a", writes: ["kunde.adresse"] },
        { id: "second", system: "c", writes: ["kunde.bonitaet"] },
        { id: "r", system: "b", reads: ["kunde"] },
      ];
      expect(handed(steps).map((h) => h.fromStep)).toEqual(["second"]);
    });

    test("a writer on the reading system at another granularity is no handover", () => {
      const steps: readonly StepSpec[] = [
        { id: "w", system: "b", writes: ["kunde.adresse"] },
        { id: "r", system: "b", reads: ["kunde"] },
      ];
      expect(handed(steps)).toEqual([]);
    });

    test("an interface has to carry what was written or read, not a sibling group", () => {
      const groupToObject: readonly StepSpec[] = [
        { id: "w", system: "a", writes: ["kunde.adresse"] },
        { id: "r", system: "b", reads: ["kunde"] },
      ];
      const sibling = iface("sibling", "a", "b", { carries: ["kunde.bonitaet"] });
      expect(handed(groupToObject, sibling)).toMatchObject([{ interfaces: [], medienbruch: true }]);
      const written = iface("written", "a", "b", { carries: ["kunde.adresse"] });
      const object = iface("object", "a", "b", { carries: ["kunde"] });
      expect(handed(groupToObject, sibling, written, object)).toMatchObject([
        { interfaces: ["interface:object", "interface:written"], medienbruch: false },
      ]);

      const objectToGroup: readonly StepSpec[] = [
        { id: "w", system: "a", writes: ["kunde"] },
        { id: "r", system: "b", reads: ["kunde.bonitaet"] },
      ];
      expect(handed(objectToGroup, written)).toMatchObject([{ interfaces: [] }]);
      expect(handed(objectToGroup, sibling, object)).toMatchObject([
        { interfaces: ["interface:object", "interface:sibling"], medienbruch: false },
      ]);
    });

    test("transaction data has no other granularity", () => {
      const steps: readonly StepSpec[] = [
        { id: "w", system: "a", writes: ["other"] },
        { id: "r", system: "b", reads: ["d"] },
      ];
      expect(handed(steps, transactionData("d"), transactionData("other"))).toEqual([]);
    });
  });

  test("handovers are ordered by reading step, then data key", () => {
    const elements = [...twoSystems, transactionData("c")];
    const steps: readonly StepSpec[] = [
      { id: "w", system: "a", writes: ["d", "c"] },
      { id: "r1", system: "b", reads: ["d", "c", "d"] },
      { id: "r2", system: "a", reads: ["c"], writes: ["c"] },
      { id: "r3", system: "b", reads: ["c"] },
    ];
    expect(handoversOf(journeyOf(steps, elements))).toEqual([
      "data:c w→r1 []",
      "data:d w→r1 []",
      "data:c r2→r3 []",
    ]);
  });
});

describe("step order", () => {
  const elements = [system("a"), system("b"), transactionData("d")];
  const steps: readonly StepSpec[] = [
    { id: "r", system: "b", reads: ["d"] },
    { id: "w", system: "a", writes: ["d"] },
    { id: "orphan", system: "a" },
  ];

  test("follows the given sequence, skipping ids without a step and repeated ids", () => {
    const journey = journeyOf(steps, elements, { order: ["Start", "w", "Gateway", "r", "w"] });
    expect(journey.steps.map((s) => s.id)).toEqual(["w", "r"]);
    expect(handoversOf(journey)).toEqual(["data:d w→r []"]);
    expect(journey.unplacedSteps).toEqual(["orphan"]);
  });

  test("falls back to the written order", () => {
    const journey = journeyOf(steps, elements);
    expect(journey.steps.map((s) => s.id)).toEqual(["r", "w", "orphan"]);
    expect(journey.handovers).toEqual([]);
  });

  test("a step's own role wins over its lane; unknown lanes give no performer", () => {
    const m = model(
      system("a"),
      process("p", {
        department: "d",
        lanes: [{ id: "Lane_1", role: "lead" }],
        steps: [
          { id: "t1", system: "a" },
          { id: "t2", system: "a", role: "own" },
          { id: "t3", system: "a" },
        ],
      }),
    );
    const journey = processJourney(m, processOf(m, "process:p"), {
      order: ["t1", "t2", "t3"],
      lanes: { t1: "Lane_1", t2: "Lane_1", t3: "Lane_unknown" },
    });
    expect(journey.steps.map((s) => s.performer)).toEqual(["role:d.lead", "role:d.own", undefined]);
  });
});

describe("sequenceOf", () => {
  const sequence: StepSequence = { order: ["w", "r"] };

  test("finds the sequence of a process in a rule or view context", () => {
    expect(sequenceOf({ stepSequences: { "process:p": sequence } }, "process:p")).toBe(sequence);
  });

  test("gives none for other processes, an empty context or inherited keys", () => {
    expect(sequenceOf({ stepSequences: { "process:p": sequence } }, "process:q")).toBeUndefined();
    expect(sequenceOf({}, "process:p")).toBeUndefined();
    const inherited = Object.create({ "process:p": sequence }) as Record<ProcessKey, StepSequence>;
    expect(sequenceOf({ stepSequences: inherited }, "process:p")).toBeUndefined();
  });
});

describe("touched elements and interfaces", () => {
  test("cover via interfaces with their middleware; unresolved via keys are left out", () => {
    const journey = journeyOf(
      [{ id: "send", system: "a", via: ["a_partner", "missing"] }],
      [
        system("a"),
        system("mw"),
        actor("partner"),
        iface("a_partner", "a", "partner", { middleware: "mw" }),
      ],
    );
    expect(journey.steps[0]?.via).toEqual(["interface:a_partner", "interface:missing"]);
    expect(journey.interfaces).toEqual(["interface:a_partner"]);
    expect(journey.elements).toEqual(["element:a", "element:mw", "element:partner"]);
  });
});

/** A flow in one pool `P` from the given successors, with every node of `order` reached. */
function flowOf(
  order: readonly string[],
  successors: Readonly<Record<string, readonly string[]>>,
  unreached: readonly string[] = [],
): StepFlow {
  return { successors, pools: Object.fromEntries(order.map((id) => [id, "P"])), unreached };
}

describe("handovers follow the flows (spec §13 Reachability, ADR-0030)", () => {
  const elements = [system("a"), system("b"), system("c"), transactionData("d")];
  /** Start → Split → X | Y → Join → End, with X before Y in step order. */
  const XOR_ORDER = ["Start", "Split", "X", "Y", "Join", "End"];
  const XOR = flowOf(XOR_ORDER, {
    Start: ["Split"],
    Split: ["X", "Y"],
    X: ["Join"],
    Y: ["Join"],
    Join: ["End"],
  });

  test("a writer on another branch of a split does not hand over", () => {
    const steps: readonly StepSpec[] = [
      { id: "X", system: "a", writes: ["d"] },
      { id: "Y", system: "b", reads: ["d"] },
    ];
    expect(journeyOf(steps, elements, { order: XOR_ORDER, flow: XOR }).handovers).toEqual([]);
    // Without a flow every earlier step reaches, as in written order.
    expect(handoversOf(journeyOf(steps, elements, { order: XOR_ORDER }))).toEqual([
      "data:d X→Y []",
    ]);
  });

  test("a closer writer on another branch no longer hides the writer that reaches", () => {
    const order = ["Start", "W0", "Split", "X", "Y"];
    const flow = flowOf(order, { Start: ["W0"], W0: ["Split"], Split: ["X", "Y"] });
    const steps: readonly StepSpec[] = [
      { id: "W0", system: "a", writes: ["d"] },
      { id: "X", system: "b", writes: ["d"] },
      { id: "Y", system: "b", reads: ["d"] },
    ];
    const journey = journeyOf(steps, elements, { order, flow });
    expect(handoversOf(journey)).toEqual(["data:d W0→Y []"]);
    // Positions stay those of the drawn order.
    expect(journey.handovers[0]).toMatchObject({ fromIndex: 0, toIndex: 2 });
  });

  test("an exact writer that does not reach the reader leaves the other granularity", () => {
    // X writes exactly the read group, but on the other branch; W0's object write reaches Y.
    const order = ["Start", "W0", "Split", "X", "Y"];
    const flow = flowOf(order, { Start: ["W0"], W0: ["Split"], Split: ["X", "Y"] });
    const steps: readonly StepSpec[] = [
      { id: "W0", system: "a", writes: ["material"] },
      { id: "X", system: "c", writes: ["material.dispo"] },
      { id: "Y", system: "b", reads: ["material.dispo"] },
    ];
    const grouped = [...elements, masterData("material"), group("material.dispo")];
    expect(handoversOf(journeyOf(steps, grouped, { order, flow }))).toEqual([
      "data:material.dispo W0→Y []",
    ]);
  });

  test("ordinary sequential handovers still count", () => {
    const order = ["Start", "W", "R"];
    const flow = flowOf(order, { Start: ["W"], W: ["R"] });
    const steps: readonly StepSpec[] = [
      { id: "W", system: "a", writes: ["d"] },
      { id: "R", system: "b", reads: ["d"] },
    ];
    expect(handoversOf(journeyOf(steps, elements, { order, flow }))).toEqual(["data:d W→R []"]);
  });

  describe("every reaching writer hands over (reaching definitions)", () => {
    const steps = (x: StepSpec, y: StepSpec): readonly StepSpec[] => [
      { id: "W0", system: "a", writes: ["d"] },
      x,
      y,
      { id: "S", system: "b", reads: ["d"] },
    ];
    /** Start → W0 → Split → X | Y → Join → S. */
    const order = ["Start", "W0", "Split", "X", "Y", "Join", "S"];
    const flow = flowOf(order, {
      Start: ["W0"],
      W0: ["Split"],
      Split: ["X", "Y"],
      X: ["Join"],
      Y: ["Join"],
      Join: ["S"],
    });

    test("after an XOR join, one handover per branch's last writer", () => {
      const both = steps(
        { id: "X", system: "a", writes: ["d"] },
        { id: "Y", system: "c", writes: ["d"] },
      );
      const journey = journeyOf(both, elements, { order, flow });
      // W0 is overwritten on both branches; X and Y each reach S.
      expect(handoversOf(journey)).toEqual(["data:d X→S []", "data:d Y→S []"]);
      expect(journey.handovers.map((h) => [h.fromIndex, h.toIndex])).toEqual([
        [1, 3],
        [2, 3],
      ]);
    });

    test("the writer before the split, over the branch that does not write", () => {
      // Start → W0 (CRM) → split → X (ERP, writes) | an empty branch → join → S (ERP, reads).
      const probe = steps({ id: "X", system: "b", writes: ["d"] }, { id: "Y", system: "c" });
      const journey = journeyOf(probe, elements, { order, flow });
      expect(handoversOf(journey)).toEqual(["data:d W0→S []"]);
      expect(journey.handovers[0]).toMatchObject({ fromStep: "W0", medienbruch: true });
    });

    test("a by-hand writer on one branch is passed through: the writer before it hands over", () => {
      const byHand = steps(
        { id: "X", manual: true, writes: ["d"] },
        { id: "Y", system: "c", writes: ["d"] },
      );
      expect(handoversOf(journeyOf(byHand, elements, { order, flow }))).toEqual([
        "data:d W0→S []",
        "data:d Y→S []",
      ]);
    });

    test("an interface resolves each handover on its own", () => {
      const both = steps(
        { id: "X", system: "a", writes: ["d"] },
        { id: "Y", system: "c", writes: ["d"] },
      );
      const withInterface = [...elements, iface("a_b", "a", "b", { carries: ["d"] })];
      expect(journeyOf(both, withInterface, { order, flow }).handovers).toMatchObject([
        { fromStep: "X", interfaces: ["interface:a_b"], medienbruch: false },
        { fromStep: "Y", interfaces: [], medienbruch: true },
      ]);
    });

    test("the drawn order does not decide which writers hand over", () => {
      const both = steps(
        { id: "X", system: "a", writes: ["d"] },
        { id: "Y", system: "c", writes: ["d"] },
      );
      const swapped = ["Start", "W0", "Split", "Y", "X", "Join", "S"];
      const journey = journeyOf(both, elements, { order: swapped, flow });
      expect(handoversOf(journey)).toEqual(["data:d Y→S []", "data:d X→S []"]);
    });
  });

  describe("loops", () => {
    // Split → W | R → Join → Back → Split: W reaches R only through the loop.
    const order = ["Start", "Split", "W", "R", "Join", "Back"];
    const flow = flowOf(order, {
      Start: ["Split"],
      Split: ["R", "W"],
      W: ["Join"],
      R: ["Join"],
      Join: ["Back"],
      Back: ["Split"],
    });
    const steps: readonly StepSpec[] = [
      { id: "W", system: "a", writes: ["d"] },
      { id: "R", system: "b", reads: ["d"] },
    ];

    test("a writer that reaches the reader over a loop flow counts, whatever the drawn order", () => {
      expect(handoversOf(journeyOf(steps, elements, { order, flow }))).toEqual(["data:d W→R []"]);
      const swapped = ["Start", "Split", "R", "W", "Join", "Back"];
      const journey = journeyOf(steps, elements, { order: swapped, flow });
      expect(handoversOf(journey)).toEqual(["data:d W→R []"]);
      // The positions stay those of the drawn order: the writer comes after the reader.
      expect(journey.handovers[0]).toMatchObject({ fromIndex: 1, toIndex: 0 });
    });

    test("a writer after the reader on the loop: the next pass reads its write", () => {
      // Start → W0 → R → W → back to R: the first pass reads W0's write, the next ones W's.
      const loopOrder = ["Start", "W0", "R", "W"];
      const loop = flowOf(loopOrder, { Start: ["W0"], W0: ["R"], R: ["W"], W: ["R"] });
      const more: readonly StepSpec[] = [
        { id: "W0", system: "c", writes: ["d"] },
        { id: "R", system: "b", reads: ["d"] },
        { id: "W", system: "a", writes: ["d"] },
      ];
      expect(handoversOf(journeyOf(more, elements, { order: loopOrder, flow: loop }))).toEqual([
        "data:d W0→R []",
        "data:d W→R []",
      ]);
    });

    test("a reader that rewrites the data reads its own earlier write: no handover from it", () => {
      const loopOrder = ["Start", "W0", "R", "Back"];
      const loop = flowOf(loopOrder, { Start: ["W0"], W0: ["R"], R: ["Back"], Back: ["R"] });
      const rewriting: readonly StepSpec[] = [
        { id: "W0", system: "a", writes: ["d"] },
        { id: "R", system: "b", reads: ["d"], writes: ["d"] },
      ];
      expect(handoversOf(journeyOf(rewriting, elements, { order: loopOrder, flow: loop }))).toEqual(
        ["data:d W0→R []"],
      );
    });

    test("a writer on the loop that the reader comes after on every path hides nothing", () => {
      // Start → A → R → Back → A: A writes before R in every pass.
      const loopOrder = ["Start", "A", "R", "Back"];
      const loop = flowOf(loopOrder, { Start: ["A"], A: ["R"], R: ["Back"], Back: ["A"] });
      const single: readonly StepSpec[] = [
        { id: "A", system: "a", writes: ["d"] },
        { id: "R", system: "b", reads: ["d"] },
      ];
      expect(handoversOf(journeyOf(single, elements, { order: loopOrder, flow: loop }))).toEqual([
        "data:d A→R []",
      ]);
    });
  });

  test("an unreached reader keeps the step-order rule: every earlier step reaches it", () => {
    const order = ["Start", "W", "R"];
    const steps: readonly StepSpec[] = [
      { id: "W", system: "a", writes: ["d"] },
      { id: "R", system: "b", reads: ["d"] },
    ];
    const sketch = flowOf(order, {}, ["R", "W"]);
    expect(handoversOf(journeyOf(steps, elements, { order, flow: sketch }))).toEqual([
      "data:d W→R []",
    ]);
  });

  test("a step in another pool reaches only along a message flow", () => {
    const order = ["S1", "W", "S2", "R"];
    const pools = { R: "P2", S1: "P1", S2: "P2", W: "P1" };
    const steps: readonly StepSpec[] = [
      { id: "W", system: "a", writes: ["d"] },
      { id: "R", system: "b", reads: ["d"] },
    ];
    const apart: StepFlow = { successors: { S1: ["W"], S2: ["R"] }, pools, unreached: [] };
    expect(handoversOf(journeyOf(steps, elements, { order, flow: apart }))).toEqual([]);
    const joined: StepFlow = { ...apart, successors: { S1: ["W"], S2: ["R"], W: ["S2"] } };
    expect(handoversOf(journeyOf(steps, elements, { order, flow: joined }))).toEqual([
      "data:d W→R []",
    ]);
  });

  describe("a writer in a pool drawn below the reader's", () => {
    // The reader's pool P1 comes first in step order; W sits in P2, drawn below.
    const order = ["S1", "R", "S2", "W"];
    const pools = { R: "P1", S1: "P1", S2: "P2", W: "P2" };
    const steps: readonly StepSpec[] = [
      { id: "R", system: "b", reads: ["d"] },
      { id: "W", system: "a", writes: ["d"] },
    ];
    const apart: StepFlow = { successors: { S1: ["R"], S2: ["W"] }, pools, unreached: [] };
    const joined: StepFlow = { ...apart, successors: { ...apart.successors, W: ["S1"] } };

    test("counts along a message flow; the positions stay those of the drawn order", () => {
      const journey = journeyOf(steps, elements, { order, flow: joined });
      expect(handoversOf(journey)).toEqual(["data:d W→R []"]);
      expect(journey.handovers[0]).toMatchObject({ fromIndex: 1, toIndex: 0, medienbruch: true });
      expect(journey.steps.map((step) => step.id)).toEqual(["R", "W"]);
    });

    test("does not count without a path, nor against the message flow's direction", () => {
      expect(journeyOf(steps, elements, { order, flow: apart }).handovers).toEqual([]);
      const reverse: StepFlow = { ...apart, successors: { ...apart.successors, R: ["S2"] } };
      expect(journeyOf(steps, elements, { order, flow: reverse }).handovers).toEqual([]);
    });

    test("the same handover whichever pool is drawn on top", () => {
      const swapped = ["S2", "W", "S1", "R"];
      for (const drawn of [order, swapped]) {
        const journey = journeyOf(steps, elements, { order: drawn, flow: joined });
        expect(handoversOf(journey), drawn.join()).toEqual(["data:d W→R []"]);
      }
    });

    test("a writer between the message and the reader overwrites one in a pool below", () => {
      const withEarlier: readonly StepSpec[] = [{ id: "A", system: "c", writes: ["d"] }, ...steps];
      const flow: StepFlow = {
        successors: { A: ["R"], S1: ["A"], S2: ["W"], W: ["S1"] },
        pools: { ...pools, A: "P1" },
        unreached: [],
      };
      const sequence = { order: ["S1", "A", "R", "S2", "W"], flow };
      expect(handoversOf(journeyOf(withEarlier, elements, sequence))).toEqual(["data:d A→R []"]);
    });

    test("of several writers in the pool below, the last one before the message counts", () => {
      // S2 → W1 → W → (message) → S1 → R, and W → Late: Late writes after the message left.
      const more: readonly StepSpec[] = [
        ...steps,
        { id: "W1", system: "c", writes: ["d"] },
        { id: "Late", system: "c", writes: ["d"] },
      ];
      const flow: StepFlow = {
        successors: { S1: ["R"], S2: ["W1"], W: ["Late", "S1"], W1: ["W"] },
        pools: { ...pools, Late: "P2", W1: "P2" },
        unreached: [],
      };
      const sequence = { order: ["S1", "R", "S2", "W1", "W", "Late"], flow };
      expect(handoversOf(journeyOf(more, elements, sequence))).toEqual(["data:d W→R []"]);
    });

    test("a writer after the reader in its own pool counts over a loop flow", () => {
      // R → W → back to R over a loop flow, one pool: the next pass reads W's write.
      const loopOrder = ["S1", "R", "W"];
      const loop = flowOf(loopOrder, { S1: ["R"], R: ["W"], W: ["R"] });
      expect(handoversOf(journeyOf(steps, elements, { order: loopOrder, flow: loop }))).toEqual([
        "data:d W→R []",
      ]);
    });

    test("an unreached reader gets a writer below only along a real path", () => {
      // The fallback "every step before it counts" covers earlier steps only.
      const sketch: StepFlow = { ...apart, unreached: ["R"] };
      expect(journeyOf(steps, elements, { order, flow: sketch }).handovers).toEqual([]);
      const sent: StepFlow = { ...joined, unreached: ["R"] };
      expect(handoversOf(journeyOf(steps, elements, { order, flow: sent }))).toEqual([
        "data:d W→R []",
      ]);
    });

    test("written order has one pool: a later step never counts", () => {
      expect(journeyOf(steps, elements).handovers).toEqual([]);
      expect(journeyOf(steps, elements, { order: ["R", "W"] }).handovers).toEqual([]);
    });
  });
});

describe("indexes per model", () => {
  test("the interface routes and the related data are built once per model object", () => {
    const steps: readonly StepSpec[] = [
      { id: "w", system: "a", writes: ["material"] },
      { id: "r", system: "b", reads: ["material"] },
    ];
    const base = model(
      system("a"),
      system("b"),
      masterData("material"),
      group("material.dispo"),
      iface("a_b", "a", "b", { carries: ["material"] }),
      process("p", { department: "d", steps }),
      process("q", { department: "d", steps }),
    );
    let scans = 0;
    const elements = new Proxy(base.elements, {
      ownKeys(target) {
        scans++;
        return Reflect.ownKeys(target);
      },
    });
    const counted: CompanyModel = { ...base, elements };
    const first = processJourney(counted, processOf(counted, "process:p"));
    const afterFirst = scans;
    const second = processJourney(counted, processOf(counted, "process:q"));
    expect(afterFirst).toBeGreaterThan(0);
    expect(scans).toBe(afterFirst);
    expect(second.handovers).toEqual(first.handovers.map((h) => ({ ...h })));
    expect(relatedData(counted)).toBe(relatedData(counted));
  });
});

describe("flowReaches", () => {
  test("without a flow every step reaches every other", () => {
    const reaches = flowReaches(undefined);
    expect([reaches("a", "b"), reaches("b", "a")]).toEqual([true, true]);
  });

  test("follows the successors; a node reaches itself; unknown readers fall back", () => {
    const reaches = flowReaches(flowOf(["a", "b", "c"], { a: ["b"] }));
    expect([reaches("a", "b"), reaches("b", "a"), reaches("a", "c")]).toEqual([true, false, false]);
    expect([reaches("c", "c"), reaches("a", "unknown")]).toEqual([true, true]);
  });

  test("reads only own keys of the pools", () => {
    const pools = Object.create({ b: "Q" }) as Record<string, string>;
    pools.a = "P";
    // `b` has no pool of its own: not a flow node, so the fallback applies.
    const reaches = flowReaches({ successors: {}, pools, unreached: [] });
    expect(reaches("a", "b")).toBe(true);
    expect([reaches.inFlow?.("a"), reaches.inFlow?.("b")]).toEqual([true, false]);
  });

  test("lastWriters: a writer ends the walk on its path, others pass it on", () => {
    // a → b → d, a → c → d, d → e, e → b (a loop); x is unreached.
    const flow: StepFlow = {
      successors: { a: ["b", "c"], b: ["d"], c: ["d"], d: ["e"], e: ["b"] },
      pools: { a: "P", b: "P", c: "P", d: "P", e: "Q", x: "P" },
      unreached: ["x"],
    };
    const reaches = flowReaches(flow);
    const walk = reaches.lastWriters;
    if (walk === undefined) throw new Error("a flow gives lastWriters");
    const writers =
      (...ids: string[]) =>
      (id: string) =>
        ids.includes(id);
    // b overwrites a on one path; c passes a on along the other.
    expect(walk("d", writers("a", "b"))).toEqual(["a", "b"]);
    expect(walk("d", writers("a", "b", "c"))).toEqual(["b", "c"]);
    // Over the loop, also from after the reader and from the reader itself.
    expect(walk("b", writers("d"))).toEqual(["d"]);
    expect(walk("b", writers("b"))).toEqual(["b"]);
    expect(walk("a", writers("b", "c", "d"))).toEqual([]);
    expect([reaches.inFlow?.("d"), reaches.inFlow?.("x"), reaches.inFlow?.("y")]).toEqual([
      true,
      false,
      false,
    ]);
    expect(flowReaches(undefined).lastWriters).toBeUndefined();
  });
});
