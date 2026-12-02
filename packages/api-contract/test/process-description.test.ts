import { ProcessDescriptionSchema } from "@c4visual/api-contract";
import type { ProcessDescription } from "@c4visual/model";
import { expect, expectTypeOf, test } from "vitest";
import type { z } from "zod";
import {
  choices,
  loop,
  parallel,
  sequential,
  terminalChoice,
} from "../../model/test/process-description-fixtures";

test("strict process description output is exactly the readonly model contract", () => {
  expectTypeOf<z.output<typeof ProcessDescriptionSchema>>().toEqualTypeOf<ProcessDescription>();
  for (const value of [
    sequential(),
    choices(),
    choices(2),
    terminalChoice(),
    terminalChoice(2),
    parallel(),
    loop(),
    loop(true),
  ])
    expect(ProcessDescriptionSchema.parse(value)).toEqual(value);
});
test("parallel branches carry no labels, every parallel split is paired and a loop names both answers", () => {
  const fork = (patch: object) => ({
    ...parallel(),
    nodes: parallel().nodes.map((node) => (node.id === "Fork" ? { ...node, ...patch } : node)),
  });
  const question = (patch: object) => ({
    ...loop(),
    nodes: loop().nodes.map((node) => (node.id === "Loop_Split" ? { ...node, ...patch } : node)),
  });
  for (const value of [
    fork({ branches: [{ flow: "Fork_A", label: "Ja" }, { flow: "Fork_B" }] }),
    fork({ pairedJoin: undefined }),
    fork({ condition: "all" }),
    question({ exit: undefined }),
    question({ repeat: { flow: "Repeat" } }),
    question({ name: undefined }),
  ])
    expect(ProcessDescriptionSchema.safeParse(value).success).toBe(false);
});
test("strictness rejects XML/trigger/pools/unsupported nodes and unknown nested fields", () => {
  const base = sequential();
  for (const value of [
    { ...base, xml: "<process />" },
    { ...base, trigger: "manual" },
    { ...base, pools: [base.pool] },
    { ...base, pool: { ...base.pool, process: "Other" } },
    { ...base, lanes: [{ ...base.lanes[0], source: "invented" }] },
    ...[
      "timer",
      "parallelGateway",
      "inclusiveGateway",
      "eventBasedGateway",
      "subprocess",
      "boundaryEvent",
    ].map((kind) => ({
      ...base,
      nodes: base.nodes.map((node) => (node.id === "Task_0" ? { ...node, kind } : node)),
    })),
    {
      ...base,
      nodes: base.nodes.map((node) =>
        node.kind === "noneStart" ? { ...node, eventDefinition: "message" } : node,
      ),
    },
    {
      ...base,
      nodes: base.nodes.map((node) =>
        node.kind === "task" ? { ...node, links: { xml: "not metadata" } } : node,
      ),
    },
    { ...base, flows: [{ ...base.flows[0], conditionExpression: "execute" }, base.flows[1]] },
    { ...base, openPoints: [{ reason: "invent_something", statement: "Unsupported" }] },
    { ...base, openPoints: [{ reason: "loop", statement: "Repeat", replacementXml: "<loop/>" }] },
  ])
    expect(ProcessDescriptionSchema.safeParse(value).success).toBe(false);
});
test("uses model graph checks for refs, unsafe/duplicate ids, cycles, paired joins and depth", () => {
  for (const value of [
    { ...sequential(), pool: { id: "Process_Sales" } },
    { ...sequential(), id: "system" },
    { ...sequential(), name: "Unsafe\ud800" },
    {
      ...sequential(),
      flows: [{ ...sequential().flows[0], target: "Missing" }, sequential().flows[1]],
    },
    {
      ...choices(),
      nodes: choices().nodes.map((node) =>
        node.kind === "xorJoin" ? { ...node, split: "Missing" } : node,
      ),
    },
    {
      ...sequential(),
      flows: [...sequential().flows, { id: "Back", source: "End", target: "Task_0" }],
    },
    choices(3),
  ])
    expect(ProcessDescriptionSchema.safeParse(value).success).toBe(false);
});
test("unknown branch/metadata members and XML-unsafe labels cannot bypass the strict shape", () => {
  const base = choices();
  const change = (patch: object) => ({
    ...base,
    nodes: base.nodes.map((item) =>
      item.kind === "xorSplit"
        ? {
            ...item,
            branches: item.branches.map((branch, index) =>
              index === 0 ? { ...branch, ...patch } : branch,
            ),
          }
        : item,
    ),
  });
  for (const patch of [
    { condition: "invented" },
    { label: "Bad\u0001" },
    { label: "\ud800" },
    { label: "" },
  ])
    expect(ProcessDescriptionSchema.safeParse(change(patch)).success).toBe(false);
  const metadata = {
    ...sequential(),
    nodes: sequential().nodes.map((item) =>
      item.kind === "task"
        ? { ...item, links: { system: "element:x", performer: "org:sales" } }
        : item,
    ),
  };
  expect(ProcessDescriptionSchema.safeParse(metadata).success).toBe(false);
});

test("manual and via round-trip as explicit DSL metadata on a plain task", () => {
  const base = sequential();
  const withLinks = (links: object) => ({
    ...base,
    nodes: base.nodes.map((item) => (item.kind === "task" ? { ...item, links } : item)),
  });
  for (const manual of [true, false]) {
    const value = withLinks({
      manual,
      via: ["interface:erp_crm"],
      system: "element:erp",
      reads: ["data:customer"],
    });
    expect(ProcessDescriptionSchema.parse(value)).toEqual(value);
  }
  for (const links of [
    { manual: "true" },
    { via: ["element:erp"] },
    { via: ["interface:a", "interface:a"] },
    { via: null },
  ])
    expect(ProcessDescriptionSchema.safeParse(withLinks(links)).success).toBe(false);
});

test("existing role/system/data/interface key segments can exceed the generated XML ID bound", () => {
  const base = sequential();
  const value = {
    ...base,
    lanes: base.lanes.map((lane) => ({ ...lane, performer: `role:sales.${"r".repeat(101)}` })),
    nodes: base.nodes.map((item) =>
      item.kind === "task"
        ? {
            ...item,
            links: {
              system: `element:${"s".repeat(101)}`,
              reads: [`data:${"d".repeat(101)}`],
              via: [`interface:${"i".repeat(101)}`],
            },
          }
        : item,
    ),
  };
  expect(ProcessDescriptionSchema.parse(value)).toEqual(value);
});

test("one-line names align with existing operations while open-point statements may span lines", () => {
  for (const name of [
    "First\nSecond",
    "First\rSecond",
    "First\tSecond",
    "First\u0085Second",
    "First\u2028Second",
  ])
    expect(ProcessDescriptionSchema.safeParse({ ...sequential(), name }).success).toBe(false);
  const value = {
    ...sequential(),
    openPoints: [{ reason: "loop", statement: "Repeat until done:\n\tCheck again" }],
  };
  expect(ProcessDescriptionSchema.parse(value)).toEqual(value);
});

test("unsupported statements remain explicit open points without generating substitutes", () => {
  const value = {
    ...sequential(),
    openPoints: [
      { reason: "parallel_gateway", statement: "Run both approvals in parallel" },
      { reason: "loop", statement: "Repeat until accepted" },
    ],
  };
  expect(ProcessDescriptionSchema.parse(value)).toEqual(value);
  expect(value.nodes).toHaveLength(3);
});
