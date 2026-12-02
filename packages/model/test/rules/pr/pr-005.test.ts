import type { CompanyModel } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { pr005 } from "../../../src/rules/pr/pr-005";
import {
  group,
  iface,
  masterData,
  model,
  module,
  process,
  range,
  type StepSpec,
  system,
  transactionData,
} from "../../builders";
import { musterMaschinenbau, O2C_SEQUENCE } from "../../fixtures/muster-fertigung";

/** The systems of the steps reading `data` that PR-005 reports. */
function reported(m: CompanyModel): string[] {
  return pr005.check(m).map((d) => `${d.params.step} ${d.params.data} ${d.params.system}`);
}

const reading = (data: string, ...systems: string[]): StepSpec[] =>
  systems.map((system, i) => ({ id: `s${i}`, system, reads: [data], line: i + 1 }));

describe("C4V-PR-005 data read in a system that neither leads nor consumes it", () => {
  test("is a warning", () => {
    expect(pr005.code).toBe("C4V-PR-005");
    expect(pr005.severity).toBe("warning");
  });

  test("is silent for the three example processes", () => {
    const m = musterMaschinenbau();
    expect(pr005.check(m)).toEqual([]);
    expect(pr005.check(m, { stepSequences: { "process:o2c": O2C_SEQUENCE } })).toEqual([]);
  });

  test("reports the step, data and system, at the step", () => {
    const m = model(
      system("erp"),
      system("crm"),
      masterData("lieferant", { leading: "erp" }),
      process("p", { department: "x", steps: reading("lieferant", "crm") }),
    );
    expect(pr005.check(m)).toEqual([
      {
        code: "C4V-PR-005",
        severity: "warning",
        params: { process: "process:p", step: "s0", data: "data:lieferant", system: "element:crm" },
        target: "process:p",
        source: { file: "departments/x/x.c4v", range: range(1) },
      },
    ]);
  });

  test("master data: leading systems and consumers of the object or any group, at system level", () => {
    const m = model(
      ...["plm", "erp", "mes", "wms", "crm"].map((id) => system(id)),
      module("erp.pps"),
      masterData("material", { consumers: ["wms"] }),
      group("material.konstruktion", { leading: "plm", consumers: ["mes"] }),
      group("material.dispo", { leading: "erp" }),
      process("p", {
        department: "x",
        steps: reading("material", "plm", "erp.pps", "mes", "wms", "crm"),
      }),
    );
    expect(reported(m)).toEqual(["s4 data:material element:crm"]);
  });

  test("attribute group: its own leading systems and consumers plus the object-level consumers", () => {
    const m = model(
      ...["plm", "erp", "mes", "wms"].map((id) => system(id)),
      masterData("material", { consumers: ["wms"] }),
      group("material.konstruktion", { leading: "plm", consumers: ["mes"] }),
      group("material.dispo", { leading: "erp" }),
      process("p", {
        department: "x",
        steps: reading("material.konstruktion", "plm", "mes", "wms", "erp"),
      }),
    );
    expect(reported(m)).toEqual(["s3 data:material.konstruktion element:erp"]);
  });

  test("transaction data: the origin and the receiving end of interfaces carrying it", () => {
    const m = model(
      ...["erp", "wms", "dms", "cad", "plm"].map((id) => system(id)),
      transactionData("auftrag", { origin: "erp" }),
      iface("erp_wms", "erp", "wms", { carries: ["auftrag"] }),
      iface("cad_plm", "cad", "plm", { bidirectional: true, carries: ["auftrag"] }),
      process("p", {
        department: "x",
        steps: reading("auftrag", "erp", "wms", "cad", "plm", "dms"),
      }),
    );
    expect(reported(m)).toEqual(["s4 data:auftrag element:dms"]);
  });

  test("a line (partOf): its header's origin creates it, an interface carrying the header carries it", () => {
    const m = model(
      ...["erp", "bi", "esb", "dms"].map((id) => system(id)),
      transactionData("rechnung", { origin: "erp" }),
      transactionData("rechnungsposition", { partOf: "rechnung" }),
      iface("erp_bi", "erp", "bi", { carries: ["rechnung"], middleware: "esb" }),
      process("p", {
        department: "x",
        steps: reading("rechnungsposition", "erp", "bi", "esb", "dms"),
      }),
    );
    expect(reported(m)).toEqual(["s3 data:rechnungsposition element:dms"]);
  });

  test("only reads without a preceding writer are checked", () => {
    const m = model(
      system("a"),
      system("b"),
      transactionData("d"),
      process("p", {
        department: "x",
        steps: [
          { id: "first", system: "b", reads: ["d"], writes: ["d"], line: 1 },
          { id: "later", system: "b", reads: ["d"], line: 2 },
        ],
      }),
    );
    expect(reported(m)).toEqual(["first data:d element:b"]);
  });

  test("data written only by hand counts as never written", () => {
    const paperThen = (origin: string) =>
      model(
        system("erp"),
        system("dms"),
        transactionData("order", { origin }),
        process("p2", {
          department: "x",
          steps: [
            { id: "paper", manual: true, writes: ["order"], line: 1 },
            { id: "entry", system: "erp", reads: ["order"], line: 2 },
          ],
        }),
      );
    // Typed into the system the data starts in: ordinary data entry, no finding.
    expect(reported(paperThen("erp"))).toEqual([]);
    // Read on a system that neither leads nor consumes it: the by-hand writer does not excuse it.
    expect(reported(paperThen("dms"))).toEqual(["entry data:order element:erp"]);
  });

  test("a writer at another granularity counts as the writer", () => {
    const m = (writes: string, reads: string) =>
      model(
        system("crm"),
        system("erp"),
        system("bi"),
        masterData("kunde"),
        group("kunde.adresse", { leading: "crm" }),
        group("kunde.bonitaet", { leading: "erp" }),
        process("p", {
          department: "x",
          steps: [
            { id: "w", system: "crm", writes: [writes], line: 1 },
            { id: "r", system: "bi", reads: [reads], line: 2 },
          ],
        }),
      );
    // BI neither leads nor consumes `kunde`; a writer of the object or a group makes it a
    // handover (C4V-PR-003), a sibling group does not.
    expect(reported(m("kunde.adresse", "kunde"))).toEqual([]);
    expect(reported(m("kunde", "kunde.bonitaet"))).toEqual([]);
    expect(reported(m("kunde.adresse", "kunde.bonitaet"))).toEqual([
      "r data:kunde.bonitaet element:bi",
    ]);
  });

  test("skips steps without a system, unresolved systems and unresolved data", () => {
    const m = model(
      system("a"),
      transactionData("d"),
      process("p", {
        department: "x",
        steps: [
          { id: "paper", manual: true, reads: ["d"] },
          { id: "ghost", system: "nowhere", reads: ["d"] },
          { id: "dangling", system: "a", reads: ["missing"] },
        ],
      }),
    );
    expect(pr005.check(m)).toEqual([]);
  });

  describe("follows the flows (ADR-0030)", () => {
    const pools = (ids: readonly string[]) => Object.fromEntries(ids.map((id) => [id, "P"]));
    const branches = (steps: readonly StepSpec[]) =>
      model(
        system("a"),
        system("b"),
        transactionData("d"),
        process("p", { department: "x", steps }),
      );

    test("data written only on another branch is reported", () => {
      const order = ["Start", "Split", "X", "Y"];
      const flow = {
        successors: { Start: ["Split"], Split: ["X", "Y"] },
        pools: pools(order),
        unreached: [],
      };
      const m = branches([
        { id: "X", system: "a", writes: ["d"], line: 1 },
        { id: "Y", system: "b", reads: ["d"], line: 2 },
      ]);
      expect(reported(m)).toEqual([]);
      expect(pr005.check(m, { stepSequences: { "process:p": { order } } })).toEqual([]);
      const found = pr005.check(m, { stepSequences: { "process:p": { order, flow } } });
      expect(found.map((d) => `${d.params.step} ${d.params.data} ${d.params.system}`)).toEqual([
        "Y data:d element:b",
      ]);
    });

    test("may semantics: a path without a writer beside one with a writer is not reported", () => {
      // Split → X → Join and Split → Join (an empty branch), then Join → R.
      const order = ["Start", "Split", "X", "Join", "R"];
      const flow = {
        successors: { Start: ["Split"], Split: ["Join", "X"], X: ["Join"], Join: ["R"] },
        pools: pools(order),
        unreached: [],
      };
      const m = branches([
        { id: "X", system: "a", writes: ["d"], line: 1 },
        { id: "R", system: "b", reads: ["d"], line: 2 },
      ]);
      expect(pr005.check(m, { stepSequences: { "process:p": { order, flow } } })).toEqual([]);
    });

    test("a writer after the reader on a loop counts: no finding", () => {
      // Start → R → W → back to R: every pass after the first reads W's write.
      const order = ["Start", "R", "W"];
      const loop = {
        successors: { Start: ["R"], R: ["W"], W: ["R"] } as Record<string, readonly string[]>,
        pools: pools(order),
        unreached: [],
      };
      const m = branches([
        { id: "R", system: "b", reads: ["d"], line: 1 },
        { id: "W", system: "a", writes: ["d"], line: 2 },
      ]);
      const check = (flow: typeof loop) =>
        pr005.check(m, { stepSequences: { "process:p": { order, flow } } });
      expect(check(loop)).toEqual([]);
      // Without the loop flow nothing reaches R.
      const straight = { ...loop, successors: { Start: ["R"], R: ["W"] } };
      expect(check(straight).map((d) => d.params.step)).toEqual(["R"]);
    });

    test("a writer in a pool drawn below counts along a message flow", () => {
      // The reader's pool P1 comes first in step order; W in P2 sends to S1.
      const order = ["S1", "R", "S2", "W"];
      const apart = {
        successors: { S1: ["R"], S2: ["W"] } as Record<string, readonly string[]>,
        pools: { R: "P1", S1: "P1", S2: "P2", W: "P2" },
        unreached: [],
      };
      const m = branches([
        { id: "R", system: "b", reads: ["d"], line: 1 },
        { id: "W", system: "a", writes: ["d"], line: 2 },
      ]);
      const check = (flow: typeof apart) =>
        pr005.check(m, { stepSequences: { "process:p": { order, flow } } });
      expect(check(apart).map((d) => d.params.step)).toEqual(["R"]);
      expect(check({ ...apart, successors: { ...apart.successors, W: ["S1"] } })).toEqual([]);
    });
  });
});
