import type { LayoutEngine } from "@c4visual/views";
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkNode } from "elkjs/lib/elk-api";
import { describe, expect, test } from "vitest";
import { withRetry } from "../src/layout/layout-view";
import throwing from "./fixtures/elk-post-compaction-throws.json";

// A run that ELK's edge-length post-compaction fails is repeated without it. ELK 0.12
// throws "Invalid hitboxes for scanline constraint calculation" on some graphs, always the same
// ones: a company landscape by department of 70 systems said "The view could not be loaded", and
// reloading never helped.

const POST_COMPACTION = "elk.layered.compaction.postCompaction.strategy";

const copy = (input: ElkNode): ElkNode => JSON.parse(JSON.stringify(input));

/** Every node of an ELK graph that asks for post-compaction. */
function compacted(graph: ElkNode): string[] {
  const own = graph.layoutOptions?.[POST_COMPACTION] === undefined ? [] : [graph.id];
  return [...own, ...(graph.children ?? []).flatMap(compacted)];
}

describe("a run that ELK's post-compaction fails is repeated without it", () => {
  // A root and one compound, both with the option (the heatmap sets it on every column).
  const graph = (): ElkNode => ({
    id: "root",
    layoutOptions: { "elk.algorithm": "layered", [POST_COMPACTION]: "EDGE_LENGTH" },
    children: [
      {
        id: "group:a",
        layoutOptions: { "elk.padding": "[top=40]", [POST_COMPACTION]: "EDGE_LENGTH" },
        children: [{ id: "element:a", width: 100, height: 40 }],
      },
      { id: "element:b", width: 100, height: 40 },
    ],
    edges: [{ id: "edge:a|b", sources: ["element:a"], targets: ["element:b"] }],
  });

  /** An engine that throws while a graph asks for post-compaction; it keeps what it was given. */
  function failingWhileCompacted(inputs: ElkNode[]): LayoutEngine {
    return {
      layout: async (input) => {
        inputs.push(copy(input));
        if (compacted(input).length > 0) throw new Error("Invalid hitboxes");
        return { ...input, width: 300, height: 200 };
      },
    };
  }

  test("one retry, without the option on the root and on every compound; the rest of the graph is the same", async () => {
    const inputs: ElkNode[] = [];
    let runs = 0;
    const engine = withRetry(failingWhileCompacted(inputs), () => {
      runs++;
    });
    const result = await engine.layout(graph());
    expect(result).toMatchObject({ id: "root", width: 300, height: 200 });
    expect(inputs).toHaveLength(2);
    expect(runs).toBe(2);
    expect(compacted(inputs[0] as ElkNode)).toEqual(["root", "group:a"]);
    expect(compacted(inputs[1] as ElkNode)).toEqual([]);
    const withoutOption = graph();
    delete withoutOption.layoutOptions?.[POST_COMPACTION];
    delete withoutOption.children?.[0]?.layoutOptions?.[POST_COMPACTION];
    expect(inputs[1]).toEqual(withoutOption);
  });

  test("a second failure is thrown: no third run", async () => {
    const inputs: ElkNode[] = [];
    const engine = withRetry({
      layout: async (input) => {
        inputs.push(copy(input));
        throw new Error(`failed ${inputs.length}`);
      },
    });
    await expect(engine.layout(graph())).rejects.toThrow("failed 2");
    expect(inputs).toHaveLength(2);
  });

  test("a graph without the option is not laid out again: its failure is thrown as it is", async () => {
    const inputs: ElkNode[] = [];
    const plain = graph();
    delete plain.layoutOptions?.[POST_COMPACTION];
    delete plain.children?.[0]?.layoutOptions?.[POST_COMPACTION];
    const engine = withRetry({
      layout: async (input) => {
        inputs.push(copy(input));
        throw new Error("something else");
      },
    });
    await expect(engine.layout(plain)).rejects.toThrow("something else");
    expect(inputs).toHaveLength(1);
  });

  test("a run that succeeds is handed through: one run, the engine's own result", async () => {
    const input = graph();
    let runs = 0;
    const engine = withRetry({ layout: async (given) => given }, () => {
      runs++;
    });
    expect(await engine.layout(input)).toBe(input);
    expect(runs).toBe(1);
  });

  // The ELK input of a real view: the landscape by department of a synthetic company of 69
  // systems (the release review's workspace), filtered to three departments, for Management. 37
  // nodes and 33 edges. When an elkjs upgrade lays it out, the first expectation fails: then the
  // retry (and `LARGE_VIEW_OPTIONS` leaving post-compaction out) can go.
  test("ELK throws on a real landscape of 37 cards and lays it out on the retry", async () => {
    const elk = new ELK();
    await expect(elk.layout(copy(throwing as ElkNode))).rejects.toThrow("Invalid hitboxes");
    const result = await withRetry(elk).layout(copy(throwing as ElkNode));
    expect(result.width).toBeGreaterThan(0);
    expect(result.height).toBeGreaterThan(0);
    const placed = (node: ElkNode): boolean =>
      node.x !== undefined && node.y !== undefined && (node.children ?? []).every(placed);
    expect((result.children ?? []).every(placed)).toBe(true);
    expect((result.edges ?? []).every((edge) => (edge.sections ?? []).length > 0)).toBe(true);
    // The same ELK instance goes on working after the failure.
    const again = await withRetry(elk).layout(copy(throwing as ElkNode));
    expect([again.width, again.height]).toEqual([result.width, result.height]);
  });
});
