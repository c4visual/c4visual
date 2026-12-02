import {
  isProcessDescriptionId,
  isProcessDescriptionText,
  PROCESS_DESCRIPTION_LIMITS as LIMIT,
  type ProcessDescription,
  validateProcessDescription,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  choices,
  loop,
  parallel,
  sequential,
  terminalChoice,
} from "./process-description-fixtures";

function at<T>(items: readonly T[], index = 0): T {
  const value = items[index];
  if (value === undefined) throw new Error("Missing test fixture entry");
  return value;
}
const reasons = (value: ProcessDescription) =>
  validateProcessDescription(value).map((issue) => issue.reason);
function node(value: ProcessDescription, id: string, patch: object): ProcessDescription {
  return {
    ...value,
    nodes: value.nodes.map((item) =>
      item.id === id ? { ...item, ...patch } : item,
    ) as ProcessDescription["nodes"],
  };
}
describe("supported process description", () => {
  test.each([sequential(), choices(), choices(2), terminalChoice(), terminalChoice(2)])(
    "accepts sequential, joined, one-nested and separately terminal choices",
    (value) => {
      const before = JSON.stringify(value);
      expect(validateProcessDescription(value)).toEqual([]);
      expect(JSON.stringify(value)).toBe(before);
    },
  );
  test("three named branches may rejoin", () => {
    let value = choices();
    const split = value.nodes.find((item) => item.kind === "xorSplit");
    if (split?.kind !== "xorSplit") throw Error("no split");
    value = node(value, split.id, {
      branches: [...split.branches, { flow: "Branch_C", label: "Vielleicht" }],
    });
    value = {
      ...value,
      nodes: [
        ...value.nodes,
        { id: "Task_C", kind: "task", name: "Rückfrage", lane: "Lane_Sales" },
      ],
      flows: [
        ...value.flows,
        { id: "Branch_C", source: split.id, target: "Task_C" },
        { id: "To_Join_C", source: "Task_C", target: "Join_0" },
      ],
    };
    expect(validateProcessDescription(value)).toEqual([]);
  });
  test("many sequential diamonds are valid, without enumerating exponentially many execution paths", () => {
    // 30 sequential two-way choices represent 2^30 possible paths; validation visits only 122 nodes.
    expect(validateProcessDescription(choices(1, 30))).toEqual([]);
    expect(reasons(choices(3))).toContain("nesting_too_deep");
  });
  test("task links are syntax-only DSL metadata; known-model lookup belongs to", () => {
    const value = node(sequential(), "Task_0", {
      links: { system: "element:not_created_yet", reads: ["data:unknown"], writes: [] },
    });
    expect(validateProcessDescription(value)).toEqual([]);
    expect(reasons(node(value, "Task_0", { links: { system: "data:wrong" } }))).toContain(
      "invalid_links",
    );
    expect(reasons(node(value, "Task_0", { links: { reads: ["data:a", "data:a"] } }))).toContain(
      "invalid_links",
    );
    expect(
      reasons(
        node(value, "Task_0", {
          links: {
            writes: Array.from({ length: LIMIT.links + 1 }, (_, index) => `data:d${index}`),
          },
        }),
      ),
    ).toContain("invalid_links");
  });
  test("explicit manual work and known interfaces remain DSL metadata without new combination rules", () => {
    const links = {
      manual: true,
      system: "element:erp",
      reads: ["data:customer"],
      writes: ["data:order"],
      via: ["interface:erp_crm"],
    };
    const value = node(sequential(), "Task_0", { links });
    expect(validateProcessDescription(value)).toEqual([]);
    expect(
      node(value, "Task_0", { links: { ...links, manual: false } }).nodes.find(
        (item) => item.kind === "task",
      ),
    ).toMatchObject({ kind: "task", links: { manual: false, via: ["interface:erp_crm"] } });
    expect(reasons(node(value, "Task_0", { links: { via: ["element:erp"] } }))).toContain(
      "invalid_links",
    );
    expect(
      reasons(
        node(value, "Task_0", { links: { via: ["interface:erp_crm", "interface:erp_crm"] } }),
      ),
    ).toContain("invalid_links");
    expect(
      reasons(
        node(value, "Task_0", {
          links: {
            via: Array.from({ length: LIMIT.links + 1 }, (_, index) => `interface:i${index}`),
          },
        }),
      ),
    ).toContain("invalid_links");
  });

  test("existing DSL reference keys have their own overall bound, separate from generated XML IDs", () => {
    const base = sequential();
    for (const length of [101, LIMIT.key - "role:sales.".length]) {
      const value = node(
        { ...base, lanes: [{ ...at(base.lanes), performer: `role:sales.${"r".repeat(length)}` }] },
        "Task_0",
        {
          links: {
            system: `element:${"s".repeat(length)}`,
            reads: [`data:${"d".repeat(length)}`],
            via: [`interface:${"i".repeat(length)}`],
          },
        },
      );
      expect(validateProcessDescription(value)).toEqual([]);
    }
    for (const [field, namespace] of [
      ["system", "element"],
      ["reads", "data"],
      ["via", "interface"],
    ] as const) {
      const key = `${namespace}:${"x".repeat(LIMIT.key - namespace.length)}`;
      expect(
        reasons(node(base, "Task_0", { links: { [field]: field === "system" ? key : [key] } })),
      ).toContain("invalid_links");
    }
    expect(isProcessDescriptionId("r".repeat(101))).toBe(false);
  });

  test("role lanes name a role of any department; exactly its department can stand in for an unknown role", () => {
    const base = sequential();
    // Another department's role is referenced read-only (ADR-0017, 2026-11-11); whether it
    // exists is the caller's check against the compiled model.
    for (const performer of ["role:sales.clerk", "role:other.clerk"] as const)
      expect(
        validateProcessDescription({ ...base, lanes: [{ ...at(base.lanes), performer }] }),
      ).toEqual([]);
    for (const performer of ["org:other", "role:sales", "role:a.b.c", "element:sales"])
      expect(
        reasons({ ...base, lanes: [{ ...at(base.lanes), performer: performer as "org:other" }] }),
      ).toContain("invalid_performer");
    expect(
      reasons({ ...base, lanes: [at(base.lanes), { ...at(base.lanes), id: "Other_Lane" }] }),
    ).toContain("invalid_performer");
  });
  test.each(["", "bad-id", "1task", "ä", "system", "manual", "x".repeat(LIMIT.id + 1)])(
    "refuses unsafe/reserved identifier %s",
    (id) => {
      expect(isProcessDescriptionId(id)).toBe(false);
      expect(reasons({ ...sequential(), id })).toContain("invalid_id");
    },
  );
  test.each([
    "\u0000",
    "\u0001",
    "\ud800",
    "\udfff",
    "\ufffe",
    "\uffff",
    " ",
    "x".repeat(LIMIT.name + 1),
  ])("refuses invalid XML/name text", (name) => {
    expect(isProcessDescriptionText(name)).toBe(false);
    expect(reasons({ ...sequential(), name })).toContain("invalid_text");
  });
  test.each([
    "First\nSecond",
    "First\rSecond",
    "First\tSecond",
    "First\u0085Second",
    "First\u2028Second",
    "First\u2029Second",
  ])("display names remain compatible with one-line operation names", (name) => {
    expect(reasons(node(sequential(), "Task_0", { name }))).toContain("invalid_text");
  });

  test("preserves valid Unicode and XML characters without claiming XML escaping", () => {
    expect(
      isProcessDescriptionText('Vertrieb 🌍 & <Anfrage> "prüfen"\nWeiter', LIMIT.name, true),
    ).toBe(true);
    expect(
      validateProcessDescription({ ...sequential(), name: "Vertrieb 🌍 & <Anfrage>" }),
    ).toEqual([]);
  });
  test("IDs are unique across process, pool, lanes, all nodes and flows", () => {
    const base = sequential();
    for (const value of [
      { ...base, pool: { id: base.id } },
      { ...base, lanes: [{ ...at(base.lanes), id: "Task_0" }] },
      { ...base, flows: [{ ...at(base.flows), id: "End" }, at(base.flows, 1)] },
      node(base, "Task_0", { id: "Start" }),
    ])
      expect(reasons(value)).toContain("duplicate_id");
  });
  test("refuses missing lanes/nodes/branch flows and mismatched reciprocal joins", () => {
    const base = sequential();
    expect(reasons(node(base, "Task_0", { lane: "Missing" }))).toContain("invalid_reference");
    for (const field of ["source", "target"] as const)
      expect(
        reasons({ ...base, flows: [{ ...at(base.flows), [field]: "Missing" }, at(base.flows, 1)] }),
      ).toContain("invalid_reference");
    expect(reasons(node(choices(), "Join_0", { split: "Missing" }))).toContain("invalid_pair");
    expect(reasons(node(choices(), "Split_0", { pairedJoin: "Missing" }))).toContain(
      "invalid_pair",
    );
    expect(reasons(node(choices(), "Split_0", { pairedJoin: undefined }))).toContain(
      "invalid_pair",
    );
    expect(
      reasons(
        node(choices(), "Split_0", {
          branches: [
            { flow: "Missing", label: "Yes" },
            { flow: "Branch_B_0", label: "No" },
          ],
        }),
      ),
    ).toContain("invalid_branch");
  });
  test("refuses branch count/labels, implicit task forks/merges, cycles and unreachable fragments", () => {
    const base = choices();
    for (const branches of [
      [],
      [{ flow: "Branch_A_0", label: "Yes" }],
      Array.from({ length: 4 }, (_, index) => ({ flow: `Branch_${index}`, label: String(index) })),
      [
        { flow: "Branch_A_0", label: "Same" },
        { flow: "Branch_B_0", label: " Same " },
      ],
    ])
      expect(reasons(node(base, "Split_0", { branches }))).toContain("invalid_branch");
    expect(
      reasons(
        node(base, "Split_0", {
          branches: [
            { flow: "Branch_A_0", label: "\ud800" },
            { flow: "Branch_B_0", label: "No" },
          ],
        }),
      ),
    ).toContain("invalid_text");
    expect(
      reasons({
        ...sequential(),
        flows: [...sequential().flows, { id: "Back", source: "End", target: "Task_0" }],
      }),
    ).toContain("cycle");
    expect(
      reasons({
        ...sequential(),
        flows: [...sequential().flows, { id: "Fork", source: "Start", target: "End" }],
      }),
    ).toContain("invalid_degree");
    const disconnected: ProcessDescription = {
      ...sequential(),
      nodes: [
        ...sequential().nodes,
        { id: "Orphan", kind: "task", name: "Orphan", lane: "Lane_Sales" },
      ],
      flows: [...sequential().flows, { id: "Self", source: "Orphan", target: "Orphan" }],
    };
    expect(reasons(disconnected)).toEqual(expect.arrayContaining(["cycle", "unreachable"]));
  });
  test("exactly one none start and at least one none end are required; merges/forks are explicit", () => {
    const base = sequential();
    expect(
      reasons({
        ...base,
        nodes: [...base.nodes, { id: "Start_Two", kind: "noneStart", lane: "Lane_Sales" }],
      }),
    ).toContain("invalid_degree");
    expect(reasons(node(base, "End", { kind: "task", name: "Still working" }))).toContain(
      "invalid_degree",
    );
    expect(
      reasons({
        ...base,
        flows: [...base.flows, { id: "Second_Into_Task", source: "Start", target: "Task_0" }],
      }),
    ).toContain("invalid_degree");
    expect(reasons(node(base, "Task_0", { kind: "parallelGateway" }))).toContain(
      "unsupported_kind",
    );
    const split = choices().nodes.find((item) => item.kind === "xorSplit");
    if (split?.kind !== "xorSplit") throw Error("no split");
    expect(
      reasons(
        node(choices(), split.id, {
          branches: [
            { flow: split.branches[0]?.flow, label: "Yes" },
            { flow: split.branches[0]?.flow, label: "No" },
          ],
        }),
      ),
    ).toContain("invalid_branch");
    expect(reasons(node(choices(2), "Split_0_nested", { pairedJoin: "Join_0" }))).toContain(
      "invalid_pair",
    );
  });

  test("rejects early terminal/rejoin mixtures instead of flattening them", () => {
    const base = choices();
    const value: ProcessDescription = {
      ...base,
      nodes: [...base.nodes, { id: "Early_End", kind: "noneEnd", lane: "Lane_Sales" }],
      flows: base.flows.map((flow) =>
        flow.source === "Task_A_0" ? { ...flow, target: "Early_End" } : flow,
      ),
    };
    expect(reasons(value)).toContain("invalid_pair");
  });
  test("finite bounds reject before graph work and accept their useful exact boundary", () => {
    expect(validateProcessDescription(sequential(LIMIT.tasks))).toEqual([]);
    expect(reasons(sequential(LIMIT.tasks + 1))).toContain("limit_exceeded");
    for (const [field, limit, item] of [
      ["nodes", LIMIT.nodes, sequential().nodes[1]],
      ["flows", LIMIT.flows, sequential().flows[0]],
      ["lanes", LIMIT.lanes, sequential().lanes[0]],
      ["openPoints", LIMIT.openPoints, { reason: "loop", statement: "Repeat until done" }],
    ] as const) {
      const value = {
        ...sequential(),
        [field]: Array.from({ length: limit + 1 }, () => item),
      } as ProcessDescription;
      expect(reasons(value)).toContain("limit_exceeded");
    }
    const openPoints = Array.from({ length: LIMIT.openPoints }, () => ({
      reason: "loop" as const,
      statement: "Repeat until done",
    }));
    expect(validateProcessDescription({ ...sequential(), openPoints })).toEqual([]);
    const lanes = Array.from({ length: LIMIT.lanes }, (_, index) => ({
      id: `Lane_${index}`,
      name: String(index),
      performer: `role:sales.r${index}` as const,
    }));
    expect(
      validateProcessDescription({
        ...sequential(),
        lanes,
        nodes: sequential().nodes.map((item) => ({ ...item, lane: "Lane_0" })),
      }),
    ).toEqual([]);

    expect(
      reasons({
        ...sequential(),
        openPoints: [{ reason: "loop", statement: "x".repeat(LIMIT.statement + 1) }],
      }),
    ).toContain("invalid_text");
    expect(reasons(sequential(0))).toContain("limit_exceeded");
  });
});
describe("loops and parallel branches", () => {
  test.each([parallel(), loop(), loop(true)])(
    "accepts a parallel block, a loop and a loop around a parallel block",
    (value) => {
      const before = JSON.stringify(value);
      expect(validateProcessDescription(value)).toEqual([]);
      expect(JSON.stringify(value)).toBe(before);
    },
  );
  test("a parallel split pairs only with its own parallel join and never ends its branches separately", () => {
    expect(reasons(node(parallel(), "Merge", { kind: "xorJoin" }))).toContain("invalid_pair");
    expect(reasons(node(parallel(), "Fork", { pairedJoin: undefined }))).toContain("invalid_pair");
    expect(reasons(node(parallel(), "Fork", { branches: [{ flow: "Fork_A" }] }))).toContain(
      "invalid_branch",
    );
    expect(
      reasons(node(parallel(), "Fork", { branches: [{ flow: "Fork_A" }, { flow: "Fork_A" }] })),
    ).toContain("invalid_branch");
    const choice = choices();
    expect(reasons(node(choice, "Join_0", { kind: "parallelJoin" }))).toContain("invalid_pair");
  });
  test("only a loop's own repeat flow may go back; every other cycle stays refused", () => {
    const base = loop();
    const elsewhere: ProcessDescription = {
      ...base,
      flows: base.flows.map((flow) =>
        flow.id === "Repeat" ? { ...flow, target: "Task_Rework" } : flow,
      ),
    };
    expect(reasons(elsewhere)).toEqual(expect.arrayContaining(["cycle", "invalid_pair"]));
    expect(reasons(node(base, "Loop_Join", { loop: "Task_Check" }))).toContain("invalid_pair");
    expect(reasons(node(base, "Loop_Split", { join: "End" }))).toContain("invalid_pair");
    expect(
      reasons(node(base, "Loop_Split", { exit: { flow: "Leave", label: "Nein, nacharbeiten" } })),
    ).toContain("invalid_branch");
    expect(reasons(node(base, "Loop_Split", { exit: { flow: "Repeat", label: "Ja" } }))).toContain(
      "invalid_branch",
    );
  });
  test("a loop repeats at least one step, ends nowhere inside and counts toward nesting", () => {
    const base = loop();
    const empty: ProcessDescription = {
      ...base,
      nodes: [
        ...base.nodes.filter((item) => item.kind !== "task"),
        { id: "Task_After", kind: "task", name: "Versenden", lane: "Lane_Sales" },
      ],
      flows: [
        { id: "Begin", source: "Start", target: "Loop_Join" },
        { id: "Enter", source: "Loop_Join", target: "Loop_Split" },
        { id: "Repeat", source: "Loop_Split", target: "Loop_Join" },
        { id: "Leave", source: "Loop_Split", target: "Task_After" },
        { id: "Finish", source: "Task_After", target: "End" },
      ],
    };
    expect(reasons(empty)).toContain("invalid_pair");
    const ending: ProcessDescription = {
      ...base,
      nodes: [
        ...base.nodes.map((item) =>
          item.id === "Task_Rework"
            ? {
                id: "Choice",
                kind: "xorSplit" as const,
                name: "Abbrechen?",
                lane: "Lane_Sales",
                branches: [
                  { flow: "Stop", label: "Ja" },
                  { flow: "Go", label: "Nein" },
                ],
              }
            : item,
        ),
        { id: "End_Early", kind: "noneEnd", lane: "Lane_Sales" },
      ],
      flows: [
        ...base.flows.filter((flow) => flow.id !== "Enter" && flow.id !== "Check"),
        { id: "Enter", source: "Loop_Join", target: "Choice" },
        { id: "Stop", source: "Choice", target: "End_Early" },
        { id: "Go", source: "Choice", target: "Task_Check" },
      ],
    };
    expect(reasons(ending)).toContain("invalid_pair");
    // A loop around a parallel block is one nested level; a choice inside its branch is a second.
    const nested = loop(true);
    const deep: ProcessDescription = {
      ...nested,
      nodes: [
        ...nested.nodes.filter((item) => item.id !== "Task_P_A"),
        {
          id: "Inner",
          kind: "xorSplit",
          name: "Vollständig?",
          lane: "Lane_Sales",
          pairedJoin: "Inner_Join",
          branches: [
            { flow: "Inner_A", label: "Ja" },
            { flow: "Inner_B", label: "Nein" },
          ],
        },
        { id: "Inner_Join", kind: "xorJoin", split: "Inner", lane: "Lane_Sales" },
      ],
      flows: [
        ...nested.flows.filter((flow) => flow.id !== "Fork_A" && flow.id !== "Merge_A"),
        { id: "Fork_A", source: "Fork", target: "Inner" },
        { id: "Inner_A", source: "Inner", target: "Inner_Join" },
        { id: "Inner_B", source: "Inner", target: "Inner_Join" },
        { id: "Merge_A", source: "Inner_Join", target: "Merge" },
      ],
    };
    expect(reasons(deep)).toContain("nesting_too_deep");
  });
});
