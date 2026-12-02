import type { ModelElement } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { pr003 } from "../../../src/rules/pr/pr-003";
import {
  group,
  iface,
  masterData,
  model,
  process,
  range,
  system,
  transactionData,
} from "../../builders";
import { musterMaschinenbau, O2C_SEQUENCE } from "../../fixtures/muster-fertigung";

describe("C4V-PR-003 Medienbruch", () => {
  test("is a warning", () => {
    expect(pr003.code).toBe("C4V-PR-003");
    expect(pr003.severity).toBe("warning");
  });

  test("fires exactly once in the example: o2c re-types the CRM quote into the ERP", () => {
    const expected = [
      {
        code: "C4V-PR-003",
        severity: "warning",
        params: {
          process: "process:o2c",
          data: "data:angebot",
          fromStep: "Task_Angebot",
          fromSystem: "element:crm",
          toStep: "Task_Auftrag",
          toSystem: "element:erp",
        },
        target: "process:o2c",
        source: { file: "departments/vertrieb/vertrieb.c4v", range: range(36) },
      },
    ];
    const m = musterMaschinenbau();
    expect(pr003.check(m)).toEqual(expected);
    expect(pr003.check(m, { stepSequences: { "process:o2c": O2C_SEQUENCE } })).toEqual(expected);
  });

  const elements = [
    system("a"),
    system("b"),
    transactionData("d"),
    process("p", {
      department: "x",
      steps: [
        { id: "r", system: "b", reads: ["d"], line: 4 },
        { id: "w", system: "a", writes: ["d"], line: 5 },
        { id: "r2", system: "b", reads: ["d"], line: 6 },
      ],
    }),
  ];

  test("follows the step sequence given by the caller", () => {
    const m = model(...elements);
    expect(pr003.check(m).map((d) => d.params.toStep)).toEqual(["r2"]);
    const reordered = pr003.check(m, {
      stepSequences: { "process:p": { order: ["w", "r", "r2"] } },
    });
    expect(reordered.map((d) => d.params.toStep)).toEqual(["r", "r2"]);
  });

  test("no Medienbruch between two branches of a split that no flow path connects (ADR-0030)", () => {
    const m = model(...elements);
    const order = ["Start", "Split", "w", "r2"];
    const flow = {
      successors: { Start: ["Split"], Split: ["r2", "w"] },
      pools: Object.fromEntries(order.map((id) => [id, "P"])),
      unreached: [],
    };
    expect(pr003.check(m, { stepSequences: { "process:p": { order } } })).toHaveLength(1);
    expect(pr003.check(m, { stepSequences: { "process:p": { order, flow } } })).toEqual([]);
  });

  test("after an XOR join, one Medienbruch per reaching writer", () => {
    // Start → W0 (c) → Split → X (a, writes) | an empty branch → Join → R (b, reads).
    const m = model(
      system("a"),
      system("b"),
      system("c"),
      transactionData("d"),
      process("p", {
        department: "x",
        steps: [
          { id: "W0", system: "c", writes: ["d"], line: 4 },
          { id: "X", system: "a", writes: ["d"], line: 5 },
          { id: "R", system: "b", reads: ["d"], line: 6 },
        ],
      }),
    );
    const order = ["Start", "W0", "Split", "X", "Join", "R"];
    const flow = {
      successors: {
        Start: ["W0"],
        W0: ["Split"],
        Split: ["Join", "X"],
        X: ["Join"],
        Join: ["R"],
      },
      pools: Object.fromEntries(order.map((id) => [id, "P"])),
      unreached: [],
    };
    const found = pr003.check(m, { stepSequences: { "process:p": { order, flow } } });
    expect(found.map((d) => `${d.params.fromStep}→${d.params.toStep}`)).toEqual(["W0→R", "X→R"]);
  });

  test("is silent when an interface carries the data", () => {
    const m = model(...elements, iface("a_b", "a", "b", { carries: ["d"] }));
    expect(pr003.check(m)).toEqual([]);
  });

  describe("a by-hand step between two systems", () => {
    const paper = (...more: readonly ModelElement[]) =>
      model(
        system("crm"),
        system("erp"),
        transactionData("order"),
        process("p1", {
          department: "x",
          steps: [
            { id: "a", system: "crm", writes: ["order"], line: 2 },
            { id: "b", name: "Print, sign, carry over", manual: true, writes: ["order"], line: 3 },
            { id: "c", system: "erp", reads: ["order"], line: 4 },
          ],
        }),
        ...more,
      );

    test("the paper handover is reported from the last system that wrote the data", () => {
      expect(pr003.check(paper())).toEqual([
        {
          code: "C4V-PR-003",
          severity: "warning",
          params: {
            process: "process:p1",
            data: "data:order",
            fromStep: "a",
            fromSystem: "element:crm",
            toStep: "c",
            toSystem: "element:erp",
          },
          target: "process:p1",
          source: { file: "departments/x/x.c4v", range: range(4) },
        },
      ]);
    });

    test("is silent when an automated interface carries the data between the systems", () => {
      const m = paper(iface("crm_erp", "crm", "erp", { protocol: "rest", carries: ["order"] }));
      expect(pr003.check(m)).toEqual([]);
    });

    test("a step with an unresolved system still is the writer", () => {
      const m = model(
        system("crm"),
        system("erp"),
        transactionData("order"),
        process("p", {
          department: "x",
          steps: [
            { id: "a", system: "crm", writes: ["order"] },
            { id: "b", system: "nowhere", writes: ["order"] },
            { id: "c", system: "erp", reads: ["order"] },
          ],
        }),
      );
      expect(pr003.check(m).map((d) => d.params.fromStep)).toEqual(["b"]);
    });
  });

  test("a writer at another granularity hands over: a group written, its object read", () => {
    const m = model(
      system("crm"),
      system("erp"),
      masterData("kunde"),
      group("kunde.adresse", { leading: "crm" }),
      group("kunde.bonitaet", { leading: "erp" }),
      process("p3", {
        department: "x",
        steps: [
          { id: "a", system: "crm", writes: ["kunde.adresse"] },
          { id: "c", system: "erp", reads: ["kunde"] },
        ],
      }),
    );
    expect(pr003.check(m).map((d) => d.params)).toEqual([
      {
        process: "process:p3",
        data: "data:kunde",
        fromStep: "a",
        fromSystem: "element:crm",
        toStep: "c",
        toSystem: "element:erp",
      },
    ]);
  });

  describe("a manual interface documents the handover but does not resolve it", () => {
    const medienbruch = (manualInterfaces?: readonly string[]) => ({
      process: "process:p",
      data: "data:d",
      fromStep: "w",
      fromSystem: "element:a",
      toStep: "r2",
      toSystem: "element:b",
      ...(manualInterfaces === undefined ? {} : { manualInterfaces }),
    });

    test("without any interface the finding has its six params only", () => {
      expect(pr003.check(model(...elements)).map((d) => d.params)).toEqual([medienbruch()]);
    });

    test("a manual interface alone keeps the finding, with the interfaces as a hint", () => {
      const m = model(
        ...elements,
        iface("a_b_mail", "a", "b", { protocol: "manual", carries: ["d"] }),
        iface("a_b_excel", "a", "b", { protocol: "manual", carries: ["d"] }),
      );
      expect(pr003.check(m).map((d) => d.params)).toEqual([
        medienbruch(["interface:a_b_excel", "interface:a_b_mail"]),
      ]);
    });

    test("an automated interface next to a manual one resolves it", () => {
      const m = model(
        ...elements,
        iface("a_b_excel", "a", "b", { protocol: "manual", carries: ["d"] }),
        iface("a_b_rest", "a", "b", { protocol: "rest", carries: ["d"] }),
      );
      expect(pr003.check(m)).toEqual([]);
    });

    test("a manual interface through middleware keeps it", () => {
      const m = model(
        ...elements,
        system("mw"),
        iface("a_b_mw", "a", "b", { protocol: "manual", middleware: "mw", carries: ["d"] }),
      );
      expect(pr003.check(m).map((d) => d.params)).toEqual([medienbruch(["interface:a_b_mw"])]);
    });

    test("a bidirectional manual interface keeps it", () => {
      const m = model(
        ...elements,
        iface("b_a", "b", "a", { protocol: "manual", bidirectional: true, carries: ["d"] }),
      );
      expect(pr003.check(m).map((d) => d.params)).toEqual([medienbruch(["interface:b_a"])]);
    });
  });

  test("findings are sorted by source", () => {
    const m = model(
      ...elements,
      process("q", {
        department: "x",
        line: 1,
        steps: [
          { id: "w", system: "a", writes: ["d"], line: 2 },
          { id: "r", system: "b", reads: ["d"], line: 3 },
        ],
      }),
    );
    expect(pr003.check(m).map((d) => [d.params.process, d.source?.range.start.line])).toEqual([
      ["process:q", 3],
      ["process:p", 6],
    ]);
  });
});
