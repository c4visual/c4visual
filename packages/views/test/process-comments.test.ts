import type { ModelElement, StageKey } from "@c4visual/model";
import {
  deriveProcessCommentOverview,
  filterProcessComments,
  PROCESS_COMMENT_COLUMNS,
  type ProcessCommentInput,
  processCommentAuthors,
  processCommentCounts,
  processCommentLabels,
  tableCsv,
  tableTexts,
  type ViewLabel,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { department, model, process } from "./builders";

// The comment overview „Kommentare“ (ADR-0044): the comments joined with the model (department,
// value streams, stages, archived or removed processes), its filters, the counts per process and
// stage, and the download's rows with the formula guard.

const onStages = (element: ModelElement, stages: readonly string[]): ModelElement =>
  ({ ...element, stages: stages as StageKey[] }) as ModelElement;

const MODEL = model(
  department("vertrieb", { name: "Vertrieb" }),
  department("logistik", { name: "Logistik" }),
  onStages(
    process("erfassen", {
      name: "Auftrag erfassen",
      department: "vertrieb",
      steps: [{ id: "pruefen", name: "Prüfen" }],
    }),
    ["stage:o2c.auftrag"],
  ),
  onStages(process("versenden", { name: "Versenden", department: "logistik" }), [
    "stage:o2c.versand",
    "stage:retouren.annahme",
  ]),
  process("alt", {
    name: "Alter Weg",
    department: "vertrieb",
    properties: { lifecycle: "end_of_life" },
  }),
);

const comment = (
  id: string,
  process: string,
  fields: Partial<ProcessCommentInput> = {},
): ProcessCommentInput => ({
  id,
  process,
  kind: "note",
  state: "open",
  body: `Kommentar ${id}`,
  author: { id: "u-anna", displayName: "Anna Huber" },
  createdAt: "2026-12-01T09:00:00.000Z",
  changedSince: false,
  replies: [],
  ...fields,
});

const COMMENTS: readonly ProcessCommentInput[] = [
  comment("1", "process:erfassen", { step: "pruefen", replies: [{}, {}] }),
  comment("2", "process:versenden", {
    kind: "problem",
    state: "done",
    author: { id: "u-jonas", displayName: "Jonas Weber" },
    createdAt: "2026-12-05T09:00:00.000Z",
    changedSince: true,
  }),
  comment("3", "process:entfernt", { kind: "question", createdAt: "2026-12-10T09:00:00.000Z" }),
  comment("4", "process:alt", { kind: "change_request", createdAt: "2026-12-11T09:00:00.000Z" }),
];

describe("process comment overview", () => {
  test("joins every comment with its process's place and status", () => {
    const overview = deriveProcessCommentOverview(MODEL, COMMENTS);
    expect(
      overview.rows.map((row) => [
        row.id,
        row.stepName ?? null,
        row.department ?? null,
        row.valueStreams,
        row.status,
        row.day,
        row.replies,
      ]),
    ).toEqual([
      ["1", "Prüfen", "org:vertrieb", ["valueStream:o2c"], "active", "2026-12-01", 2],
      [
        "2",
        null,
        "org:logistik",
        ["valueStream:o2c", "valueStream:retouren"],
        "active",
        "2026-12-05",
        0,
      ],
      ["3", null, null, [], "removed", "2026-12-10", 0],
      ["4", null, "org:vertrieb", [], "archived", "2026-12-11", 0],
    ]);
  });

  test("filters by value stream, stage, department, process, kind, state, author, date and change", () => {
    const { rows } = deriveProcessCommentOverview(MODEL, COMMENTS);
    const ids = (filter: Parameters<typeof filterProcessComments>[1]) =>
      filterProcessComments(rows, filter).map((row) => row.id);
    expect(ids({})).toEqual(["1", "2", "3", "4"]);
    expect(ids({ valueStream: "valueStream:o2c" })).toEqual(["1", "2"]);
    expect(ids({ stage: "stage:retouren.annahme" })).toEqual(["2"]);
    expect(ids({ department: "org:vertrieb" })).toEqual(["1", "4"]);
    expect(ids({ process: "process:entfernt" })).toEqual(["3"]);
    expect(ids({ kinds: ["problem", "question"] })).toEqual(["2", "3"]);
    expect(ids({ states: ["open"] })).toEqual(["1", "3", "4"]);
    expect(ids({ author: "u-jonas" })).toEqual(["2"]);
    expect(ids({ from: "2026-12-05", to: "2026-12-10" })).toEqual(["2", "3"]);
    expect(ids({ changed: true })).toEqual(["2"]);
    expect(processCommentAuthors(rows)).toEqual([
      { id: "u-anna", name: "Anna Huber" },
      { id: "u-jonas", name: "Jonas Weber" },
    ]);
  });

  test("the day is the UTC day unless the caller passes its own (#425)", () => {
    const utc = deriveProcessCommentOverview(MODEL, COMMENTS).rows.map((row) => row.day);
    const own = deriveProcessCommentOverview(MODEL, COMMENTS, (at) => `day of ${at}`).rows;
    expect(own.map((row) => row.day)).toEqual(
      COMMENTS.map((comment) => `day of ${comment.createdAt}`),
    );
    expect(utc).toEqual(COMMENTS.map((comment) => comment.createdAt.slice(0, 10)));
  });

  test("counts per process and per stage, all and open", () => {
    const { rows } = deriveProcessCommentOverview(MODEL, [
      ...COMMENTS,
      comment("5", "process:versenden"),
    ]);
    expect(processCommentCounts(rows)).toEqual({
      processes: [
        { key: "process:versenden", total: 2, open: 1 },
        { key: "process:alt", total: 1, open: 1 },
        { key: "process:entfernt", total: 1, open: 1 },
        { key: "process:erfassen", total: 1, open: 1 },
      ],
      stages: [
        { key: "stage:o2c.versand", total: 2, open: 1 },
        { key: "stage:retouren.annahme", total: 2, open: 1 },
        { key: "stage:o2c.auftrag", total: 1, open: 1 },
      ],
    });
  });

  test("the download names the columns and guards a comment that starts like a formula", () => {
    const overview = deriveProcessCommentOverview(MODEL, [
      comment("1", "process:erfassen", { step: "pruefen", body: '=HYPERLINK("x")' }),
      comment("2", "process:entfernt", { body: "+49 Rückruf; bitte", changedSince: false }),
    ]);
    const labels = processCommentLabels(overview);
    expect(labels[0]).toEqual(
      PROCESS_COMMENT_COLUMNS.map((column) => ({
        key: `views.table.processComments.column.${column}`,
      })),
    );
    const plain = (label: ViewLabel) => ("text" in label ? label.text : label.key);
    expect(tableCsv(tableTexts(labels.slice(1), plain))).toBe(
      "\uFEFF" +
        "Auftrag erfassen;Prüfen;views.table.processComments.kind.note;views.table.processComments.state.open;" +
        '"\'=HYPERLINK(""x"")";Anna Huber;2026-12-01;Vertrieb;o2c.auftrag;;0\r\n' +
        "entfernt;;views.table.processComments.kind.note;views.table.processComments.state.open;" +
        '"\'+49 Rückruf; bitte";Anna Huber;2026-12-01;;;views.table.processComments.status.removed;0\r\n',
    );
  });
});
