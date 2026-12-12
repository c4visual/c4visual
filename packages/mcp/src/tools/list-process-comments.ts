import { PROCESS_COMMENT_KINDS, PROCESS_COMMENT_STATES } from "@c4visual/api-contract";
import {
  type CompanyModel,
  compareElementKeys,
  isArchivedProcess,
  type Process,
  type ProcessKey,
} from "@c4visual/model";
import { z } from "zod";
import type { McpProcessComment } from "../context";
import { namesOf } from "../format/names";
import { resolveElement } from "../search";
import * as out from "./output";
import { cursorArgument, defineTool, paginate } from "./tool";

/** `YYYY-MM-DD`: a day of the date filters. */
const day = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/, "Expected a date YYYY-MM-DD");

/** The successful list_process_comments result, also registered as its MCP output schema. */
export const ListProcessCommentsOutputSchema = z.strictObject({
  commit: z
    .string()
    .optional()
    .describe("The head of the default ref that `changedSince` compares with."),
  total: out.count.describe("Comments matching the filters, over all pages."),
  comments: z.array(
    z.strictObject({
      id: z.string(),
      process: out.key,
      step: z.string().optional().describe("The step's BPMN element id or DSL step id."),
      stepName: z.string().optional().describe("The step's display name."),
      kind: z.enum(PROCESS_COMMENT_KINDS),
      state: z.enum(PROCESS_COMMENT_STATES),
      text: z.string().describe("The comment as written (plain text)."),
      author: z.string().optional().describe("The author's display name."),
      mine: out.flag.describe("You wrote it."),
      createdAt: z.string(),
      replies: out.count.optional().describe("Number of replies; absent for none."),
      changedSince: out.flag.describe("The process changed since the comment was written."),
      processStatus: z
        .enum(["removed", "archived"])
        .optional()
        .describe("The process is gone from the default ref, or archived (lifecycle end_of_life)."),
      department: out.key.optional(),
      stages: out.keys.optional().describe("The process's places on value streams."),
    }),
  ),
  perProcess: z
    .record(z.string(), out.count)
    .describe("Matching comments per process key, over all pages."),
  perStage: z
    .record(z.string(), out.count)
    .describe("Matching comments per stage key (a process on several stages counts on each)."),
  nextCursor: z.string().optional().describe("Pass it as `cursor` for the next page."),
  names: out.names,
});

export type ListProcessCommentsOutput = z.infer<typeof ListProcessCommentsOutputSchema>;

/** The process of `key` in `model`, or `undefined` when it is gone. */
function processOf(model: CompanyModel, key: string): Process | undefined {
  const element = Object.hasOwn(model.elements, key)
    ? model.elements[key as ProcessKey]
    : undefined;
  return element?.kind === "process" ? element : undefined;
}

/** `stage:<stream>.<stage>` → `valueStream:<stream>`. */
function streamOf(stage: string): string {
  return `valueStream:${stage.slice("stage:".length).split(".")[0] ?? ""}`;
}

export const listProcessCommentsTool = defineTool({
  name: "list_process_comments",
  title: "List process comments",
  description: [
    "Lists the comments people wrote on processes and their steps while reviewing them (ADR-0044): change requests, questions, notes and problems, each open, done or rejected. They are remarks, not part of the model; the model is in get_process_journey.",
    "Filters (all optional, combined): valueStream, stage, department, process (keys or ids), kind, state, author (part of the name), mine, since/until (YYYY-MM-DD, the day written), changed (true: only comments whose process changed since they were written).",
    "Returns { commit?, total, comments: [{ id, process, step?, stepName?, kind, state, text, author?, mine?, createdAt, replies?, changedSince?, processStatus?, department?, stages? }], perProcess, perStage, nextCursor?, names }: oldest first; processStatus = removed (no longer in the model) or archived; perProcess and perStage count the matching comments over all pages.",
    'Example: list_process_comments {"state":["open"],"valueStream":"auftragsabwicklung"} -> {"total":1,"comments":[{"id":"7","process":"process:o2c","step":"Task_Freigabe","stepName":"Auftrag freigeben","kind":"note","state":"open","text":"Freigabe läuft hier eigentlich per Mail","author":"Anna Huber","createdAt":"2026-12-12T09:30:00.000Z","department":"org:vertrieb","stages":["stage:auftragsabwicklung.auftrag"]}],"perProcess":{"process:o2c":1},"perStage":{"stage:auftragsabwicklung.auftrag":1},"names":{"process:o2c":"Auftragsabwicklung",…}}',
  ].join("\n"),
  input: {
    valueStream: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe("Value stream key or id: comments on processes placed on it."),
    stage: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe(
        "Stage key or id, e.g. 'stage:auftragsabwicklung.auftrag' or 'auftragsabwicklung.auftrag'.",
      ),
    department: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe("Department key or id: comments on its processes."),
    process: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe("Process key or id; a removed process only by its key."),
    kind: z.array(z.enum(PROCESS_COMMENT_KINDS)).min(1).optional(),
    state: z.array(z.enum(PROCESS_COMMENT_STATES)).min(1).optional(),
    author: z.string().trim().min(1).max(200).optional().describe("Part of the author's name."),
    mine: z.boolean().optional().describe("Only the comments you wrote."),
    since: day.optional().describe("Written on or after this day (UTC)."),
    until: day.optional().describe("Written on or before this day (UTC)."),
    changed: z
      .boolean()
      .optional()
      .describe("true: only comments whose process changed since; false: only unchanged ones."),
    limit: z.number().int().min(1).max(200).default(50).describe("Page size, 1-200 (default 50)."),
    cursor: cursorArgument,
  },
  output: ListProcessCommentsOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const { ctx } = call;
    const listProcessComments = ctx.listProcessComments;
    // Registered only for hosts with comments (server.ts); kept for the type.
    if (listProcessComments === undefined) {
      throw new Error("list_process_comments without ctx.listProcessComments");
    }
    const compiled = await call.compiled();
    const { model } = compiled.result;
    const stream =
      args.valueStream === undefined
        ? undefined
        : resolveElement(model, args.valueStream, {
            namespaces: ["valueStream"],
            kinds: ["valueStream"],
          }).key;
    const department =
      args.department === undefined
        ? undefined
        : resolveElement(model, args.department, { namespaces: ["org"], kinds: ["department"] })
            .key;
    const process =
      args.process === undefined
        ? undefined
        : args.process.startsWith("process:")
          ? args.process
          : resolveElement(model, args.process, { namespaces: ["process"], kinds: ["process"] })
              .key;
    const stageKey =
      args.stage === undefined
        ? undefined
        : resolveElement(model, args.stage, { namespaces: ["stage"], kinds: ["stage"] }).key;
    const author = args.author?.toLocaleLowerCase();
    const listed = await listProcessComments.call(ctx);
    const matching = listed.comments.filter((comment) => {
      const element = processOf(model, comment.process);
      const stages = element?.stages ?? [];
      if (process !== undefined && comment.process !== process) return false;
      if (department !== undefined && element?.department !== department) return false;
      if (stream !== undefined && !stages.some((stage) => streamOf(stage) === stream)) {
        return false;
      }
      if (stageKey !== undefined && !stages.some((stage) => stage === stageKey)) {
        return false;
      }
      if (args.kind !== undefined && !args.kind.includes(comment.kind)) return false;
      if (args.state !== undefined && !args.state.includes(comment.state)) return false;
      if (author !== undefined && !(comment.author ?? "").toLocaleLowerCase().includes(author)) {
        return false;
      }
      if (args.mine === true && comment.authorId !== ctx.userId) return false;
      const written = comment.createdAt.slice(0, 10);
      if (args.since !== undefined && written < args.since) return false;
      if (args.until !== undefined && written > args.until) return false;
      if (args.changed !== undefined && comment.changedSince !== args.changed) return false;
      return true;
    });
    const perProcess: Record<string, number> = {};
    const perStage: Record<string, number> = {};
    for (const comment of matching) {
      perProcess[comment.process] = (perProcess[comment.process] ?? 0) + 1;
      for (const stage of new Set(processOf(model, comment.process)?.stages ?? [])) {
        perStage[stage] = (perStage[stage] ?? 0) + 1;
      }
    }
    const { page, nextCursor } = paginate(matching, args.limit, args.cursor);
    const comments = page.map((comment) => commentOutput(model, comment, ctx.userId));
    const sortedRecord = (record: Record<string, number>) =>
      Object.fromEntries(
        Object.entries(record).sort(([a], [b]) =>
          compareElementKeys(a as `process:${string}`, b as `process:${string}`),
        ),
      );
    const body = {
      ...(listed.commit === null ? {} : { commit: listed.commit }),
      total: matching.length,
      comments,
      perProcess: sortedRecord(perProcess),
      perStage: sortedRecord(perStage),
      ...(nextCursor === undefined ? {} : { nextCursor }),
    };
    return {
      ...body,
      names: namesOf(model, [
        comments,
        Object.keys(body.perProcess),
        Object.keys(body.perStage),
        stream,
        stageKey,
      ]),
    };
  },
});

function commentOutput(
  model: CompanyModel,
  comment: McpProcessComment,
  userId: string | undefined,
): ListProcessCommentsOutput["comments"][number] {
  const process = processOf(model, comment.process);
  const step =
    comment.step === undefined
      ? undefined
      : process?.steps.find((candidate) => candidate.id === comment.step);
  return {
    id: comment.id,
    process: comment.process,
    ...(comment.step === undefined ? {} : { step: comment.step }),
    ...(step?.name === undefined ? {} : { stepName: step.name }),
    kind: comment.kind,
    state: comment.state,
    text: comment.body,
    ...(comment.author === null ? {} : { author: comment.author }),
    ...(userId !== undefined && comment.authorId === userId ? { mine: true as const } : {}),
    createdAt: comment.createdAt,
    ...(comment.replies === 0 ? {} : { replies: comment.replies }),
    ...(comment.changedSince ? { changedSince: true as const } : {}),
    ...(process === undefined
      ? { processStatus: "removed" as const }
      : isArchivedProcess(model, process)
        ? { processStatus: "archived" as const }
        : {}),
    ...(process === undefined ? {} : { department: process.department }),
    ...(process === undefined || process.stages.length === 0
      ? {}
      : { stages: [...new Set(process.stages)] }),
  };
}
