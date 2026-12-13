import { COMMENT_TOOL_NAMES, type McpProcessComment, type McpProcessComments } from "@c4visual/mcp";
import type { FileSet } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { compiledModel, connect, exampleContext, MAIN_COMMIT } from "./helpers";

// list_process_comments (ADR-0044): the comments on the default ref's processes, filtered against
// its model (value stream, stage, department, process) and by their own fields, with the counts
// per process and stage over all pages. Registered only for a host with `listProcessComments`.

const WORKSPACE: FileSet = new Map([
  ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }\n'],
  [
    "catalog/value-streams.c4v",
    'valueStream o2c "Order to Cash" {\n  stage auftrag "Auftrag"\n  stage versand "Versand"\n}\n',
  ],
  [
    "departments/vertrieb/vertrieb.c4v",
    [
      'department vertrieb "Vertrieb" {',
      '  process erfassen "Auftrag erfassen" {',
      "    category core",
      "    stage o2c.auftrag",
      '    step pruefen "Prüfen" { manual }',
      "  }",
      '  process alt "Alter Weg" {',
      '    properties { lifecycle "end_of_life" }',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
  [
    "departments/logistik/logistik.c4v",
    [
      'department logistik "Logistik" {',
      '  process versenden "Versenden" {',
      "    category core",
      "    stage o2c.versand",
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
]);

beforeAll(async () => {
  await compiledModel(WORKSPACE);
});

const base = {
  author: "Anna Huber",
  authorId: "u-anna",
  changedSince: false,
  replies: 0,
} as const;

const COMMENTS: readonly McpProcessComment[] = [
  {
    ...base,
    id: "1",
    process: "process:erfassen",
    step: "pruefen",
    kind: "note",
    state: "open",
    body: "Freigabe läuft hier eigentlich per Mail",
    createdAt: "2026-12-01T09:00:00.000Z",
    replies: 2,
  },
  {
    ...base,
    id: "2",
    process: "process:versenden",
    kind: "problem",
    state: "done",
    body: "Etiketten fehlen",
    author: "Jonas Weber",
    authorId: "u-jonas",
    createdAt: "2026-12-05T09:00:00.000Z",
    changedSince: true,
  },
  {
    ...base,
    id: "3",
    process: "process:entfernt",
    kind: "question",
    state: "open",
    body: "Wer macht das jetzt?",
    createdAt: "2026-12-10T09:00:00.000Z",
  },
  {
    ...base,
    id: "4",
    process: "process:alt",
    kind: "change_request",
    state: "open",
    body: "Ganz abschaffen",
    createdAt: "2026-12-11T09:00:00.000Z",
  },
];

async function listed(args: Record<string, unknown> = {}, comments = COMMENTS) {
  const stored: McpProcessComments = { commit: MAIN_COMMIT, comments };
  const ctx = {
    ...exampleContext({ model: WORKSPACE, userId: "u-anna" }),
    listProcessComments: async () => stored,
  };
  const session = await connect(ctx);
  const outcome = await session.call("list_process_comments", args);
  await session.close();
  return { ctx, outcome };
}

describe("list_process_comments", () => {
  test("lists every comment with its place, status and the counts per process and stage", async () => {
    const { ctx, outcome } = await listed();
    expect(outcome.isError, outcome.text).toBe(false);
    expect(ctx.requests).toEqual([
      { permission: "read", tool: "list_process_comments", ref: "main" },
    ]);
    expect(outcome.json).toEqual({
      commit: MAIN_COMMIT,
      total: 4,
      comments: [
        {
          id: "1",
          process: "process:erfassen",
          step: "pruefen",
          stepName: "Prüfen",
          kind: "note",
          state: "open",
          text: "Freigabe läuft hier eigentlich per Mail",
          author: "Anna Huber",
          mine: true,
          createdAt: "2026-12-01T09:00:00.000Z",
          replies: 2,
          department: "org:vertrieb",
          stages: ["stage:o2c.auftrag"],
        },
        {
          id: "2",
          process: "process:versenden",
          kind: "problem",
          state: "done",
          text: "Etiketten fehlen",
          author: "Jonas Weber",
          createdAt: "2026-12-05T09:00:00.000Z",
          changedSince: true,
          department: "org:logistik",
          stages: ["stage:o2c.versand"],
        },
        {
          id: "3",
          process: "process:entfernt",
          kind: "question",
          state: "open",
          text: "Wer macht das jetzt?",
          author: "Anna Huber",
          mine: true,
          createdAt: "2026-12-10T09:00:00.000Z",
          processStatus: "removed",
        },
        {
          id: "4",
          process: "process:alt",
          kind: "change_request",
          state: "open",
          text: "Ganz abschaffen",
          author: "Anna Huber",
          mine: true,
          createdAt: "2026-12-11T09:00:00.000Z",
          processStatus: "archived",
          department: "org:vertrieb",
        },
      ],
      perProcess: {
        "process:alt": 1,
        "process:entfernt": 1,
        "process:erfassen": 1,
        "process:versenden": 1,
      },
      perStage: { "stage:o2c.auftrag": 1, "stage:o2c.versand": 1 },
      names: {
        "org:logistik": "Logistik",
        "org:vertrieb": "Vertrieb",
        "process:alt": "Alter Weg",
        "process:erfassen": "Auftrag erfassen",
        "process:versenden": "Versenden",
        "stage:o2c.auftrag": "Auftrag",
        "stage:o2c.versand": "Versand",
      },
    });
  });

  test("filters by value stream, stage, department, process, kind, state, author, date and change", async () => {
    const ids = async (args: Record<string, unknown>) => {
      const { outcome } = await listed(args);
      expect(outcome.isError, outcome.text).toBe(false);
      return (outcome.json as { comments: { id: string }[] }).comments.map((entry) => entry.id);
    };
    expect(await ids({ valueStream: "o2c" })).toEqual(["1", "2"]);
    expect(await ids({ stage: "stage:o2c.versand" })).toEqual(["2"]);
    expect(await ids({ department: "vertrieb" })).toEqual(["1", "4"]);
    expect(await ids({ process: "erfassen" })).toEqual(["1"]);
    expect(await ids({ process: "process:entfernt" })).toEqual(["3"]);
    expect(await ids({ kind: ["problem", "question"] })).toEqual(["2", "3"]);
    expect(await ids({ state: ["open"] })).toEqual(["1", "3", "4"]);
    expect(await ids({ author: "jonas" })).toEqual(["2"]);
    expect(await ids({ mine: true })).toEqual(["1", "3", "4"]);
    expect(await ids({ since: "2026-12-05", until: "2026-12-10" })).toEqual(["2", "3"]);
    expect(await ids({ changed: true })).toEqual(["2"]);
    expect(await ids({ changed: false, state: ["open"], limit: 2 })).toEqual(["1", "3"]);
  });

  test("the stage filter takes an id and refuses an unknown stage (#425)", async () => {
    const { outcome } = await listed({ stage: "o2c.versand" });
    expect(outcome.isError, outcome.text).toBe(false);
    expect((outcome.json as { comments: { id: string }[] }).comments.map((c) => c.id)).toEqual([
      "2",
    ]);
    const unknown = await listed({ stage: "stage:o2c.versnad" });
    expect(unknown.outcome.isError).toBe(true);
    expect((unknown.outcome.json as { error: { code: string } }).error.code).toBe("not_found");
  });

  test("pages with a cursor; the totals cover every page", async () => {
    const { outcome } = await listed({ limit: 3 });
    expect(outcome.json).toMatchObject({ total: 4, nextCursor: "3" });
    const next = await listed({ limit: 3, cursor: "3" });
    expect((next.outcome.json as { comments: { id: string }[] }).comments).toMatchObject([
      { id: "4" },
    ]);
  });

  test("is listed only for a host with comments", async () => {
    const session = await connect(exampleContext({ model: WORKSPACE }));
    const { tools } = await session.client.listTools();
    await session.close();
    expect(tools.map((tool) => tool.name)).not.toContain(COMMENT_TOOL_NAMES[0]);
  });
});
