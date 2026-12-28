import { type BpmnDocument, parseBpmn, processBranches } from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { bpmnXml, documentOf, parseFixture } from "./helpers";

// The branches of a drawing and the nodes only they lead to (#578).

const task = (id: string, name = id) => `<bpmn:task id="${id}" name="${name}"/>`;
const xor = (id: string, name?: string) =>
  `<bpmn:exclusiveGateway id="${id}"${name === undefined ? "" : ` name="${name}"`}/>`;
/** `a>b` or `a>b:label`, each with the id `a_b`. */
const flows = (...lines: readonly string[]) =>
  lines
    .map((line) => {
      const [ends = "", name] = line.split(":");
      const [from, to] = ends.split(">");
      const label = name === undefined ? "" : ` name="${name}"`;
      return `<bpmn:sequenceFlow id="${from}_${to}"${label} sourceRef="${from}" targetRef="${to}"/>`;
    })
    .join("");
const START = '<bpmn:startEvent id="S"/>';
const END = '<bpmn:endEvent id="E"/>';

const branchesOf = async (...content: readonly string[]) =>
  processBranches(documentOf(await parseBpmn(bpmnXml(content.join("")))));

describe("processBranches", () => {
  test("two ways that join again: each task on its own, what follows on none", async () => {
    const found = await branchesOf(
      START,
      task("A"),
      xor("G", "Neu?"),
      task("B", "Bemustern"),
      xor("J"),
      task("C"),
      END,
      flows("S>A", "A>G", "G>B:Ja", "G>J:Nein", "B>J", "J>C", "C>E"),
    );
    expect(found).toEqual({
      branches: [
        { id: "G_B", kind: "choice", at: { id: "G", name: "Neu?" }, name: "Ja", to: "Bemustern" },
        { id: "G_J", kind: "choice", at: { id: "G", name: "Neu?" }, name: "Nein" },
      ],
      nodes: { B: "G_B" },
    });
  });

  test("a way back to an earlier step has no node of its own; the way on has all that follow", async () => {
    const { branches, nodes } = await branchesOf(
      START,
      task("A"),
      xor("G"),
      task("B"),
      END,
      flows("S>A", "A>G", "G>A:Nein", "G>B:Ja", "B>E"),
    );
    expect(branches.map(({ id }) => id)).toEqual(["G_A", "G_B"]);
    expect(nodes).toEqual({ B: "G_B", E: "G_B" });
  });

  test("a step on the way back stands on it", async () => {
    const { nodes } = await branchesOf(
      START,
      task("A"),
      xor("G"),
      task("Fix"),
      END,
      flows("S>A", "A>G", "G>Fix:Nein", "Fix>A", "G>E:Ja"),
    );
    expect(nodes).toEqual({ E: "G_E", Fix: "G_Fix" });
  });

  test("a choice inside a branch names the branch it parts from", async () => {
    const { branches, nodes } = await branchesOf(
      START,
      xor("G"),
      xor("H"),
      task("B"),
      task("C"),
      task("D"),
      END,
      flows("S>G", "G>H:a", "G>D:b", "H>B:c", "H>C:d", "B>E", "C>E", "D>E"),
    );
    expect(Object.fromEntries(branches.map(({ id, within }) => [id, within]))).toEqual({
      G_H: undefined,
      G_D: undefined,
      H_B: "G_H",
      H_C: "G_H",
    });
    expect(nodes).toEqual({ H: "G_H", B: "H_B", C: "H_C", D: "G_D" });
  });

  test("two ways from one gateway to the same place are two branches", async () => {
    const { branches, nodes } = await branchesOf(
      START,
      xor("G"),
      task("A"),
      flows("S>G", "G>A:rot"),
      '<bpmn:sequenceFlow id="other" name="blau" sourceRef="G" targetRef="A"/>',
    );
    expect(branches.map(({ name }) => name)).toEqual(["rot", "blau"]);
    expect(nodes).toEqual({});
  });

  test("a parallel gateway takes all its ways, one way out is no choice", async () => {
    const found = await branchesOf(
      START,
      '<bpmn:parallelGateway id="And"/>',
      xor("G"),
      task("A"),
      task("B"),
      flows("S>And", "And>A", "And>G", "G>B:x"),
    );
    expect(found).toEqual({ branches: [], nodes: {} });
  });

  test("a step with several ways is a choice once one has a label", async () => {
    const labelled = await branchesOf(
      START,
      task("A"),
      task("B"),
      task("C"),
      flows("S>A", "A>B:Eilig", "A>C"),
    );
    expect(labelled.nodes).toEqual({ B: "A_B", C: "A_C" });
    const plain = await branchesOf(
      START,
      task("A"),
      task("B"),
      task("C"),
      flows("S>A", "A>B", "A>C"),
    );
    expect(plain.branches).toEqual([]);
  });

  test("an event at the border of a step is a branch, the normal way on is none", async () => {
    const { branches, nodes } = await branchesOf(
      START,
      task("A", "Anfragen"),
      '<bpmn:boundaryEvent id="T" name="Keine Antwort" attachedToRef="A"><bpmn:timerEventDefinition id="TD"/></bpmn:boundaryEvent>',
      task("Mahnen"),
      task("B"),
      flows("S>A", "A>B", "T>Mahnen"),
    );
    expect(branches).toEqual([
      { id: "T", kind: "event", at: { id: "A", name: "Anfragen" }, name: "Keine Antwort" },
    ]);
    expect(nodes).toEqual({ T: "T", Mahnen: "T" });
  });

  test("an event sub-process is a branch named by itself or by its start", async () => {
    const { branches, nodes } = await branchesOf(
      START,
      task("A"),
      flows("S>A"),
      '<bpmn:subProcess id="Sub" triggeredByEvent="true"><bpmn:startEvent id="SubS" name="Storno"/>',
      task("Aufheben"),
      flows("SubS>Aufheben"),
      "</bpmn:subProcess>",
    );
    expect(branches).toEqual([{ id: "Sub", kind: "event", name: "Storno" }]);
    expect(nodes).toEqual({ Sub: "Sub", SubS: "Sub", Aufheben: "Sub" });
  });

  test("a choice inside a sub-process, and one that leaves it for good", async () => {
    const { nodes } = await branchesOf(
      START,
      '<bpmn:subProcess id="Sub"><bpmn:startEvent id="SubS"/>',
      xor("G"),
      task("B"),
      task("C"),
      flows("SubS>G", "G>B:Ja", "G>C:Nein"),
      "</bpmn:subProcess>",
      task("After"),
      flows("S>Sub", "Sub>After"),
    );
    expect(nodes).toEqual({ B: "G_B", C: "G_C" });
  });

  test("a drawing without a start event begins where nothing leads to", async () => {
    const { nodes } = await branchesOf(xor("G"), task("A"), task("B"), flows("G>A:Ja", "G>B:Nein"));
    expect(nodes).toEqual({ A: "G_A", B: "G_B" });
  });

  test("a message from another pool is no way in: its receiver stays on its branch", async () => {
    const document = documentOf(
      await parseBpmn(
        bpmnXml(
          [START, xor("G"), task("A"), task("B"), flows("S>G", "G>A:Ja", "G>B:Nein")].join(""),
        ),
      ),
    );
    const other = (id: string, type: string, category: "event" | "activity") =>
      ({ id, type, category, task: category === "activity", process: "Q" }) as const;
    const found = processBranches({
      ...document,
      processes: [...document.processes, { id: "Q" }],
      flowNodes: [
        ...document.flowNodes,
        other("QS", "bpmn:StartEvent", "event"),
        other("QT", "bpmn:Task", "activity"),
      ],
      sequenceFlows: [
        ...document.sequenceFlows,
        { id: "QS_QT", source: "QS", target: "QT", process: "Q" },
      ],
      messageFlows: [{ id: "M", source: "QT", target: "A" }],
    });
    expect(found.nodes).toEqual({ A: "G_A", B: "G_B" });
  });

  test("a stray task that leads into a branch is no start", async () => {
    const { nodes } = await branchesOf(
      START,
      xor("G"),
      task("B"),
      task("C"),
      task("Stray"),
      flows("S>G", "G>B:Ja", "G>C:Nein", "Stray>B"),
    );
    expect(nodes).toEqual({ B: "G_B", C: "G_C" });
  });

  test("the order of the file changes nothing", async () => {
    const document = await parseFixture("gateways-loop.bpmn");
    const found = processBranches(document);
    expect(found.branches.length).toBeGreaterThan(0);
    expect(
      processBranches({
        ...document,
        flowNodes: document.flowNodes.toReversed(),
        sequenceFlows: document.sequenceFlows.toReversed(),
      }),
    ).toEqual(found);
  });

  test("a node stands on a branch exactly when no start leads to it without that branch", () => {
    // The definition itself, by taking each way out of many small drawings with loops and nested choices.
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    for (let round = 0; round < 300; round++) {
      const ids = Array.from({ length: 3 + random(9) }, (_, n) => `N${n}`);
      const edges = new Set<string>();
      for (let n = 1; n < ids.length; n++) edges.add(`N${random(n)}>N${n}`);
      for (let n = random(ids.length); n > 0; n--)
        edges.add(`N${random(ids.length)}>N${1 + random(ids.length - 1)}`);
      const { branches, nodes } = processBranches(drawing(ids, [...edges]));
      const reached = (without: string) => {
        const seen = new Set(["N0"]);
        for (const from of seen)
          for (const edge of edges) {
            const [a = "", b = ""] = edge.split(">");
            if (a === from && edge !== without) seen.add(b);
          }
        return seen;
      };
      const outer = new Map(branches.map(({ id, within }) => [id, within]));
      for (const { id } of branches) {
        const without = reached(id);
        for (const node of ids) {
          const chain: string[] = [];
          for (let at = nodes[node]; at !== undefined; at = outer.get(at)) chain.push(at);
          expect(chain.includes(id), `${node} on ${id} of ${[...edges].join(" ")}`).toBe(
            !without.has(node),
          );
        }
      }
    }
  });

  // Each took minutes with a cost that grows with the square or the cube of the drawing.
  test("a large ladder of gateways entered at both ends, beside a long chain that leads to many tasks", () => {
    const k = 6000;
    const count = Array.from({ length: k }, (_, n) => n);
    const edges = ["S>g0", `S>g${k - 1}`, "S>c0"];
    for (const n of count) {
      if (n > 0) edges.push(`g${n}>g${n - 1}`, `g${n - 1}>g${n}`, `c${n - 1}>c${n}`);
      edges.push(`S>t${n}`, `c${k - 1}>t${n}`);
    }
    const ids = ["S", ...["g", "c", "t"].flatMap((kind) => count.map((n) => `${kind}${n}`))];
    const { nodes } = processBranches(drawing(ids, edges));
    expect([nodes.c0, nodes[`c${k - 1}`], nodes.t0]).toEqual(["S>c0", "S>c0", undefined]);
  });

  test("an event at the border of each of many tasks", () => {
    const count = Array.from({ length: 30_000 }, (_, n) => n);
    const document = drawing(["S", ...count.map((n) => `t${n}`)], []);
    const { branches } = processBranches({
      ...document,
      flowNodes: [
        ...document.flowNodes,
        ...count.map((n) => ({
          id: `e${n}`,
          type: "bpmn:BoundaryEvent",
          category: "event" as const,
          task: false,
          process: "P",
          attachedTo: `t${n}`,
        })),
      ],
    });
    expect(branches).toHaveLength(count.length);
  });
});

/** A parsed drawing of gateways: the first of `ids` is the start, each edge `a>b` a flow with that id and label. */
function drawing(ids: readonly string[], edges: readonly string[]): BpmnDocument {
  return {
    processes: [{ id: "P" }],
    participants: [],
    lanes: [],
    messageFlows: [],
    flowNodes: ids.map((id, index) => ({
      id,
      type: index === 0 ? "bpmn:StartEvent" : "bpmn:ExclusiveGateway",
      category: index === 0 ? "event" : "gateway",
      task: false,
      process: "P",
    })),
    sequenceFlows: edges.map((edge) => {
      const [source = "", target = ""] = edge.split(">");
      return { id: edge, name: edge, source, target, process: "P" };
    }),
  };
}
