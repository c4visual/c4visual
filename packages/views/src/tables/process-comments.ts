import {
  type CompanyModel,
  compareElementKeys,
  type ElementKey,
  isArchivedProcess,
  type OrgKey,
  type Process,
  type ProcessKey,
  type StageKey,
  type ValueStreamKey,
} from "@c4visual/model";
import { compareStrings } from "../compare";
import { elementRefs } from "../nodes";
import type { ViewElementRefs, ViewLabel } from "../types";
import { dslPath, key, nameOf, namesOf, type TableLabelRows, text } from "./labels";

/**
 * The comment overview „Kommentare“ (ADR-0044, docs/product/views.md): every comment on a
 * process of the model as one row with the process's place (department, value streams, stages),
 * its status on the model (active, archived, removed) and the counts per process and per stage.
 * The comments are app data the page fetches; this table only joins them with the model. A
 * table, not a graph (ADR-0015 derived, no layout, no audience).
 */
export interface ProcessCommentOverview {
  /** In the comments' order (oldest first). */
  readonly rows: readonly ProcessCommentRow[];
  /** The processes, departments, value streams and stages the rows reference that resolve. */
  readonly refs: ViewElementRefs;
}

/** What the overview reads of a comment: the API's `ProcessComment` fits. */
export interface ProcessCommentInput {
  readonly id: string;
  readonly process: string;
  readonly step?: string;
  readonly kind: string;
  readonly state: string;
  readonly body: string;
  readonly author: { readonly id: string; readonly displayName: string | null };
  /** ISO date-time. */
  readonly createdAt: string;
  readonly changedSince: boolean;
  readonly replies: readonly unknown[];
}

/** Where the commented process stands on the model. */
export type ProcessCommentStatus = "active" | "archived" | "removed";

export interface ProcessCommentRow {
  readonly id: string;
  readonly process: ProcessKey;
  readonly step?: string;
  /** The step's display name, when the process still has the step and it has one. */
  readonly stepName?: string;
  readonly kind: string;
  readonly state: string;
  readonly body: string;
  readonly authorId: string;
  readonly authorName: string | null;
  readonly createdAt: string;
  /**
   * The day it was written (`YYYY-MM-DD`): the date column and filter, by the overview's `dayOf`
   * (the UTC day unless the caller passes one; the web app passes the viewer's local day).
   */
  readonly day: string;
  readonly changedSince: boolean;
  readonly status: ProcessCommentStatus;
  readonly department?: OrgKey;
  /** The process's stages, each once, in written order. */
  readonly stages: readonly StageKey[];
  /** The value streams of its stages, each once. */
  readonly valueStreams: readonly ValueStreamKey[];
  readonly replies: number;
}

/** What `filterProcessComments` narrows by; every part is optional and they combine with "and". */
export interface ProcessCommentFilter {
  readonly valueStream?: ValueStreamKey;
  readonly stage?: StageKey;
  readonly department?: OrgKey;
  readonly process?: ProcessKey;
  readonly kinds?: readonly string[];
  readonly states?: readonly string[];
  /** The author's user id. */
  readonly author?: string;
  /** Written on or after this day (`YYYY-MM-DD`). */
  readonly from?: string;
  /** Written on or before this day (`YYYY-MM-DD`). */
  readonly to?: string;
  /** „Prozess seither geändert“: only changed (`true`) or unchanged (`false`) ones. */
  readonly changed?: boolean;
}

/** Comments per process or stage: all of them and the open ones. */
export interface ProcessCommentCount<K extends ElementKey> {
  readonly key: K;
  readonly total: number;
  readonly open: number;
}

/** `stage:<stream>.<stage>` → `valueStream:<stream>`. */
function streamOf(stage: StageKey): ValueStreamKey {
  return `valueStream:${stage.slice("stage:".length).split(".")[0] ?? ""}`;
}

function processOf(model: CompanyModel, process: string): Process | undefined {
  const element = Object.hasOwn(model.elements, process)
    ? model.elements[process as ProcessKey]
    : undefined;
  return element?.kind === "process" ? element : undefined;
}

/**
 * The overview of `comments` on `model` (the head of `main` the comments were answered with).
 * `dayOf` turns a comment's `createdAt` into its `day` (default: the UTC day, deterministic).
 */
export function deriveProcessCommentOverview(
  model: CompanyModel,
  comments: readonly ProcessCommentInput[],
  dayOf: (createdAt: string) => string = (createdAt) => createdAt.slice(0, 10),
): ProcessCommentOverview {
  const rows = comments.map((comment): ProcessCommentRow => {
    const process = processOf(model, comment.process);
    const stages = [...new Set(process?.stages ?? [])];
    const step =
      comment.step === undefined
        ? undefined
        : process?.steps.find((candidate) => candidate.id === comment.step);
    return {
      id: comment.id,
      process: comment.process as ProcessKey,
      ...(comment.step === undefined ? {} : { step: comment.step }),
      ...(step?.name === undefined ? {} : { stepName: step.name }),
      kind: comment.kind,
      state: comment.state,
      body: comment.body,
      authorId: comment.author.id,
      authorName: comment.author.displayName,
      createdAt: comment.createdAt,
      day: dayOf(comment.createdAt),
      changedSince: comment.changedSince,
      status:
        process === undefined
          ? "removed"
          : isArchivedProcess(model, process)
            ? "archived"
            : "active",
      ...(process === undefined ? {} : { department: process.department }),
      stages,
      valueStreams: [...new Set(stages.map(streamOf))],
      replies: comment.replies.length,
    };
  });
  const referenced: ElementKey[] = rows.flatMap((row) => [
    row.process,
    ...(row.department === undefined ? [] : [row.department]),
    ...row.stages,
    ...row.valueStreams,
  ]);
  return { rows, refs: elementRefs(model, referenced) };
}

/** The rows of `rows` that pass `filter`, in their order. An empty filter keeps every row. */
export function filterProcessComments(
  rows: readonly ProcessCommentRow[],
  filter: ProcessCommentFilter,
): ProcessCommentRow[] {
  return rows.filter((row) => {
    if (filter.valueStream !== undefined && !row.valueStreams.includes(filter.valueStream)) {
      return false;
    }
    if (filter.stage !== undefined && !row.stages.includes(filter.stage)) return false;
    if (filter.department !== undefined && row.department !== filter.department) return false;
    if (filter.process !== undefined && row.process !== filter.process) return false;
    if (filter.kinds !== undefined && filter.kinds.length > 0 && !filter.kinds.includes(row.kind)) {
      return false;
    }
    if (
      filter.states !== undefined &&
      filter.states.length > 0 &&
      !filter.states.includes(row.state)
    ) {
      return false;
    }
    if (filter.author !== undefined && row.authorId !== filter.author) return false;
    if (filter.from !== undefined && row.day < filter.from) return false;
    if (filter.to !== undefined && row.day > filter.to) return false;
    if (filter.changed !== undefined && row.changedSince !== filter.changed) return false;
    return true;
  });
}

/**
 * The comments of `rows` per process and per stage (a process on several stages counts on each),
 * the most comments first, then by key.
 */
export function processCommentCounts(rows: readonly ProcessCommentRow[]): {
  readonly processes: readonly ProcessCommentCount<ProcessKey>[];
  readonly stages: readonly ProcessCommentCount<StageKey>[];
} {
  const processes = new Map<ProcessKey, { total: number; open: number }>();
  const stages = new Map<StageKey, { total: number; open: number }>();
  const add = <K>(counts: Map<K, { total: number; open: number }>, at: K, open: boolean) => {
    const count = counts.get(at) ?? { total: 0, open: 0 };
    count.total += 1;
    if (open) count.open += 1;
    counts.set(at, count);
  };
  for (const row of rows) {
    const open = row.state === "open";
    add(processes, row.process, open);
    for (const stage of row.stages) add(stages, stage, open);
  }
  const sorted = <K extends ElementKey>(counts: Map<K, { total: number; open: number }>) =>
    [...counts]
      .map(([at, count]) => ({ key: at, ...count }))
      .sort((a, b) => b.total - a.total || compareElementKeys(a.key, b.key));
  return { processes: sorted(processes), stages: sorted(stages) };
}

/** The authors of `rows` (id and name), by name, then id: the author filter's choices. */
export function processCommentAuthors(
  rows: readonly ProcessCommentRow[],
  compareNames: (a: string, b: string) => number = compareStrings,
): { readonly id: string; readonly name: string | null }[] {
  const authors = new Map<string, string | null>();
  for (const row of rows) authors.set(row.authorId, row.authorName);
  return [...authors]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => compareNames(a.name ?? "", b.name ?? "") || compareStrings(a.id, b.id));
}

/** The columns of the overview, in order. */
export const PROCESS_COMMENT_COLUMNS = [
  "process",
  "step",
  "kind",
  "state",
  "comment",
  "author",
  "date",
  "department",
  "stages",
  "changed",
  "replies",
] as const;

/** „Prozess seither geändert“: removed, archived, changed, or nothing. */
export function processCommentChangeLabel(row: ProcessCommentRow): ViewLabel {
  if (row.status === "removed") return key("views.table.processComments.status.removed");
  if (row.status === "archived") return key("views.table.processComments.status.archived");
  return row.changedSince ? key("views.table.processComments.changed") : text("");
}

/**
 * The overview's download as label rows (`tableTexts` → `tableCsv`): the header, then one row
 * per comment of `rows` (the shown ones, in their order). The comment's text is the author's
 * plain text; `tableCsv` guards it against formulas like every cell.
 */
export function processCommentLabels(
  overview: ProcessCommentOverview,
  rows: readonly ProcessCommentRow[] = overview.rows,
): TableLabelRows {
  const { refs } = overview;
  const header = PROCESS_COMMENT_COLUMNS.map((column) =>
    key(`views.table.processComments.column.${column}`),
  );
  return [
    header,
    ...rows.map((row) => [
      text(refs[row.process] === undefined ? dslPath(row.process) : nameOf(refs, row.process)),
      text(row.stepName ?? row.step ?? ""),
      key(`views.table.processComments.kind.${row.kind}`),
      key(`views.table.processComments.state.${row.state}`),
      text(row.body),
      text(row.authorName ?? ""),
      text(row.day),
      text(row.department === undefined ? "" : nameOf(refs, row.department)),
      namesOf(refs, row.stages),
      processCommentChangeLabel(row),
      text(String(row.replies)),
    ]),
  ];
}
