import { parseBpmn, processBranches } from "@c4visual/bpmn";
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

  test("message flows are no paths: the partner's pool changes no branch", async () => {
    const document = await parseFixture("two-pools-message-flows.bpmn");
    expect(processBranches(document)).toEqual(processBranches({ ...document, messageFlows: [] }));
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

  test("a node stands on a branch exactly when nothing leads to it without that branch", async () => {
    // The definition, checked by taking each way out of a drawing with a loop and nested choices.
    const lines = [
      "S>A",
      "A>G",
      "G>B:1",
      "G>C:2",
      "G>A:3",
      "B>H",
      "H>D:4",
      "H>F:5",
      "D>F",
      "C>F",
      "F>K",
      "K>B:6",
      "K>E:7",
    ];
    const { branches, nodes } = await branchesOf(
      START,
      END,
      ...["A", "B", "C", "D", "F"].map((id) => task(id)),
      ...["G", "H", "K"].map((id) => xor(id)),
      flows(...lines),
    );
    const edges = lines.map(
      (line) => (line.split(":")[0] as string).split(">") as [string, string],
    );
    const reached = (without: string) => {
      const seen = new Set(["S"]);
      for (const from of seen)
        for (const [a, b] of edges) if (a === from && `${a}_${b}` !== without) seen.add(b);
      return seen;
    };
    const outer = new Map(branches.map(({ id, within }) => [id, within]));
    for (const { id } of branches) {
      const without = reached(id);
      for (const node of ["A", "B", "C", "D", "F", "E", "G", "H", "K"]) {
        const chain: string[] = [];
        for (let at = nodes[node]; at !== undefined; at = outer.get(at)) chain.push(at);
        expect(chain.includes(id), `${node} on ${id}`).toBe(!without.has(node));
      }
    }
  });
});
