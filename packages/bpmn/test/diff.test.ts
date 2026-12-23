import { type BpmnDiff, type BpmnDocument, diffBpmn, parseBpmn } from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { bpmnXml, documentOf, parseFixture, shape } from "./helpers";

async function doc(content: string, shapes = ""): Promise<BpmnDocument> {
  return documentOf(await parseBpmn(bpmnXml(content, shapes)));
}

/** A lane set with one lane per `[id, name, flow node ids]`. */
function lanes(...specs: readonly (readonly [string, string, readonly string[]])[]): string {
  const xml = specs
    .map(
      ([id, name, nodes]) =>
        `<bpmn:lane id="${id}" name="${name}">${nodes.map((node) => `<bpmn:flowNodeRef>${node}</bpmn:flowNodeRef>`).join("")}</bpmn:lane>`,
    )
    .join("");
  return `<bpmn:laneSet id="LaneSet">${xml}</bpmn:laneSet>`;
}

const EMPTY: BpmnDiff = {
  flowNodes: { added: [], removed: [], renamed: [], retyped: [], moved: [] },
  lanes: { added: [], removed: [], renamed: [] },
  sequenceFlows: { added: [], removed: [], reconnected: [] },
  messageFlows: { added: [], removed: [], reconnected: [] },
};

/** `EMPTY` with the given parts replaced. */
function diffWith(parts: {
  readonly flowNodes?: Partial<BpmnDiff["flowNodes"]>;
  readonly lanes?: Partial<BpmnDiff["lanes"]>;
  readonly sequenceFlows?: Partial<BpmnDiff["sequenceFlows"]>;
  readonly messageFlows?: Partial<BpmnDiff["messageFlows"]>;
}): BpmnDiff {
  return {
    flowNodes: { ...EMPTY.flowNodes, ...parts.flowNodes },
    lanes: { ...EMPTY.lanes, ...parts.lanes },
    sequenceFlows: { ...EMPTY.sequenceFlows, ...parts.sequenceFlows },
    messageFlows: { ...EMPTY.messageFlows, ...parts.messageFlows },
  };
}

const BASE_LANES = lanes(
  ["Lane_Sales", "Sales", ["Start", "Task_A"]],
  ["Lane_Ops", "Operations", ["Task_B", "End"]],
);

const BODY = `
  <bpmn:startEvent id="Start" />
  <bpmn:task id="Task_A" name="Check order" />
  <bpmn:task id="Task_B" name="Ship" />
  <bpmn:endEvent id="End" />
  <bpmn:sequenceFlow id="Flow_1" sourceRef="Start" targetRef="Task_A" />
  <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_A" targetRef="Task_B" />
  <bpmn:sequenceFlow id="Flow_3" sourceRef="Task_B" targetRef="End" />`;

/** Two lanes, two tasks between a start and an end event, three flows. */
const BASE = BASE_LANES + BODY;

describe("diffBpmn", () => {
  test("equal documents give an empty diff", async () => {
    expect(diffBpmn(await doc(BASE), await doc(BASE))).toEqual(EMPTY);
    const o2c = await parseFixture("order-to-cash.bpmn");
    expect(diffBpmn(o2c, o2c)).toEqual(EMPTY);
  });

  test("shapes moved on the canvas and changed label line breaks are no change", async () => {
    const before = await doc(BASE, shape("Task_A", 100) + shape("Task_B", 300));
    const after = await doc(
      BASE.replace('name="Check order"', 'name="Check&#10;order"'),
      shape("Task_A", 150, 200) + shape("Task_B", 400),
    );
    expect(diffBpmn(before, after)).toEqual(EMPTY);
  });

  test("lists added and removed flow nodes sorted by id, as on their side", async () => {
    const before = await doc(`${BASE}<bpmn:task id="Task_Old" name="Fax order" />`);
    const after = await doc(
      `${BASE}<bpmn:userTask id="Task_Z" name="Approve" /><bpmn:exclusiveGateway id="Gateway_1" />`,
    );
    const diff = diffBpmn(before, after);
    expect(diff.flowNodes.added.map((node) => node.id)).toEqual(["Gateway_1", "Task_Z"]);
    expect(diff.flowNodes.added[1]).toMatchObject({ type: "bpmn:UserTask", name: "Approve" });
    expect(diff.flowNodes.removed).toEqual([
      {
        id: "Task_Old",
        type: "bpmn:Task",
        category: "activity",
        task: true,
        name: "Fax order",
        process: "P",
      },
    ]);
    expect(diff).toEqual(
      diffWith({ flowNodes: { added: diff.flowNodes.added, removed: diff.flowNodes.removed } }),
    );
  });

  test("an id change is a removal plus an addition", async () => {
    const after = await doc(BASE.replaceAll("Task_B", "Activity_0x1y2z"));
    const diff = diffBpmn(await doc(BASE), after);
    expect(diff.flowNodes.removed.map((node) => node.id)).toEqual(["Task_B"]);
    expect(diff.flowNodes.added.map((node) => node.id)).toEqual(["Activity_0x1y2z"]);
    expect(diff.flowNodes.renamed).toEqual([]);
    expect(diff.flowNodes.moved).toEqual([]);
    expect(diff.sequenceFlows.reconnected).toEqual([
      {
        id: "Flow_2",
        before: { source: "Task_A", target: "Task_B" },
        after: { source: "Task_A", target: "Activity_0x1y2z" },
      },
      {
        id: "Flow_3",
        before: { source: "Task_B", target: "End" },
        after: { source: "Activity_0x1y2z", target: "End" },
      },
    ]);
  });

  test("lists renamed flow nodes, also a name set or cleared", async () => {
    const before = await doc(
      BASE.replace('<bpmn:endEvent id="End" />', '<bpmn:endEvent id="End" name="Done" />'),
    );
    const after = await doc(
      BASE.replace('name="Ship"', 'name="Ship goods"')
        .replace('name="Check order"', "")
        .replace(
          '<bpmn:startEvent id="Start" />',
          '<bpmn:startEvent id="Start" name="Order received" />',
        ),
    );
    expect(diffBpmn(before, after)).toEqual(
      diffWith({
        flowNodes: {
          renamed: [
            { id: "End", before: "Done" },
            { id: "Start", after: "Order received" },
            { id: "Task_A", before: "Check order" },
            { id: "Task_B", before: "Ship", after: "Ship goods" },
          ],
        },
      }),
    );
  });

  test("lists retyped flow nodes", async () => {
    const after = await doc(
      BASE.replace(
        '<bpmn:task id="Task_B" name="Ship" />',
        '<bpmn:sendTask id="Task_B" name="Ship" />',
      ).replace(
        '<bpmn:task id="Task_A" name="Check order" />',
        '<bpmn:userTask id="Task_A" name="Check order" />',
      ),
    );
    expect(diffBpmn(await doc(BASE), after)).toEqual(
      diffWith({
        flowNodes: {
          retyped: [
            { id: "Task_A", before: "bpmn:Task", after: "bpmn:UserTask" },
            { id: "Task_B", before: "bpmn:Task", after: "bpmn:SendTask" },
          ],
        },
      }),
    );
  });

  test("a task drawn as a call activity is retyped, and back; nothing else changes", async () => {
    const task = await doc(BASE);
    const call = await doc(
      BASE.replace('<bpmn:task id="Task_A"', '<bpmn:callActivity id="Task_A"'),
    );
    expect(diffBpmn(task, call)).toEqual(
      diffWith({
        flowNodes: {
          retyped: [{ id: "Task_A", before: "bpmn:Task", after: "bpmn:CallActivity" }],
        },
      }),
    );
    expect(diffBpmn(call, task)).toEqual(
      diffWith({
        flowNodes: {
          retyped: [{ id: "Task_A", before: "bpmn:CallActivity", after: "bpmn:Task" }],
        },
      }),
    );
  });

  test("lists flow nodes moved between lanes, also into and out of every lane", async () => {
    const before = await doc(`${BASE}<bpmn:task id="Task_Free" />`);
    const after = await doc(
      lanes(
        ["Lane_Sales", "Sales", ["Start", "Task_B", "Task_Free"]],
        ["Lane_Ops", "Operations", ["End"]],
      ) +
        BODY +
        '<bpmn:task id="Task_Free" />',
    );
    expect(diffBpmn(before, after)).toEqual(
      diffWith({
        flowNodes: {
          moved: [
            { id: "Task_A", before: "Lane_Sales" },
            { id: "Task_B", before: "Lane_Ops", after: "Lane_Sales" },
            { id: "Task_Free", after: "Lane_Sales" },
          ],
        },
      }),
    );
  });

  test("contents of a sub-process move with it", async () => {
    const sub = `<bpmn:subProcess id="Sub"><bpmn:task id="Inner" /></bpmn:subProcess>`;
    const before = await doc(lanes(["L1", "One", ["Sub"]], ["L2", "Two", []]) + sub);
    const after = await doc(lanes(["L1", "One", []], ["L2", "Two", ["Sub"]]) + sub);
    expect(diffBpmn(before, after).flowNodes.moved).toEqual([
      { id: "Inner", before: "L1", after: "L2" },
      { id: "Sub", before: "L1", after: "L2" },
    ]);
  });

  test("lists lanes added, removed and renamed; their nodes move", async () => {
    const after = await doc(
      lanes(
        ["Lane_Sales", "Sales and service", ["Start", "Task_A"]],
        ["Lane_Logistics", "Logistics", ["Task_B", "End"]],
        ["Lane_Acc", "Accounting", []],
      ) + BODY,
    );
    const diff = diffBpmn(await doc(BASE), after);
    expect(diff.lanes.added.map((lane) => lane.id)).toEqual(["Lane_Acc", "Lane_Logistics"]);
    expect(diff.lanes.added[1]).toEqual({
      id: "Lane_Logistics",
      name: "Logistics",
      process: "P",
      flowNodes: ["End", "Task_B"],
    });
    expect(diff.lanes.removed).toEqual([
      { id: "Lane_Ops", name: "Operations", process: "P", flowNodes: ["End", "Task_B"] },
    ]);
    expect(diff.lanes.renamed).toEqual([
      { id: "Lane_Sales", before: "Sales", after: "Sales and service" },
    ]);
    expect(diff.flowNodes.moved).toEqual([
      { id: "End", before: "Lane_Ops", after: "Lane_Logistics" },
      { id: "Task_B", before: "Lane_Ops", after: "Lane_Logistics" },
    ]);
    expect(diff.flowNodes.added).toEqual([]);
    expect(diff.flowNodes.removed).toEqual([]);
  });

  test("lists sequence flows added, removed and reconnected, sorted by id", async () => {
    const after = await doc(
      BASE.replace('<bpmn:sequenceFlow id="Flow_1" sourceRef="Start" targetRef="Task_A" />', "")
        .replace('targetRef="End" />', 'targetRef="Task_A" />')
        .concat(
          '<bpmn:sequenceFlow id="Flow_9" sourceRef="Task_B" targetRef="End" />',
          '<bpmn:sequenceFlow id="Flow_10" sourceRef="Start" targetRef="Task_B" />',
        ),
    );
    const diff = diffBpmn(await doc(BASE), after);
    expect(diff.sequenceFlows.added.map((flow) => flow.id)).toEqual(["Flow_10", "Flow_9"]);
    expect(diff.sequenceFlows.added[0]).toEqual({
      id: "Flow_10",
      source: "Start",
      target: "Task_B",
      process: "P",
    });
    expect(diff.sequenceFlows.removed).toEqual([
      { id: "Flow_1", source: "Start", target: "Task_A", process: "P" },
    ]);
    expect(diff).toEqual(
      diffWith({
        sequenceFlows: {
          added: diff.sequenceFlows.added,
          removed: diff.sequenceFlows.removed,
          reconnected: [
            {
              id: "Flow_3",
              before: { source: "Task_B", target: "End" },
              after: { source: "Task_B", target: "Task_A" },
            },
          ],
        },
      }),
    );
  });

  describe("message flows", () => {
    /** Two pools, one task each, joined by the given message flows. */
    const pools = async (messageFlows: string): Promise<BpmnDocument> =>
      documentOf(
        await parseBpmn(`<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions" targetNamespace="urn:c4visual:test">
  <bpmn:collaboration id="C">
    <bpmn:participant id="Pool_A" name="Einkauf" processRef="PA" />
    <bpmn:participant id="Pool_B" name="Lager" processRef="PB" />
    ${messageFlows}
  </bpmn:collaboration>
  <bpmn:process id="PA"><bpmn:task id="Task_A" name="Bestellen" /></bpmn:process>
  <bpmn:process id="PB"><bpmn:task id="Task_B" name="Einlagern" /></bpmn:process>
</bpmn:definitions>`),
      );
    const message = (id: string, source: string, target: string, name = "") =>
      `<bpmn:messageFlow id="${id}" ${name === "" ? "" : `name="${name}" `}sourceRef="${source}" targetRef="${target}" />`;

    test("lists message flows added, removed and reconnected, sorted by id", async () => {
      const before = await pools(
        message("M_2", "Task_A", "Task_B") + message("M_1", "Task_B", "Task_A", "Wareneingang"),
      );
      const after = await pools(
        message("M_2", "Task_A", "Pool_B") +
          message("M_9", "Pool_B", "Pool_A") +
          message("M_10", "Task_B", "Pool_A"),
      );
      expect(diffBpmn(before, after)).toEqual(
        diffWith({
          messageFlows: {
            added: [
              { id: "M_10", source: "Task_B", target: "Pool_A" },
              { id: "M_9", source: "Pool_B", target: "Pool_A" },
            ],
            removed: [{ id: "M_1", name: "Wareneingang", source: "Task_B", target: "Task_A" }],
            reconnected: [
              {
                id: "M_2",
                before: { source: "Task_A", target: "Task_B" },
                after: { source: "Task_A", target: "Pool_B" },
              },
            ],
          },
        }),
      );
    });

    test("the same message flows, and a renamed one, are no change", async () => {
      const flows = message("M_1", "Task_A", "Task_B");
      expect(diffBpmn(await pools(flows), await pools(flows))).toEqual(EMPTY);
      const named = message("M_1", "Task_A", "Task_B", "Bestellung");
      expect(diffBpmn(await pools(flows), await pools(named))).toEqual(EMPTY);
    });

    test("swapping the sides swaps added and removed; the list order does not matter", async () => {
      const before = await pools("");
      const after = await pools(
        message("M_2", "Task_A", "Task_B") + message("M_1", "Pool_B", "Pool_A"),
      );
      const forward = diffBpmn(before, after);
      expect(forward.messageFlows.added.map((flow) => flow.id)).toEqual(["M_1", "M_2"]);
      expect(diffBpmn(after, before).messageFlows.removed).toEqual(forward.messageFlows.added);
      const reversed = { ...after, messageFlows: [...after.messageFlows].reverse() };
      expect(diffBpmn(before, reversed)).toEqual(forward);
    });
  });

  test("does not depend on the order of the documents' lists", async () => {
    const before = await doc(BASE);
    const after = await doc(`${BASE}<bpmn:task id="Task_C" /><bpmn:task id="Task_0" />`);
    const reversed: BpmnDocument = {
      ...after,
      flowNodes: [...after.flowNodes].reverse(),
      lanes: [...after.lanes].reverse(),
      sequenceFlows: [...after.sequenceFlows].reverse(),
    };
    expect(diffBpmn(before, reversed)).toEqual(diffBpmn(before, after));
    expect(diffBpmn(before, reversed).flowNodes.added.map((node) => node.id)).toEqual([
      "Task_0",
      "Task_C",
    ]);
  });

  test("swapping the sides swaps added and removed", async () => {
    const before = await doc(BASE);
    const after = await doc(BASE.replace('<bpmn:task id="Task_B" name="Ship" />', ""));
    const forward = diffBpmn(before, after);
    const backward = diffBpmn(after, before);
    expect(forward.flowNodes.removed).toEqual(backward.flowNodes.added);
    expect(forward.flowNodes.added).toEqual(backward.flowNodes.removed);
  });
});
