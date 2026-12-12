import { deriveView } from "@c4visual/views";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, compiledModel, connect, exampleContext } from "./helpers";

// get_process_map and the hand-offs of get_element and get_process_journey (#235, ADR-0043) on
// the golden example's value stream „Auftragsabwicklung“: the map as data shows the same
// stages, departments and processes as the canvas's view (deriveView), the area narrows it, and
// roles are respected as for every read tool.

beforeAll(async () => {
  await compiledExample();
});

const session = await connect();
afterAll(() => session.close());

interface MapAnswer {
  readonly valueStreams: readonly string[];
  readonly valueStream?: string;
  readonly area?: string;
  readonly stages?: readonly string[];
  readonly rows?: readonly {
    readonly department: string;
    readonly partOf?: string;
    readonly processes: readonly { readonly process: string; readonly stage: string }[];
  }[];
  readonly followUps?: readonly { readonly process: string; readonly followUp: string }[];
  readonly hints?: readonly { readonly process: string; readonly followUp: string }[];
  readonly targets?: readonly { readonly stage: string; readonly expectsSystems?: string[] }[];
  readonly names: Readonly<Record<string, string>>;
}

async function map(args: Record<string, unknown> = {}): Promise<MapAnswer> {
  const outcome = await session.call("get_process_map", args);
  expect(outcome.isError, outcome.text).toBe(false);
  return outcome.json as MapAnswer;
}

describe("get_process_map", () => {
  test("MCP and the canvas agree on hint direction for each stream", async () => {
    const files = new Map([
      ["c4visual.json", '{"dslVersion":"0"}'],
      ["catalog/organization.c4v", 'company muster "Muster" {}'],
      [
        "catalog/streams.c4v",
        'valueStream forward "Forward" { stage early "Early" stage late "Late" }\nvalueStream backward "Backward" { stage early "Early" stage late "Late" }',
      ],
      [
        "catalog/data.c4v",
        'system erp "ERP" {}\ntransactionData order_record "Order" { origin erp }',
      ],
      [
        "departments/sales/sales.c4v",
        'department sales "Sales" { process writer "Writer" { stage forward.early stage backward.late step write_order "Write order" { system erp writes order_record } } process reader "Reader" { stage forward.late stage backward.early step read_order "Read order" { system erp reads order_record } } }',
      ],
    ]);
    const compiled = await compiledModel(files);
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const client = await connect(exampleContext({ model: files }));
    try {
      for (const [stream, count] of [
        ["forward", 1],
        ["backward", 0],
      ] as const) {
        const answer = await client.call("get_process_map", { valueStream: stream });
        expect(answer.isError).toBe(false);
        const graph = deriveView(
          compiled.model,
          {
            type: "processMap",
            valueStream: `valueStream:${stream}`,
            audience: "keyUser",
            filters: {},
            ref: "main",
          },
          compiled.diagnostics,
        );
        expect((answer.json as MapAnswer).hints ?? []).toHaveLength(count);
        expect(graph.processMap?.counts?.hints).toBe(count);
        expect(graph.edges.filter((edge) => edge.kind === "handOffHint")).toHaveLength(count);
      }
    } finally {
      await client.close();
    }
  });
  test("the first value stream by default: its stages, rows and follow-ups", async () => {
    const answer = await map();
    expect(answer.valueStreams).toEqual(["valueStream:auftragsabwicklung"]);
    expect(answer.valueStream).toBe("valueStream:auftragsabwicklung");
    expect(answer.stages).toEqual([
      "stage:auftragsabwicklung.auftrag",
      "stage:auftragsabwicklung.beschaffung",
      "stage:auftragsabwicklung.fertigung",
      "stage:auftragsabwicklung.versand",
    ]);
    expect(answer.rows?.map((row) => [row.department, row.partOf])).toEqual([
      ["org:vertrieb", "org:geschaeftsfuehrung"],
      ["org:einkauf", "org:geschaeftsfuehrung"],
      ["org:produktion", "org:geschaeftsfuehrung"],
    ]);
    expect(answer.rows?.[0]?.processes).toEqual([
      { process: "process:o2c", stage: "stage:auftragsabwicklung.auftrag" },
    ]);
    expect(answer.followUps).toContainEqual({ process: "process:o2c", followUp: "process:p2p" });
    expect(answer.names["valueStream:auftragsabwicklung"]).toBe("Auftragsabwicklung");
  });

  test("shows what the canvas's process map shows", async () => {
    const result = await compiledExample();
    const graph = deriveView(
      result.model,
      { type: "processMap", audience: "keyUser", filters: {}, ref: "main" },
      result.diagnostics,
    );
    const drawn = graph.processMap;
    const answer = await map();
    expect(answer.stages).toEqual(drawn?.stages);
    // Every card of a department row, with its stage, as the tool's rows list them.
    const cards = graph.nodes
      .filter((node) => node.parent?.startsWith("group:org:") === true)
      .map((node) => ({
        department: node.parent?.slice("group:".length),
        process: node.id,
        stage: drawn?.stages[drawn.columns[node.id] ?? -1],
      }));
    const rows = (answer.rows ?? []).flatMap((row) =>
      row.processes.map((entry) => ({ department: row.department, ...entry })),
    );
    const byKey = (a: { process: string }, b: { process: string }) =>
      a.process < b.process ? -1 : a.process > b.process ? 1 : 0;
    expect(rows.sort(byKey)).toEqual(cards.sort(byKey));
  });

  test("the value stream's target per stage (spec 1.4): the stage's own expects, else the stream's", async () => {
    const answer = await map();
    expect(answer.targets?.map((target) => target.stage)).toEqual(answer.stages);
    expect(answer.targets?.[0]?.expectsSystems).toEqual(["element:erp", "element:wms"]);
    expect(answer.targets?.[1]).not.toHaveProperty("expectsSystems");
    expect(answer.names["element:wms"]).toBeDefined();
  });

  test("an area narrows it to the department and those below it", async () => {
    const answer = await map({ valueStream: "auftragsabwicklung", area: "vertrieb" });
    expect(answer.area).toBe("org:vertrieb");
    expect(answer.rows?.map((row) => row.department)).toEqual(["org:vertrieb"]);
    // A follow-up to a process outside the area is not on this map.
    expect(answer.followUps ?? []).toEqual([]);
  });

  test("an unknown stream and an area that is no department are refused", async () => {
    const unknown = await session.call("get_process_map", { valueStream: "nope" });
    expect(unknown.isError).toBe(true);
    expect(JSON.parse(unknown.text).error.code).toBe("not_found");
    const wrong = await session.call("get_process_map", { area: "werk_a" });
    expect(wrong.isError).toBe(true);
    expect(["wrong_kind", "not_found"]).toContain(JSON.parse(wrong.text).error.code);
  });

  test("a role without read access gets nothing", async () => {
    const denied = await connect(exampleContext({ allow: () => false }));
    const outcome = await denied.call("get_process_map", {});
    await denied.close();
    expect(outcome.isError).toBe(true);
    expect(JSON.parse(outcome.text).error.code).toBe("forbidden");
  });
});

describe("a process's hand-offs", () => {
  test("get_element and get_process_journey name its stage, follow-ups and predecessors", async () => {
    const element = (await session.call("get_element", { key: "process:p2p" })).json as {
      handOffs: unknown;
    };
    const journey = (await session.call("get_process_journey", { process: "p2p" })).json as {
      handOffs: unknown;
    };
    expect(element.handOffs).toEqual(journey.handOffs);
    expect(element.handOffs).toMatchObject({
      stages: [
        {
          valueStream: "valueStream:auftragsabwicklung",
          stage: "stage:auftragsabwicklung.beschaffung",
        },
      ],
      predecessors: ["process:o2c"],
    });
    // Elements that are no process have none.
    const system = (await session.call("get_element", { key: "element:erp" })).json as object;
    expect(system).not.toHaveProperty("handOffs");
  });
});

describe("a process's review status (#402)", () => {
  test("get_element, get_process_journey and get_process_map name it; other elements have none", async () => {
    const element = (await session.call("get_element", { key: "process:p2p" })).json as {
      reviewStatus?: string;
    };
    const journey = (await session.call("get_process_journey", { process: "p2p" })).json as {
      reviewStatus?: string;
    };
    expect(element.reviewStatus).toBe("in_review");
    expect(journey.reviewStatus).toBe("in_review");
    const answer = (await map()) as MapAnswer & { reviewStatuses?: Record<string, string> };
    expect(answer.reviewStatuses).toMatchObject({
      "process:o2c": "approved",
      "process:p2p": "in_review",
    });
    const system = (await session.call("get_element", { key: "element:erp" })).json as object;
    expect(system).not.toHaveProperty("reviewStatus");
  });
});
