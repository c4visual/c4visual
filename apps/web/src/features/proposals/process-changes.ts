/**
 * "Änderungen im Ablauf" on the review page of a proposal (ProcessReview design,
 * web-proposal-review-bpmn), pure: which processes with a BPMN diagram the compared change touches
 * (`reviewedProcesses`), and what changed in one of them (`processChanges`): tasks drawn, removed,
 * renamed, retyped and moved from `diffBpmn` of both `.bpmn` sides, lanes renamed and removed, the
 * sequence flows and other elements (events, gateways, new lanes) that changed (each by name),
 * and the tasks whose step links and the lanes whose role changed from the review's semantic
 * model diff (`ProposalReview.diff`, the model's `diff`).
 * No React, no model names: the panel resolves keys and translates.
 */
import type { ProposalReview } from "@c4visual/api-contract";
import {
  type BpmnDiff,
  type BpmnDocument,
  type BpmnFlowNode,
  bpmnSemanticsEqual,
  bpmnUnlistedChanges,
  diffBpmn,
} from "@c4visual/bpmn";
import type { BpmnChangeKind } from "@c4visual/diagram-ui";
import type {
  ChangedElement,
  CompanyModel,
  DiffValue,
  FieldChange,
  ProcessKey,
} from "@c4visual/model";
import { type ChangedFlow, changedFlows, changedMessageFlows } from "../process-edit/diagram-names";
import { baseId } from "./proposal-review";

/** A process with a BPMN diagram that the compared change touches. */
export interface ReviewedProcess {
  readonly process: ProcessKey;
  /** The `.bpmn` (workspace path) on the "to" side. */
  readonly bpmnFile: string;
  /** An earlier process drawing under another path (ref comparison). */
  readonly beforeBpmnFile?: string;
  /**
   * What the compared change does to the `.bpmn`: `added` (no earlier diagram: every task is new),
   * `modified` (compare both sides), `unchanged` (only links changed: a link-only save writes only
   * the `.c4v`, ADR-0025).
   */
  readonly file: "added" | "modified" | "unchanged";
  /**
   * The process's entry in `review.diff.changed`; absent for a new process or a drawing change
   * only.
   */
  readonly changed?: ChangedElement;
}

/** The step fields that are links (system, "ohne IT", data, interfaces, role, process); the name is not. */
const LINK_FIELDS: ReadonlySet<string> = new Set([
  "calls",
  "manual",
  "performer",
  "reads",
  "system",
  "via",
  "writes",
]);

/** True when the change is about a step's links: a whole step, or one of its link fields. */
function isLinkChange(change: FieldChange): boolean {
  const [field, , part] = change.path;
  if (field !== "steps" || change.path.length < 2) return false;
  if (change.path.length === 2) return change.type === "value";
  return part !== undefined && LINK_FIELDS.has(part);
}

/**
 * True when the change is about a lane's role (`lane <id> { role … }`): a whole lane mapping, or
 * its `performer`.
 */
function isLaneChange(change: FieldChange): boolean {
  const [field, , part] = change.path;
  if (field !== "lanes" || change.path.length < 2) return false;
  if (change.path.length === 2) return change.type === "value";
  return part === "performer";
}

function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The processes of the "to" side's model with a BPMN diagram whose `.bpmn` the compared change adds
 * or modifies, or whose step links or lane roles it changes, sorted by the `.bpmn` path, then key.
 * A deleted `.bpmn` has no diagram to draw; Änderungen am Modell lists the process.
 */
export function reviewedProcesses(
  review: Pick<ProposalReview, "files" | "diff">,
  model: CompanyModel,
): ReviewedProcess[] {
  const files = new Map(review.files.map((file) => [file.path, file.change]));
  const changed = new Map(review.diff.changed.map((entry) => [entry.key, entry]));
  const result: ReviewedProcess[] = [];
  for (const element of Object.values(model.elements)) {
    if (element?.kind !== "process" || element.bpmnFile === undefined) continue;
    const change = files.get(element.bpmnFile);
    const entry = changed.get(element.key);
    const links =
      entry?.fields.some((field) => isLinkChange(field) || isLaneChange(field)) ?? false;
    const file =
      change === "added"
        ? "added"
        : change === "modified"
          ? "modified"
          : links
            ? "unchanged"
            : null;
    if (file === null) continue;
    result.push({
      process: element.key,
      bpmnFile: element.bpmnFile,
      file,
      ...(entry === undefined ? {} : { changed: entry }),
    });
  }
  return result.sort(
    (a, b) => comparePaths(a.bpmnFile, b.bpmnFile) || comparePaths(a.process, b.process),
  );
}

/**
 * What a step links, for "verknüpft mit …" and "Verknüpfung mit … entfernt". Keys, not names.
 */
export type LinkWord =
  | { readonly kind: "system"; readonly key: string }
  | { readonly kind: "manual" }
  | { readonly kind: "reads" | "writes" | "via"; readonly keys: readonly string[] }
  | { readonly kind: "role"; readonly key: string }
  /** The process that describes the step (`calls`, ADR-0048). */
  | { readonly kind: "calls"; readonly key: string };

/** How a kept task's links changed ("liest jetzt auch Kundenstamm"). Keys, not names. */
export type ChangeWord =
  | { readonly kind: "systemNow"; readonly key: string }
  | { readonly kind: "systemNone" }
  | { readonly kind: "manualNow" }
  | {
      readonly kind:
        | "readsAdded"
        | "readsRemoved"
        | "writesAdded"
        | "writesRemoved"
        | "viaAdded"
        | "viaRemoved";
      readonly keys: readonly string[];
    }
  | { readonly kind: "roleNow"; readonly key: string }
  | { readonly kind: "roleNone" }
  | { readonly kind: "callsNow"; readonly key: string }
  | { readonly kind: "callsNone" }
  /** A step for the task is new: what it links. */
  | { readonly kind: "linked"; readonly links: readonly LinkWord[] }
  /** The task's step is gone: it is no longer linked. */
  | { readonly kind: "unlinked" };

/**
 * A lane as the lines name it: its BPMN id, and its name when it has one. The id is only for Expert
 * mode; the other modes call an unnamed lane "Unbenannte Lane" (`bpmn.unnamedKind.lane`).
 */
export interface LaneRef {
  readonly id: string;
  readonly name?: string;
}

/** A task of the "from" side that the "to" side no longer has. */
export interface RemovedTask {
  readonly id: string;
  readonly name?: string;
  /** Its lane on the "from" side. */
  readonly lane?: LaneRef;
  /** What its removed step linked; empty when it had no step or the step stays. */
  readonly links: readonly LinkWord[];
}

/** A renamed task or lane. A side without a name has no `before` or `after`. */
export interface RenamedItem {
  readonly id: string;
  readonly lane: boolean;
  readonly before?: string;
  readonly after?: string;
}

/** A task in another lane; the lanes absent outside every lane. */
export interface MovedTask {
  readonly id: string;
  readonly name?: string;
  readonly before?: LaneRef;
  readonly after?: LaneRef;
}

/** A task of both sides whose step links changed. */
export interface RelinkedTask {
  readonly id: string;
  readonly name?: string;
  readonly words: readonly ChangeWord[];
}

/**
 * A lane whose role ("Wer arbeitet hier?", `lane <id> { role … }`) changed, as the save
 * dialog lists it under VERKNÜPFUNGEN.
 */
export interface RelinkedLane {
  readonly id: string;
  /** As on the "to" side, else the "from" side; absent for an unnamed lane. */
  readonly name?: string;
  /** The performer key now (a role, an actor or a department); absent: no role any more. */
  readonly performer?: string;
}

/**
 * How an element that is no task changed, in the chips' order: drawn or removed, renamed (with
 * the name before, absent when it had none), retyped (BPMN types), moved (the lanes, absent outside
 * every lane).
 */
export type OtherChange =
  | { readonly kind: "added" | "removed" }
  | { readonly kind: "renamed"; readonly before?: string }
  | { readonly kind: "retyped"; readonly before: string; readonly after: string }
  | { readonly kind: "moved"; readonly before?: LaneRef; readonly after?: LaneRef };

/**
 * A flow node that is no task on either side (an event, a gateway) or a new lane, with its changes:
 * "Ende (Endereignis → Zwischenereignis)", "Lane Versand (neu)".
 */
export interface ChangedOther {
  readonly id: string;
  readonly lane: boolean;
  /** As on the "to" side; for a removed node as on the "from" side. */
  readonly name?: string;
  /** The BPMN type of a flow node, as `name`; absent for a lane. */
  readonly type?: string;
  readonly changes: readonly OtherChange[];
}

/** What the compared change did to one process's diagram and links. Lists sorted by BPMN id. */
export interface ProcessChanges {
  /** The change kinds per BPMN id of the "to" diagram, for `BpmnView changes`. */
  readonly elements: Readonly<Record<string, readonly BpmnChangeKind[]>>;
  readonly added: readonly string[];
  readonly removed: readonly RemovedTask[];
  /** Lanes the "to" side no longer has. */
  readonly removedLanes: readonly LaneRef[];
  /** Tasks first, then lanes. */
  readonly renamed: readonly RenamedItem[];
  /**
   * Ids of the kept tasks with another BPMN type (a task made a user task); a task on either side
   * counts. Only the chip shows it ("Typ geändert"), no line under the diagram.
   */
  readonly retyped: readonly string[];
  readonly moved: readonly MovedTask[];
  readonly relinked: readonly RelinkedTask[];
  /**
   * Lanes of both diagrams whose role changed, by id; a lane the "to" diagram no
   * longer has is under `removedLanes` instead, a new lane only "neu" (`others`). Not marked on the
   * diagram; "Neu verknüpft:" lists them after the tasks.
   */
  readonly relinkedLanes: readonly RelinkedLane[];
  /**
   * Sequence flows drawn, deleted or reconnected to another source or target (the steps run in
   * another order), with their ends; none without an earlier diagram. A
   * flow only re-routed (its waypoints) is none. A sentence under the diagram names them, no chip.
   */
  readonly flows: readonly ChangedFlow[];
  /**
   * Message flows between pools drawn, deleted or reconnected, with their ends (a flow node
   * or a pool); none without an earlier diagram. They are reachability edges (spec §13), so
   * handovers and findings can change with them. A sentence under the diagram names them, no chip.
   */
  readonly messageFlows: readonly ChangedFlow[];
  /**
   * Flow nodes that are no task on either side (events, gateways) drawn, removed, renamed, retyped
   * or moved (by id), then lanes drawn (by id): no chip or group lists them, a sentence under the
   * diagram names them; none without an earlier diagram.
   */
  readonly others: readonly ChangedOther[];
  /**
   * What the lists leave out changed, as in the save dialog (`bpmnUnlistedChanges`: a link event's
   * link, a flow's label, a boundary event's activity, sub-process membership), or the file means
   * something else no list names (`bpmnSemanticsEqual`): one neutral sentence (#436).
   */
  readonly unlisted: boolean;
  /**
   * The `.bpmn` differs, but in nothing but the diagram interchange (shapes moved, edges
   * re-routed): it means the same process (`bpmnSemanticsEqual`), and no step link or lane role
   * changed.
   */
  readonly layoutOnly: boolean;
}

/**
 * The changes of one process between the "from" diagram (`before`; `undefined` when there was none,
 * so every task is new) and the "to" diagram (`after`), with the link changes of its diff entry.
 * Tasks are what `@c4visual/bpmn` counts as tasks (`BpmnFlowNode.task`); an id change is a removal
 * plus an addition (`diffBpmn`). A new task gets only "neu", whatever its links; a kept task can be
 * renamed, retyped, moved and relinked at once. `fileChanged` is false for a link-only change.
 */
export function processChanges(
  before: BpmnDocument | undefined,
  after: BpmnDocument,
  changed: ChangedElement | undefined,
  fileChanged: boolean,
): ProcessChanges {
  const diff = diffBpmn(before ?? EMPTY_DOCUMENT, after);
  const afterNodes = new Map(after.flowNodes.map((node) => [node.id, node]));
  const beforeNodes = new Map((before ?? EMPTY_DOCUMENT).flowNodes.map((node) => [node.id, node]));
  const isTask = (id: string) => afterNodes.get(id)?.task === true;
  const beforeLanes = laneNames(before ?? EMPTY_DOCUMENT);
  const afterLanes = laneNames(after);

  const added = diff.flowNodes.added.filter((node) => node.task).map((node) => node.id);
  const addedSet = new Set(added);
  const removedNodes = diff.flowNodes.removed.filter((node) => node.task);
  const removedIds = new Set(removedNodes.map((node) => node.id));
  const steps = stepChanges(changed);

  const removed = removedNodes.map((node): RemovedTask => {
    const lane = node.lane === undefined ? undefined : beforeLanes.get(node.lane);
    const step = steps.get(node.id);
    const links = step?.removed === undefined ? [] : linkWords(step.removed);
    return { id: node.id, ...nameOf(node), ...(lane === undefined ? {} : { lane }), links };
  });
  const renamed: RenamedItem[] = [
    ...diff.flowNodes.renamed
      .filter((rename) => isTask(rename.id))
      .map((rename) => ({ ...rename, lane: false })),
    ...diff.lanes.renamed.map((rename) => ({ ...rename, lane: true })),
  ];
  // A task made a gateway or an event (or back) keeps its id and its step: still marked.
  const retyped = diff.flowNodes.retyped
    .filter((retype) => isTask(retype.id) || beforeNodes.get(retype.id)?.task === true)
    .map((retype) => retype.id);
  const moved = diff.flowNodes.moved
    .filter((move) => isTask(move.id))
    .map((move): MovedTask => {
      const node = afterNodes.get(move.id);
      const from = move.before === undefined ? undefined : beforeLanes.get(move.before);
      const to = move.after === undefined ? undefined : afterLanes.get(move.after);
      return {
        id: move.id,
        ...(node === undefined ? {} : nameOf(node)),
        ...(from === undefined ? {} : { before: from }),
        ...(to === undefined ? {} : { after: to }),
      };
    });
  const relinked: RelinkedTask[] = [];
  for (const [id, step] of [...steps].sort(([a], [b]) => comparePaths(a, b))) {
    const node = afterNodes.get(id);
    if (node === undefined || addedSet.has(id) || removedIds.has(id)) continue;
    const words = changeWords(step);
    if (words.length > 0) relinked.push({ id, ...nameOf(node), words });
  }

  const elements: Record<string, BpmnChangeKind[]> = {};
  const mark = (id: string, kind: BpmnChangeKind) => {
    elements[id] = [...(elements[id] ?? []), kind];
  };
  for (const id of added) mark(id, "added");
  for (const item of renamed) if (!item.lane) mark(item.id, "renamed");
  for (const id of retyped) mark(id, "retyped");
  for (const item of moved) mark(item.id, "moved");
  for (const item of relinked) mark(item.id, "relinked");

  const removedLanes = diff.lanes.removed.map((lane) => ({
    id: lane.id,
    ...(lane.name === undefined ? {} : { name: lane.name }),
  }));
  const removedLaneIds = new Set(removedLanes.map((lane) => lane.id));
  // A new lane is only "neu", whatever its role, as a new task is (and without an earlier diagram
  // every lane is new).
  const addedLaneIds = new Set(diff.lanes.added.map((lane) => lane.id));
  const laneNamed = new Map(
    [...(before ?? EMPTY_DOCUMENT).lanes, ...after.lanes].map((lane) => [lane.id, lane.name]),
  );
  const relinkedLanes = [...laneRoleChanges(changed)]
    .filter(([id]) => !removedLaneIds.has(id) && !addedLaneIds.has(id))
    .sort(([a], [b]) => comparePaths(a, b))
    .map(([id, performer]): RelinkedLane => {
      const name = laneNamed.get(id);
      return {
        id,
        ...(name === undefined ? {} : { name }),
        ...(performer === undefined ? {} : { performer }),
      };
    });
  const flows = changedFlows(diff, before ?? EMPTY_DOCUMENT, after);
  const messageFlows = changedMessageFlows(diff, before ?? EMPTY_DOCUMENT, after);
  const others = otherChanges(diff, beforeNodes, afterNodes, beforeLanes, afterLanes);
  const nothingDrawn =
    diff.flowNodes.added.length === 0 &&
    diff.flowNodes.removed.length === 0 &&
    diff.flowNodes.renamed.length === 0 &&
    diff.flowNodes.retyped.length === 0 &&
    diff.flowNodes.moved.length === 0 &&
    diff.lanes.added.length === 0 &&
    diff.lanes.removed.length === 0 &&
    diff.lanes.renamed.length === 0 &&
    flows.length === 0 &&
    messageFlows.length === 0;
  // Without an earlier diagram every task is "neu": its flows and events are not counted again.
  const compared = before !== undefined;
  // The save dialog's test (#436): what no list names, and whether the file means the same.
  const sameMeaning = before !== undefined && bpmnSemanticsEqual(before, after);
  const unlisted =
    before !== undefined &&
    (bpmnUnlistedChanges(before, after) || (nothingDrawn && others.length === 0 && !sameMeaning));
  return {
    elements,
    added,
    removed,
    removedLanes,
    renamed,
    retyped,
    moved,
    relinked,
    relinkedLanes,
    flows: compared ? flows : [],
    messageFlows: compared ? messageFlows : [],
    others: compared ? others : [],
    unlisted,
    layoutOnly:
      fileChanged && compared && sameMeaning && relinked.length === 0 && relinkedLanes.length === 0,
  };
}

/**
 * The flow nodes that are no task on either side with their changes (by id), then the lanes drawn
 * (by id).
 */
function otherChanges(
  diff: BpmnDiff,
  beforeNodes: ReadonlyMap<string, BpmnFlowNode>,
  afterNodes: ReadonlyMap<string, BpmnFlowNode>,
  beforeLanes: ReadonlyMap<string, LaneRef>,
  afterLanes: ReadonlyMap<string, LaneRef>,
): ChangedOther[] {
  const changes = new Map<string, OtherChange[]>();
  const add = (id: string, change: OtherChange) => {
    if (afterNodes.get(id)?.task === true || beforeNodes.get(id)?.task === true) return;
    changes.set(id, [...(changes.get(id) ?? []), change]);
  };
  for (const node of diff.flowNodes.added) add(node.id, { kind: "added" });
  for (const node of diff.flowNodes.removed) add(node.id, { kind: "removed" });
  for (const rename of diff.flowNodes.renamed) {
    add(rename.id, {
      kind: "renamed",
      ...(rename.before === undefined ? {} : { before: rename.before }),
    });
  }
  for (const retype of diff.flowNodes.retyped) {
    add(retype.id, { kind: "retyped", before: retype.before, after: retype.after });
  }
  for (const move of diff.flowNodes.moved) {
    const from = move.before === undefined ? undefined : beforeLanes.get(move.before);
    const to = move.after === undefined ? undefined : afterLanes.get(move.after);
    add(move.id, {
      kind: "moved",
      ...(from === undefined ? {} : { before: from }),
      ...(to === undefined ? {} : { after: to }),
    });
  }
  const nodes = [...changes]
    .sort(([a], [b]) => comparePaths(a, b))
    .map(([id, list]): ChangedOther => {
      const node = afterNodes.get(id) ?? beforeNodes.get(id);
      return {
        id,
        lane: false,
        ...(node?.name === undefined ? {} : { name: node.name }),
        ...(node === undefined ? {} : { type: node.type }),
        changes: list,
      };
    });
  const lanes = diff.lanes.added.map(
    (lane): ChangedOther => ({
      id: lane.id,
      lane: true,
      ...(lane.name === undefined ? {} : { name: lane.name }),
      changes: [{ kind: "added" }],
    }),
  );
  return [...nodes, ...lanes];
}

const EMPTY_DOCUMENT: BpmnDocument = {
  processes: [],
  participants: [],
  lanes: [],
  flowNodes: [],
  sequenceFlows: [],
  messageFlows: [],
};

function nameOf(node: BpmnFlowNode): { readonly name?: string } {
  return node.name === undefined ? {} : { name: node.name };
}

/** The lanes by id, each with its name when it has one. */
function laneNames(document: BpmnDocument): Map<string, LaneRef> {
  return new Map(
    document.lanes.map((lane) => [
      lane.id,
      lane.name === undefined ? { id: lane.id } : { id: lane.id, name: lane.name },
    ]),
  );
}

/** The link changes of one step: a whole step added or removed, or its link fields. */
interface StepChange {
  readonly added?: DiffValue;
  readonly removed?: DiffValue;
  readonly fields: FieldChange[];
}

/** The link changes of the process's diff entry by step id (`#2` occurrences fold into the id). */
function stepChanges(changed: ChangedElement | undefined): Map<string, StepChange> {
  const steps = new Map<
    string,
    { added?: DiffValue; removed?: DiffValue; fields: FieldChange[] }
  >();
  for (const change of changed?.fields ?? []) {
    if (!isLinkChange(change)) continue;
    const id = baseId(change.path[1] as string);
    const step = steps.get(id) ?? { fields: [] };
    steps.set(id, step);
    if (change.path.length === 2 && change.type === "value") {
      if (change.after !== undefined && change.before === undefined) step.added = change.after;
      if (change.before !== undefined && change.after === undefined) step.removed = change.before;
    } else {
      step.fields.push(change);
    }
  }
  return steps;
}

/**
 * The lanes whose role the process's diff entry changes, by id (`#2` occurrences fold into the id),
 * each with its performer now (`undefined`: no role any more).
 */
function laneRoleChanges(changed: ChangedElement | undefined): Map<string, string | undefined> {
  const lanes = new Map<string, string | undefined>();
  for (const change of changed?.fields ?? []) {
    if (!isLaneChange(change) || change.type !== "value") continue;
    const id = baseId(change.path[1] as string);
    const after =
      change.path.length === 2 && isRecord(change.after) ? change.after.performer : change.after;
    lanes.set(id, typeof after === "string" ? after : undefined);
  }
  return lanes;
}

function isRecord(value: DiffValue | undefined): value is { readonly [key: string]: DiffValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function keysOf(value: DiffValue | undefined): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/** What a whole step (a diff value) links, in the save dialog's order. */
export function linkWords(step: DiffValue): LinkWord[] {
  if (!isRecord(step)) return [];
  const words: LinkWord[] = [];
  if (typeof step.system === "string") words.push({ kind: "system", key: step.system });
  else if (step.manual === true) words.push({ kind: "manual" });
  for (const kind of ["reads", "writes", "via"] as const) {
    const keys = keysOf(step[kind]);
    if (keys.length > 0) words.push({ kind, keys });
  }
  if (typeof step.performer === "string") words.push({ kind: "role", key: step.performer });
  if (typeof step.calls === "string") words.push({ kind: "calls", key: step.calls });
  return words;
}

const ITEM_WORDS = {
  reads: ["readsAdded", "readsRemoved"],
  writes: ["writesAdded", "writesRemoved"],
  via: ["viaAdded", "viaRemoved"],
} as const;

/** How a kept task's links changed, in the save dialog's order: system, data, interfaces, role, process. */
function changeWords(step: StepChange): ChangeWord[] {
  if (step.added !== undefined) {
    const links = linkWords(step.added);
    return links.length === 0 ? [] : [{ kind: "linked", links }];
  }
  if (step.removed !== undefined) {
    return linkWords(step.removed).length === 0 ? [] : [{ kind: "unlinked" }];
  }
  const field = (name: string) => step.fields.find((change) => change.path[2] === name);
  const words: ChangeWord[] = [];
  const system = field("system");
  const manual = field("manual");
  const manualNow = manual?.type === "value" && manual.after === true;
  if (system?.type === "value" && typeof system.after === "string") {
    words.push({ kind: "systemNow", key: system.after });
  } else if (manualNow) {
    words.push({ kind: "manualNow" });
  } else if (system !== undefined || manual !== undefined) {
    words.push({ kind: "systemNone" });
  }
  for (const name of ["reads", "writes", "via"] as const) {
    const change = field(name);
    if (change?.type !== "items") continue;
    const [more, fewer] = ITEM_WORDS[name];
    const plus = keysOf(change.added);
    const minus = keysOf(change.removed);
    if (plus.length > 0) words.push({ kind: more, keys: plus });
    if (minus.length > 0) words.push({ kind: fewer, keys: minus });
  }
  const performer = field("performer");
  if (performer?.type === "value") {
    words.push(
      typeof performer.after === "string"
        ? { kind: "roleNow", key: performer.after }
        : { kind: "roleNone" },
    );
  }
  const calls = field("calls");
  if (calls?.type === "value") {
    words.push(
      typeof calls.after === "string"
        ? { kind: "callsNow", key: calls.after }
        : { kind: "callsNone" },
    );
  }
  return words;
}

/**
 * The header chips' counts ("1 neu", "1 umbenannt", "1 Typ geändert", …), zeros left out, in the
 * design's order (the chips' order, then "entfernt").
 */
export function changeCounts(
  changes: ProcessChanges,
): readonly { readonly kind: BpmnChangeKind | "removed"; readonly count: number }[] {
  const counts = [
    { kind: "added", count: changes.added.length },
    { kind: "renamed", count: changes.renamed.length },
    { kind: "retyped", count: changes.retyped.length },
    { kind: "moved", count: changes.moved.length },
    { kind: "relinked", count: changes.relinked.length + changes.relinkedLanes.length },
    { kind: "removed", count: changes.removed.length + changes.removedLanes.length },
  ] as const;
  return counts.filter((entry) => entry.count > 0);
}
