import { valueStreamMaturity } from "@c4visual/model";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect, exampleContext } from "./helpers";

// get_value_stream_maturity (#396): the analysis of packages/model as data, for every reading
// role, per ref; the same answer the web panel and `c4visual assess` show.

beforeAll(async () => {
  await compiledExample();
});

const session = await connect();
afterAll(() => session.close());

interface MaturityAnswer {
  readonly ref: string;
  readonly valueStreams: readonly string[];
  readonly valueStream?: string;
  readonly score?: number;
  readonly notAssessable?: string;
  readonly dimensions?: readonly {
    readonly dimension: string;
    readonly weight: number;
    readonly score: number;
    readonly empty?: true;
    readonly criteria: readonly { criterion: string; met: number; total: number }[];
    readonly losses?: readonly { reason: string; key: string; step?: string }[];
    readonly lossCount?: number;
  }[];
  readonly targets?: readonly Readonly<Record<string, unknown>>[];
  readonly names: Readonly<Record<string, string>>;
}

describe("get_value_stream_maturity", () => {
  test("the first value stream by default: the analysis's score, dimensions and losses", async () => {
    const outcome = await session.call("get_value_stream_maturity", {});
    expect(outcome.isError, outcome.text).toBe(false);
    const answer = outcome.json as MaturityAnswer;
    const result = await compiledExample();
    const expected = valueStreamMaturity(result.model, "valueStream:auftragsabwicklung", result);
    if (expected?.assessable !== true) throw new Error("the example's stream has a score");
    expect(answer.ref).toBe("main");
    expect(answer.valueStreams).toEqual(["valueStream:auftragsabwicklung"]);
    expect(answer.valueStream).toBe("valueStream:auftragsabwicklung");
    expect(answer.score).toBe(expected.score);
    expect(answer.dimensions?.map((entry) => [entry.dimension, entry.weight, entry.score])).toEqual(
      expected.dimensions.map((entry) => [entry.dimension, entry.weight, entry.score]),
    );
    expect(answer.dimensions?.map((entry) => entry.criteria)).toEqual(
      expected.dimensions.map((entry) => entry.criteria),
    );
    expect(answer.dimensions?.map((entry) => entry.losses ?? [])).toEqual(
      expected.dimensions.map((entry) => entry.losses),
    );
    // A dimension without losses carries no empty list.
    for (const dimension of answer.dimensions ?? []) {
      if (dimension.lossCount === undefined) expect(dimension).not.toHaveProperty("losses");
    }
    expect(answer.names["valueStream:auftragsabwicklung"]).toBe("Auftragsabwicklung");
  });

  test("the target (spec 1.4): the seventh dimension, its miss and the target per stage", async () => {
    const answer = (await session.call("get_value_stream_maturity", {})).json as MaturityAnswer;
    const fit = answer.dimensions?.find((entry) => entry.dimension === "targetFit");
    expect(fit?.weight).toBe(15);
    expect(fit?.losses).toEqual([
      {
        reason: "stepOutsideTarget",
        key: "process:o2c",
        step: "Task_Angebot",
        related: ["stage:auftragsabwicklung.auftrag", "element:crm", "element:erp", "element:wms"],
      },
    ]);
    expect(answer.targets?.[0]).toEqual({
      stage: "stage:auftragsabwicklung.auftrag",
      expectsSystems: ["element:erp", "element:wms"],
      avoidsCategories: ["spreadsheet"],
      guidelines: [
        "Aufträge, Bestellungen und Fertigungsaufträge entstehen im ERP; Excel-Listen ersetzen kein System.",
        "Der Kundenauftrag wird direkt im ERP erfasst, nicht aus dem CRM abgetippt.",
      ],
    });
    expect(answer.targets?.[1]).toMatchObject({
      stage: "stage:auftragsabwicklung.beschaffung",
      expectsCategories: ["erp", "mes", "wms", "edi"],
    });
    expect(answer.names["element:wms"]).toBeDefined();
  });

  test("by id or key, at a ref", async () => {
    const byId = await session.call("get_value_stream_maturity", {
      valueStream: "auftragsabwicklung",
      ref: "main",
    });
    const byKey = await session.call("get_value_stream_maturity", {
      valueStream: "valueStream:auftragsabwicklung",
    });
    expect(byId.json).toEqual(byKey.json);
    const unknown = await session.call("get_value_stream_maturity", { ref: "snapshot/none" });
    expect(unknown.isError).toBe(true);
    expect(JSON.parse(unknown.text).error.code).toBe("unknown_ref");
    const nope = await session.call("get_value_stream_maturity", { valueStream: "nope" });
    expect(JSON.parse(nope.text).error.code).toBe("not_found");
  });

  test("without a value stream, and a stream without stages", async () => {
    const files = new Map([
      ["c4visual.json", '{"dslVersion":"0"}'],
      ["catalog/organization.c4v", 'company muster "Muster" {}'],
    ]);
    const none = await connect(exampleContext({ model: files }));
    const leer = await connect(
      exampleContext({
        model: new Map([...files, ["catalog/streams.c4v", 'valueStream leer "Leer" {}']]),
      }),
    );
    try {
      expect((await none.call("get_value_stream_maturity", {})).json).toEqual({
        ref: "main",
        commit: expect.any(String),
        valueStreams: [],
        names: {},
      });
      expect((await leer.call("get_value_stream_maturity", {})).json).toMatchObject({
        valueStream: "valueStream:leer",
        notAssessable: "noStages",
      });
    } finally {
      await none.close();
      await leer.close();
    }
  });

  test("a read for every reading role; a role without read access gets nothing", async () => {
    const context = exampleContext();
    const reader = await connect(context);
    await reader.call("get_value_stream_maturity", {});
    await reader.close();
    expect(context.requests.at(-1)).toMatchObject({
      tool: "get_value_stream_maturity",
      permission: "read",
      ref: "main",
    });
    const denied = await connect(exampleContext({ allow: () => false }));
    const outcome = await denied.call("get_value_stream_maturity", {});
    await denied.close();
    expect(JSON.parse(outcome.text).error.code).toBe("forbidden");
  });
});
