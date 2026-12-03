/**
 * The save of the process editor (web-process-editor-save, ADR-0021, ADR-0023, ADR-0025), pure:
 * where a save goes for a role and a ref (`processSaveMode`), the operations that remove the links a
 * drawing change leaves without a BPMN element (`orphanOperations`, for live-findings.ts'
 * `orphanedLinks`, the same set the save bar counts as `removedLinks`), the one
 * `FileChanges` on the loaded commit (`processFileChanges`: the `.c4v` when links changed, the
 * `.bpmn` only when the drawing changed), the request bodies (origin `bpmn`) and what the save bar
 * and the save dialog list (`diagramChanges`, `unsavedCounts`, `linkChanges`, `laneChanges`), and
 * what the page does with a save's answer that came after its dialog was closed (`saveAnswer`).
 */
import {
  type CommitChangesRequest,
  type CommitToProposalRequest,
  type CreateProposalRequest,
  type FileChanges,
  ProposalNumber,
  ProposalRef,
  type RefInfo,
  ROUTES,
  roleAllows,
  type UserRole,
  WritableRef,
} from "@c4visual/api-contract";
import {
  type BpmnDiff,
  type BpmnDocument,
  type BpmnFlowNode,
  type BpmnLane,
  type BpmnParticipant,
  type BpmnRename,
  diffBpmn,
} from "@c4visual/bpmn";
import type {
  EditOperation,
  FileSet,
  PerformerKey,
  Process,
  ProcessKey,
  ProcessStep,
} from "@c4visual/model";
import { proposalTitle } from "../editor/save";
import { type ChangedFlow, changedFlows, changedMessageFlows } from "./diagram-names";
import type { OrphanedLinks } from "./live-findings";

/**
 * Where "Speichern" goes (ProcessReview design):
 * - `propose`: a Key-User on `main` or a scenario sends a proposal (`createProposal`);
 * - `commit`: an Expert or admin there commits (`commitChanges`) or saves as a proposal;
 * - `proposal`: on an open proposal's ref, one more commit of it (`commitToProposal`), for its
 *   Key-User author and for Experts and admins.
 */
export type ProcessSaveMode =
  | { readonly kind: "propose"; readonly ref: WritableRef }
  | { readonly kind: "commit"; readonly ref: WritableRef }
  | { readonly kind: "proposal"; readonly ref: ProposalRef; readonly number: ProposalNumber };

/**
 * The number of the proposal at `ref`: `RefInfo.proposal` from the ref list (also for a git-pushed
 * `proposal/<slug>`), else the `<n>` of an app proposal's `proposal/<n>`.
 */
export function proposalNumberOf(
  ref: string,
  refs: readonly RefInfo[] | undefined,
): ProposalNumber | undefined {
  if (!ProposalRef.safeParse(ref).success) return undefined;
  const registered = refs?.find((entry) => entry.name === ref)?.proposal?.number;
  if (registered !== undefined) return registered;
  const digits = /^proposal\/([1-9][0-9]{0,14})$/.exec(ref)?.[1];
  const number = ProposalNumber.safeParse(Number(digits));
  return digits !== undefined && number.success ? number.data : undefined;
}

/**
 * The save mode for `role` at `ref`, or `undefined` when the page saves nothing there (a viewer, a
 * snapshot, a commit id, a proposal slug without a registered number). Whether the user may edit
 * this process at all is `processEditAccess`; the server decides (invariant 8).
 */
export function processSaveMode(
  role: UserRole | null | undefined,
  ref: string,
  refs: readonly RefInfo[] | undefined,
): ProcessSaveMode | undefined {
  if (!roleAllows(ROUTES.createProposal.role, role)) return undefined;
  if (WritableRef.safeParse(ref).success) {
    return roleAllows(ROUTES.commitChanges.role, role)
      ? { kind: "commit", ref }
      : { kind: "propose", ref };
  }
  const number = proposalNumberOf(ref, refs);
  return number === undefined ? undefined : { kind: "proposal", ref, number };
}

/** The edit operations that remove the orphaned links (ADR-0022): `removeStep`, a lane's `null`. */
export function orphanOperations(process: ProcessKey, orphans: OrphanedLinks): EditOperation[] {
  return [
    ...orphans.steps.map((step): EditOperation => ({ op: "removeStep", process, step })),
    ...orphans.lanes.map(
      (lane): EditOperation => ({ op: "setLanePerformer", process, lane, performer: null }),
    ),
  ];
}

function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The one `FileChanges` of the save on the loaded commit (ADR-0021): every file of `files` whose
 * text differs from `loaded` (or that is new), and the loaded paths `files` lacks, sorted by path.
 * `files` is the working copy with the `.bpmn` as the save writes it: the drawing when it changed,
 * else the loaded text, so a links-only save sends only the `.c4v` (ADR-0025).
 */
export function processFileChanges(loaded: FileSet, files: FileSet): FileChanges {
  const upsert = [...files]
    .filter(([path, content]) => loaded.get(path) !== content)
    .map(([path, content]) => ({ path, content }))
    .sort((a, b) => comparePaths(a.path, b.path));
  const remove = [...loaded.keys()].filter((path) => !files.has(path)).sort(comparePaths);
  return { upsert, delete: remove };
}

/** True when the change set writes or deletes something. */
export function hasChanges(changes: FileChanges): boolean {
  return changes.upsert.length > 0 || changes.delete.length > 0;
}

/**
 * What the page had when a save was prepared: the ref, the loaded commit, the link
 * changes (`LinkWorkingCopy.operations`, compared by identity) and the drawing (the modeler's
 * `saveXML` when it had changed, else `undefined`).
 */
export interface SaveSnapshot {
  readonly ref: string;
  readonly commit: string;
  readonly operations: readonly EditOperation[];
  readonly drawing: string | undefined;
}

/** What the page has when the save's answer comes: as `SaveSnapshot`, and a change applying. */
export interface SaveAnswerState extends SaveSnapshot {
  readonly applying: boolean;
}

/**
 * What the page does with a save's answer, which may come after the user closed the
 * dialog and went on editing: `ignore` it when the page is on another ref or has moved off the
 * commit the save was prepared on (a rebase); `done` when nothing changed since: the page opens
 * the journey, as after any save; `kept` when the drawing or the links changed after the submit
 * (or a link change is applying): the page stays, with that work unsaved.
 */
export function saveAnswer(
  snapshot: SaveSnapshot,
  now: SaveAnswerState,
): "ignore" | "done" | "kept" {
  if (now.ref !== snapshot.ref || now.commit !== snapshot.commit) return "ignore";
  const later =
    now.applying || now.operations !== snapshot.operations || now.drawing !== snapshot.drawing;
  return later ? "kept" : "done";
}

function trimmed(text: string): { readonly message?: string } {
  const value = text.trim();
  return value === "" ? {} : { message: value };
}

/** `commitChanges` of the save (Experts on a branch): CAS on the loaded commit, origin `bpmn`. */
export function processCommitRequest(
  base: string,
  changes: FileChanges,
  message: string,
): CommitChangesRequest {
  return { expectedParent: base, changes, origin: "bpmn", ...trimmed(message) };
}

/** `commitToProposal` of the save on a proposal ref: CAS on the loaded head, origin `bpmn`. */
export function processProposalCommitRequest(
  head: string,
  changes: FileChanges,
  message: string,
): CommitToProposalRequest {
  return { expectedHead: head, changes, origin: "bpmn", ...trimmed(message) };
}

/**
 * `createProposal` of a Key-User's save (ProcessReview design): the required title and the optional
 * description, on the loaded commit against the branch it was loaded from, origin `bpmn`. The
 * server writes the commit message.
 */
export function processProposalRequest(input: {
  readonly target: WritableRef;
  readonly baseCommit: string;
  readonly changes: FileChanges;
  readonly title: string;
  readonly description: string;
}): CreateProposalRequest {
  const description = input.description.trim();
  return {
    title: input.title.replace(/\s+/g, " ").trim(),
    ...(description === "" ? {} : { description }),
    target: input.target,
    baseCommit: input.baseCommit,
    changes: input.changes,
    origin: "bpmn",
  };
}

/**
 * `createProposal` of an Expert's "Als Vorschlag speichern": no title field, so the title is the
 * description on one line (`proposalTitle`, else `fallbackTitle`), the description the commit
 * message, and the whole description also the proposal's when the title had to cut it.
 */
export function processExpertProposalRequest(input: {
  readonly target: WritableRef;
  readonly baseCommit: string;
  readonly changes: FileChanges;
  readonly message: string;
  readonly fallbackTitle: string;
}): CreateProposalRequest {
  const text = input.message.trim();
  const title = proposalTitle(text, input.fallbackTitle);
  const line = text.replace(/\s+/g, " ");
  return {
    title,
    ...(line !== "" && title !== line ? { description: text } : {}),
    target: input.target,
    baseCommit: input.baseCommit,
    changes: input.changes,
    origin: "bpmn",
    ...trimmed(text),
  };
}

/**
 * What a drawing change did, as ÄNDERUNGEN AM DIAGRAMM lists it: flow nodes, lanes and pools, and
 * the sequence flows and message flows that changed.
 */
export interface DiagramChanges {
  /** Flow nodes drawn, then lanes drawn, then pools (participants) drawn. */
  readonly added: readonly (BpmnFlowNode | BpmnLane | BpmnParticipant)[];
  /** Flow nodes deleted, then lanes deleted, then pools deleted. */
  readonly removed: readonly (BpmnFlowNode | BpmnLane | BpmnParticipant)[];
  /** Flow nodes renamed, then lanes renamed, then pools renamed. */
  readonly renamed: readonly BpmnRename[];
  /**
   * Flow nodes with another BPMN type, as in the drawing (a task made a user task
   * through the replace menu, also a task made a gateway); "Typ geändert", as the review's chip.
   *
   */
  readonly retyped: readonly BpmnFlowNode[];
  /** Flow nodes moved to another lane. */
  readonly moved: readonly BpmnFlowNode[];
  /**
   * Sequence flows drawn, deleted or reconnected to another source or target (the steps run in
   * another order), by id with their ends: "Die Verbindungen im Ablauf haben sich
   * geändert (n): A → B, …". A flow only re-routed (its waypoints) is none.
   */
  readonly flows: readonly ChangedFlow[];
  /**
   * Message flows between pools drawn, deleted or reconnected, by id with their ends (a
   * flow node or a pool): "Die Nachrichtenflüsse zwischen den Pools haben sich geändert (n): …".
   * They are reachability edges (spec §13), so handovers and findings can change with them.
   */
  readonly messageFlows: readonly ChangedFlow[];
  /**
   * What the lists above leave out changed (`diffBpmn` compares none of it): the label of a sequence
   * or message flow, the task an event is attached to, or the sub-process a flow node or flow
   * belongs to. The dialog says so in a sentence of its own.
   */
  readonly unlisted: boolean;
  /**
   * Nothing but the diagram interchange changed (shapes moved, edges re-routed): no flow node, lane,
   * pool, sequence flow or message flow drawn, deleted, renamed, retyped, moved or reconnected, and
   * nothing `unlisted`. The drawing still differs.
   */
  readonly layoutOnly: boolean;
}

/** The diagram changes from the loaded `.bpmn` to the drawing (`diffBpmn`, matched by id). */
export function diagramChanges(before: BpmnDocument, after: BpmnDocument): DiagramChanges {
  const diff: BpmnDiff = diffBpmn(before, after);
  const nodes = new Map(after.flowNodes.map((node) => [node.id, node]));
  const inDrawing = (changes: readonly { readonly id: string }[]) =>
    changes
      .map((change) => nodes.get(change.id))
      .filter((node): node is BpmnFlowNode => node !== undefined);
  const pools = poolChanges(before, after);
  const added = [...diff.flowNodes.added, ...diff.lanes.added, ...pools.added];
  const removed = [...diff.flowNodes.removed, ...diff.lanes.removed, ...pools.removed];
  const retyped = inDrawing(diff.flowNodes.retyped);
  const moved = inDrawing(diff.flowNodes.moved);
  const renamed = [...diff.flowNodes.renamed, ...diff.lanes.renamed, ...pools.renamed];
  const flows = changedFlows(diff, before, after);
  const messageFlows = changedMessageFlows(diff, before, after);
  const unlisted =
    changedAttributes(before.flowNodes, after.flowNodes, ["attachedTo", "process", "subProcess"]) ||
    changedAttributes(before.sequenceFlows, after.sequenceFlows, ["name", "subProcess"]) ||
    changedAttributes(before.messageFlows, after.messageFlows, ["name"]);
  const listed =
    added.length +
    removed.length +
    renamed.length +
    retyped.length +
    moved.length +
    flows.length +
    messageFlows.length;
  return {
    added,
    removed,
    renamed,
    retyped,
    moved,
    flows,
    messageFlows,
    unlisted,
    layoutOnly: listed === 0 && !unlisted,
  };
}

/** The pools (participants) drawn, deleted and renamed, matched by id and sorted by it. */
function poolChanges(
  before: BpmnDocument,
  after: BpmnDocument,
): {
  readonly added: readonly BpmnParticipant[];
  readonly removed: readonly BpmnParticipant[];
  readonly renamed: readonly BpmnRename[];
} {
  const byId = (pools: readonly BpmnParticipant[]) =>
    new Map(
      [...pools]
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map((pool) => [pool.id, pool]),
    );
  const old = byId(before.participants);
  const next = byId(after.participants);
  const renamed: BpmnRename[] = [];
  for (const [id, pool] of next) {
    const previous = old.get(id);
    if (previous === undefined || previous.name === pool.name) continue;
    renamed.push({
      id,
      ...(previous.name === undefined ? {} : { before: previous.name }),
      ...(pool.name === undefined ? {} : { after: pool.name }),
    });
  }
  return {
    added: [...next.values()].filter((pool) => !old.has(pool.id)),
    removed: [...old.values()].filter((pool) => !next.has(pool.id)),
    renamed,
  };
}

/** Whether an item kept on both sides (by id) differs in one of `keys`. */
function changedAttributes<T extends { readonly id: string }>(
  before: readonly T[],
  after: readonly T[],
  keys: readonly (keyof T)[],
): boolean {
  const old = new Map(before.map((item) => [item.id, item]));
  return after.some((item) => {
    const previous = old.get(item.id);
    return previous !== undefined && keys.some((key) => previous[key] !== item[key]);
  });
}

/** The save bar's count (ProcessEdit designs: "4 ungespeicherte Änderungen") and its chips. */
export interface UnsavedCounts {
  readonly tasksAdded: number;
  readonly tasksRemoved: number;
  readonly tasksRenamed: number;
  /**
   * Tasks with another BPMN type (a task made a user task through the replace menu, also a task
   * made a gateway): "1 Typ geändert", after "umbenannt", as the save dialog and the review order
   * it.
   */
  readonly tasksRetyped: number;
  readonly links: number;
  readonly total: number;
}

/**
 * Counts per kind of unsaved change: tasks drawn, deleted, renamed and retyped (`diffBpmn` of the
 * loaded `.bpmn` and the drawing; a retyped flow node counts when it is a task before or after;
 * other flow nodes, lanes and the layout are not counted) and the steps whose links changed and the
 * lanes whose performer changed (`changedLinks`).
 */
export function unsavedCounts(
  before: BpmnDocument | undefined,
  after: BpmnDocument | undefined,
  changedLinks: number,
): UnsavedCounts {
  let tasksAdded = 0;
  let tasksRemoved = 0;
  let tasksRenamed = 0;
  let tasksRetyped = 0;
  if (before !== undefined && after !== undefined && before !== after) {
    const diff = diffBpmn(before, after);
    const tasks = new Set(after.flowNodes.filter((node) => node.task).map((node) => node.id));
    const wereTasks = new Set(before.flowNodes.filter((node) => node.task).map((node) => node.id));
    tasksAdded = diff.flowNodes.added.filter((node) => node.task).length;
    tasksRemoved = diff.flowNodes.removed.filter((node) => node.task).length;
    tasksRenamed = diff.flowNodes.renamed.filter((rename) => tasks.has(rename.id)).length;
    tasksRetyped = diff.flowNodes.retyped.filter(
      (retype) => tasks.has(retype.id) || wereTasks.has(retype.id),
    ).length;
  }
  return {
    tasksAdded,
    tasksRemoved,
    tasksRenamed,
    tasksRetyped,
    links: changedLinks,
    total: tasksAdded + tasksRemoved + tasksRenamed + tasksRetyped + changedLinks,
  };
}

/** One step whose links the save changes (VERKNÜPFUNGEN): as loaded and as saved. */
export interface LinkChange {
  readonly id: string;
  /** Absent: a new step. */
  readonly before?: ProcessStep;
  readonly after: ProcessStep;
}

/** What a step's links are, for comparing (no provenance, no name). */
function linksOf(step: ProcessStep): string {
  const { system, reads, writes, via, performer, manual } = step;
  return JSON.stringify({ system, reads, writes, via, performer, manual });
}

/**
 * The steps whose links differ between the loaded and the saved process, in the saved process's
 * order; removed steps (the orphans) are listed apart, under VERKNÜPFUNGEN, DIE ENTFERNT WERDEN.
 */
export function linkChanges(before: Process | undefined, after: Process | undefined): LinkChange[] {
  if (after === undefined) return [];
  const old = new Map((before?.steps ?? []).map((step) => [step.id, step]));
  const changes: LinkChange[] = [];
  for (const step of after.steps) {
    const previous = old.get(step.id);
    if (previous === undefined) {
      if (isLinked(step)) changes.push({ id: step.id, after: step });
    } else if (linksOf(previous) !== linksOf(step)) {
      changes.push({ id: step.id, before: previous, after: step });
    }
  }
  return changes;
}

/** True when the step links anything: a system, "ohne IT", data, interfaces or a role. */
export function isLinked(step: ProcessStep): boolean {
  return (
    step.system !== undefined ||
    step.manual ||
    step.reads.length > 0 ||
    step.writes.length > 0 ||
    step.via.length > 0 ||
    step.performer !== undefined
  );
}

/** One lane whose performer the save changes (VERKNÜPFUNGEN): as loaded and as saved. */
export interface LaneChange {
  readonly id: string;
  /** Absent: no performer. */
  readonly before?: PerformerKey;
  readonly after?: PerformerKey;
}

/**
 * The lanes whose performer ("Wer arbeitet hier?") differs between the loaded and the saved
 * process, in the saved process's order, then the lanes the save drops; an orphaned lane's mapping
 * is listed apart, under VERKNÜPFUNGEN, DIE ENTFERNT WERDEN.
 */
export function laneChanges(before: Process | undefined, after: Process | undefined): LaneChange[] {
  if (after === undefined) return [];
  const old = new Map((before?.lanes ?? []).map((lane) => [lane.id, lane.performer]));
  const now = new Map(after.lanes.map((lane) => [lane.id, lane.performer]));
  const ids = [...now.keys(), ...[...old.keys()].filter((id) => !now.has(id))];
  return ids.flatMap((id): LaneChange[] => {
    const previous = old.get(id);
    const next = now.get(id);
    if (previous === next) return [];
    return [
      {
        id,
        ...(previous === undefined ? {} : { before: previous }),
        ...(next === undefined ? {} : { after: next }),
      },
    ];
  });
}
