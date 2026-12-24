import { type BpmnDocument, type BpmnFlowNode, stepOrder } from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { referenceStepOrder } from "./step-order-reference";

// `stepOrder` takes near-linear time and gives the order of the plain quadratic walk it replaced
// (step-order-reference.ts): on random graphs of every shape the walk tells apart, and with
// the work counted, not timed, on large ones.

function node(id: string, extra: Partial<BpmnFlowNode> = {}): BpmnFlowNode {
  return { id, type: "bpmn:Task", category: "activity", task: true, process: "P", ...extra };
}

function documentWith(
  flowNodes: readonly BpmnFlowNode[],
  edges: readonly (readonly [string, string])[],
): BpmnDocument {
  return {
    processes: [{ id: "P" }],
    participants: [],
    lanes: [],
    flowNodes,
    sequenceFlows: edges.map(([source, target], index) => ({
      id: `F${index}`,
      source,
      target,
      process: "P",
    })),
    messageFlows: [],
  };
}

/** Any graph: fragments, loops, self-loops, duplicate flows, ties, no shape, links, sub-processes. */
function randomDocument(seed: number): BpmnDocument {
  let state = seed + 1;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const below = (count: number) => Math.floor(random() * count);
  const size = 1 + below(24);
  const names = Array.from({ length: size }, (_, index) => `n${(index * 7) % 31}_${index}`);
  const withShapes = random();
  const withStarts = random() < 0.7 ? 0.15 : 0;
  const nodes = names.map((id, index) => {
    const parent = index > 0 && random() < 0.2 ? names[below(index)] : undefined;
    const kind = random();
    const start = random() < withStarts;
    return node(id, {
      ...(start ? { type: "bpmn:StartEvent", category: "event", task: false } : {}),
      ...(random() < withShapes
        ? { bounds: { x: below(5) * 50, y: 0, width: below(2) * 100, height: 10 } }
        : {}),
      ...(parent === undefined ? {} : { subProcess: parent }),
      ...(kind < 0.1 ? { attachedTo: names[below(size)] as string } : {}),
      ...(kind > 0.8
        ? { link: { name: `L${below(2)}`, end: random() < 0.5 ? "throw" : "catch" } as const }
        : {}),
    });
  });
  const edges = Array.from(
    { length: below(size * 2) },
    () => [names[below(size)] as string, names[below(size)] as string] as const,
  );
  return documentWith(nodes, edges);
}

describe("the step order beside the plain walk", () => {
  test("is identical on random graphs", () => {
    for (let seed = 0; seed < 4000; seed++) {
      const document = randomDocument(seed);
      expect(stepOrder(document), `seed ${seed}`).toEqual(referenceStepOrder(document));
    }
  });
});

describe("the work of the step order", () => {
  const SIZE = 4000;
  const ids = Array.from({ length: SIZE }, (_, index) => `T${String(index).padStart(5, "0")}`);
  const start = node("Start", { type: "bpmn:StartEvent", category: "event", task: false });
  const shapes: Record<string, () => BpmnDocument> = {
    "a start event and nodes on their own": () =>
      documentWith([start, ...ids.map((id) => node(id))], []),
    "loops of two nodes": () =>
      documentWith(
        [start, ...ids.map((id) => node(id))],
        ids.map((id, index) => [id, ids[index ^ 1] as string]),
      ),
    "event sub-processes": () =>
      documentWith([start, ...ids.map((id) => node(id, { triggeredByEvent: true }))], []),
    "a wide split": () =>
      documentWith(
        [start, ...ids.map((id) => node(id))],
        ids.map((id) => ["Start", id]),
      ),
    "a chain": () =>
      documentWith(
        [start, ...ids.map((id) => node(id))],
        ids.map((id, index) => [ids[index - 1] ?? "Start", id]),
      ),
  };

  /** The order of `document`, and how often a node's `id` was read for it. */
  function counted(order: typeof stepOrder, document: BpmnDocument): [number, number] {
    let reads = 0;
    const flowNodes = document.flowNodes.map((plain) => {
      const { id, ...rest } = plain;
      return Object.defineProperty({ ...rest } as BpmnFlowNode, "id", {
        enumerable: true,
        get: () => {
          reads++;
          return id;
        },
      });
    });
    return [order({ ...document, flowNodes }).length, reads];
  }

  test.each(Object.keys(shapes))("grows with the nodes, not their square: %s", (name) => {
    const document = (shapes[name] as () => BpmnDocument)();
    const [length, reads] = counted(stepOrder, document);
    expect(length).toBe(SIZE + 1);
    // Sorting reads two ids per comparison: about 2 n log n, 100,000 for 4,000 nodes.
    expect(reads).toBeLessThan(60 * SIZE);
  });

  test("the plain walk's work grows with the square, so the count sees it", () => {
    const document = documentWith([start, ...ids.slice(0, 1000).map((id) => node(id))], []);
    expect(counted(referenceStepOrder, document)[1]).toBeGreaterThan(500 * 1000);
  });
});
