import type { ValueStreamReport } from "@c4visual/api-contract";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect, exampleContext, MAIN_COMMIT } from "./helpers";

// get_value_stream_report (#397, ADR-0045): the AI review report a host stores, for every reading
// role; registered only for a host with reports (the server, not the CLI).

const REPORT: ValueStreamReport = {
  id: "6f1c0c2e-6a55-4f5e-9d0b-0d9a3c1f8b11",
  valueStream: "valueStream:auftragsabwicklung",
  commit: MAIN_COMMIT,
  locale: "de",
  promptVersion: "1",
  model: "claude-opus-5-5",
  score: 6.4,
  author: { kind: "user", id: "0d4b2a5e-7d0e-4b1a-9d42-1f2a3b4c5d6e", name: "Anna Huber" },
  createdAt: "2026-12-12T10:00:00.000Z",
  overall: "Solide Kette mit einem Medienbruch.",
  strengths: [
    {
      text: "Das Angebot geht ohne Bruch ins ERP.",
      dimension: "systemSupport",
      severity: "medium",
      refs: ["element:erp"],
    },
  ],
  weaknesses: [
    {
      text: "Der Auftrag wird abgetippt.",
      dimension: "systemSupport",
      severity: "high",
      refs: ["element:erp"],
      alsoAffects: ["valueStream:auftragsabwicklung"],
    },
  ],
  ideas: [],
  tokens: { input: 30_000, output: 4_000 },
  interviews: [],
  drafts: [],
};

beforeAll(async () => {
  await compiledExample();
});

function withReports(older = false) {
  const queries: unknown[] = [];
  const context = {
    ...exampleContext(),
    async valueStreamReport(query: { valueStream: string } | { report: string }) {
      queries.push(query);
      if ("report" in query) return query.report === REPORT.id ? REPORT : undefined;
      return query.valueStream === REPORT.valueStream
        ? { ...REPORT, ...(older ? { commit: "1".repeat(40) } : {}) }
        : undefined;
    },
  };
  return { context, queries };
}

describe("get_value_stream_report", () => {
  const host = withReports();
  let session: Awaited<ReturnType<typeof connect>>;
  beforeAll(async () => {
    session = await connect(host.context);
  });
  afterAll(() => session.close());

  test("the newest report of the first value stream by default, with names", async () => {
    const outcome = await session.call("get_value_stream_report", {});
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json).toMatchObject({
      ref: "main",
      valueStream: "valueStream:auftragsabwicklung",
      report: {
        id: REPORT.id,
        commit: MAIN_COMMIT,
        score: 6.4,
        by: "Anna Huber",
        overall: REPORT.overall,
        strengths: [{ refs: ["element:erp"], dimension: "systemSupport", severity: "medium" }],
        weaknesses: [{ alsoAffects: ["valueStream:auftragsabwicklung"] }],
        ideas: [],
      },
    });
    const answer = outcome.json as { report: { stale?: true }; names: Record<string, string> };
    expect(answer.report.stale).toBeUndefined();
    expect(Object.keys(answer.names)).toContain("element:erp");
    expect(host.queries.at(-1)).toEqual({ valueStream: "valueStream:auftragsabwicklung" });
  });

  test("a report by id; an unknown id is not_found", async () => {
    const byId = await session.call("get_value_stream_report", { report: REPORT.id });
    expect((byId.json as { report: { id: string } }).report.id).toBe(REPORT.id);
    const missing = await session.call("get_value_stream_report", {
      report: "00000000-0000-4000-8000-000000000000",
    });
    expect(JSON.parse(missing.text).error.code).toBe("not_found");
  });

  test("a report of an older commit of main is stale", async () => {
    const older = await connect(withReports(true).context);
    try {
      const outcome = await older.call("get_value_stream_report", {});
      expect((outcome.json as { report: { stale?: true } }).report.stale).toBe(true);
    } finally {
      await older.close();
    }
  });

  test("a read for every reading role; denied without read access", async () => {
    const context = exampleContext();
    const reader = await connect({ ...context, valueStreamReport: async () => REPORT });
    await reader.call("get_value_stream_report", {});
    await reader.close();
    expect(context.requests.at(-1)).toMatchObject({
      tool: "get_value_stream_report",
      permission: "read",
      ref: "main",
    });
    const denied = await connect({
      ...exampleContext({ allow: () => false }),
      valueStreamReport: async () => REPORT,
    });
    const outcome = await denied.call("get_value_stream_report", {});
    await denied.close();
    expect(JSON.parse(outcome.text).error.code).toBe("forbidden");
  });

  test("a host without reports does not list the tool", async () => {
    const plain = await connect(exampleContext());
    try {
      const outcome = await plain.call("get_value_stream_report", {});
      expect(outcome.isError).toBe(true);
    } finally {
      await plain.close();
    }
  });
});
