/**
 * Handovers through an integration hub modelled as two interfaces (spec §13): a chain of
 * automated interfaces through intermediate systems carries the data like one interface does, for
 * the journey and for C4V-PR-003.
 */

import {
  type CompanyModel,
  type ModelElement,
  type Process,
  type ProcessJourney,
  processJourney,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { pr003 } from "../../src/rules/pr/pr-003";
import {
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

/** ERP writes the order, MES reads it; `esb` (and `bus2`) are hubs without a step of their own. */
const systems = [system("erp"), system("esb"), system("bus2"), system("mes"), transactionData("d")];
const erpToMes: readonly StepSpec[] = [
  { id: "w", system: "erp", writes: ["d"] },
  { id: "r", system: "mes", reads: ["d"] },
];

function modelOf(extra: readonly ModelElement[], steps: readonly StepSpec[] = erpToMes) {
  return model(...systems, ...extra, process("p", { department: "x", steps }));
}

function journeyOf(m: CompanyModel): ProcessJourney {
  return processJourney(m, m.elements["process:p"] as Process);
}

/** The one handover's interfaces and Medienbruch marker, and the PR-003 findings. */
function result(extra: readonly ModelElement[], steps: readonly StepSpec[] = erpToMes) {
  const m = modelOf(extra, steps);
  const handovers = journeyOf(m).handovers.filter((handover) => handover.toStep === "r");
  expect(handovers).toHaveLength(1);
  return {
    interfaces: handovers[0]?.interfaces,
    medienbruch: handovers[0]?.medienbruch,
    findings: pr003.check(m).map((d) => d.params),
  };
}

const erpEsb = iface("erp_esb", "erp", "esb", { protocol: "rest", carries: ["d"] });
const esbMes = iface("esb_mes", "esb", "mes", { protocol: "rest", carries: ["d"] });

describe("a handover through an integration hub", () => {
  test("two hops resolve: source → hub and hub → target both carry the data", () => {
    const m = modelOf([erpEsb, esbMes]);
    const journey = journeyOf(m);
    expect(journey.handovers).toMatchObject([
      {
        data: "data:d",
        fromSystem: "element:erp",
        toSystem: "element:mes",
        interfaces: ["interface:erp_esb", "interface:esb_mes"],
        medienbruch: false,
      },
    ]);
    // The hub shows in the journey although no step runs on it.
    expect(journey.interfaces).toEqual(["interface:erp_esb", "interface:esb_mes"]);
    expect(journey.elements).toEqual(["element:erp", "element:esb", "element:mes"]);
    expect(pr003.check(m)).toEqual([]);
  });

  test("a hub step that only reads the data changes nothing: the chain resolves", () => {
    const steps: readonly StepSpec[] = [
      { id: "w", system: "erp", writes: ["d"] },
      { id: "m", system: "esb", reads: ["d"] },
      { id: "r", system: "mes", reads: ["d"] },
    ];
    const m = modelOf([erpEsb, esbMes], steps);
    expect(journeyOf(m).handovers).toMatchObject([
      { toStep: "m", interfaces: ["interface:erp_esb"], medienbruch: false },
      {
        toStep: "r",
        fromStep: "w",
        interfaces: ["interface:erp_esb", "interface:esb_mes"],
        medienbruch: false,
      },
    ]);
    expect(pr003.check(m)).toEqual([]);
  });

  test("a manual hop on the chain keeps the Medienbruch, without naming the chain", () => {
    const manualHop = iface("esb_mes", "esb", "mes", { protocol: "manual", carries: ["d"] });
    expect(result([erpEsb, manualHop])).toEqual({
      interfaces: [],
      medienbruch: true,
      findings: [
        {
          process: "process:p",
          data: "data:d",
          fromStep: "w",
          fromSystem: "element:erp",
          toStep: "r",
          toSystem: "element:mes",
        },
      ],
    });
  });

  test("a hop that does not carry the data keeps the Medienbruch", () => {
    const other = iface("esb_mes", "esb", "mes", { protocol: "rest", carries: ["other"] });
    const found = result([transactionData("other"), erpEsb, other]);
    expect(found).toMatchObject({ interfaces: [], medienbruch: true });
    expect(found.findings).toHaveLength(1);
  });

  test("a hop against its direction keeps the Medienbruch; a bidirectional hop resolves", () => {
    const backwards = iface("esb_mes", "mes", "esb", { protocol: "rest", carries: ["d"] });
    expect(result([erpEsb, backwards])).toMatchObject({ interfaces: [], medienbruch: true });
    const both = iface("esb_mes", "mes", "esb", {
      protocol: "rest",
      bidirectional: true,
      carries: ["d"],
    });
    expect(result([erpEsb, both])).toEqual({
      interfaces: ["interface:erp_esb", "interface:esb_mes"],
      medienbruch: false,
      findings: [],
    });
  });

  test("a cycle between hubs terminates, with and without a way out", () => {
    const loop = [
      erpEsb,
      iface("esb_bus2", "esb", "bus2", { protocol: "mq", carries: ["d"] }),
      iface("bus2_esb", "bus2", "esb", { protocol: "mq", carries: ["d"] }),
      iface("bus2_erp", "bus2", "erp", { protocol: "mq", carries: ["d"] }),
    ];
    expect(result(loop)).toMatchObject({ interfaces: [], medienbruch: true });
    expect(result([...loop, iface("bus2_mes", "bus2", "mes", { carries: ["d"] })])).toEqual({
      interfaces: ["interface:bus2_mes", "interface:erp_esb", "interface:esb_bus2"],
      medienbruch: false,
      findings: [],
    });
  });

  test("the shortest chain wins; of two as short, the one first in key order", () => {
    const long = [
      erpEsb,
      iface("esb_bus2", "esb", "bus2", { carries: ["d"] }),
      iface("bus2_mes", "bus2", "mes", { carries: ["d"] }),
    ];
    expect(result([...long, esbMes]).interfaces).toEqual([
      "interface:erp_esb",
      "interface:esb_mes",
    ]);
    // Two chains of two hops: through bus2 (a_… sorts first) and through esb.
    const viaBus2 = [
      iface("a_erp_bus2", "erp", "bus2", { carries: ["d"] }),
      iface("bus2_mes", "bus2", "mes", { carries: ["d"] }),
    ];
    const expected = ["interface:a_erp_bus2", "interface:bus2_mes"];
    expect(result([erpEsb, esbMes, ...viaBus2]).interfaces).toEqual(expected);
    // The same whatever the order the model lists the interfaces in.
    expect(result([...viaBus2, esbMes, erpEsb]).interfaces).toEqual(expected);
  });

  test("a direct automated interface is taken alone: no chain is searched", () => {
    const direct = iface("erp_mes", "erp", "mes", { protocol: "rest", carries: ["d"] });
    expect(result([erpEsb, esbMes, direct])).toEqual({
      interfaces: ["interface:erp_mes"],
      medienbruch: false,
      findings: [],
    });
  });

  test("a direct manual interface stays listed beside the chain that resolves", () => {
    const excel = iface("erp_mes_excel", "erp", "mes", { protocol: "manual", carries: ["d"] });
    expect(result([erpEsb, esbMes, excel])).toEqual({
      interfaces: ["interface:erp_esb", "interface:erp_mes_excel", "interface:esb_mes"],
      medienbruch: false,
      findings: [],
    });
    // Without a chain the hint names the direct manual interface only, as before.
    expect(result([erpEsb, excel])).toMatchObject({
      interfaces: ["interface:erp_mes_excel"],
      medienbruch: true,
      findings: [{ manualInterfaces: ["interface:erp_mes_excel"] }],
    });
  });

  test("an interface with middleware is two hops of a chain", () => {
    // erp → (esb) → bus2 as one interface, then bus2 → mes: a chain from the source and from
    // the middleware.
    const viaMiddleware = iface("erp_bus2", "erp", "bus2", { middleware: "esb", carries: ["d"] });
    const bus2Mes = iface("bus2_mes", "bus2", "mes", { carries: ["d"] });
    const expected = ["interface:bus2_mes", "interface:erp_bus2"];
    expect(result([viaMiddleware, bus2Mes]).interfaces).toEqual(expected);
    const fromHub: readonly StepSpec[] = [
      { id: "w", system: "esb", writes: ["d"] },
      { id: "r", system: "mes", reads: ["d"] },
    ];
    expect(result([viaMiddleware, bus2Mes], fromHub).interfaces).toEqual(expected);
  });

  test("hops are compared at system level and may carry the object or a group", () => {
    const elements = [
      module("esb.router"),
      masterData("material"),
      group("material.dispo"),
      iface("erp_esb", "erp", "esb.router", { carries: ["material"] }),
      iface("esb_mes", "esb", "mes", { carries: ["material.dispo"] }),
    ];
    const steps: readonly StepSpec[] = [
      { id: "w", system: "erp", writes: ["material.dispo"] },
      { id: "r", system: "mes", reads: ["material.dispo"] },
    ];
    expect(result(elements, steps)).toEqual({
      interfaces: ["interface:erp_esb", "interface:esb_mes"],
      medienbruch: false,
      findings: [],
    });
  });
});
