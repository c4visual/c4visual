// Process hand-offs (spec §13 and §14 step 9, spec 1.3, ADR-0043): each process's place on the
// value streams, its follow-ups, predecessors and declined processes, and the hand-off hints the
// data flows suggest. Pure and deterministic: every list is in written or key order.

import type { DataKey, ProcessKey, StageKey, ValueStreamKey } from "../keys";
import { compareElementKeys } from "../keys";
import { type CompanyModel, elementsOfKind } from "../model";
import { activeProcesses, isArchivedProcess } from "../portfolio";
import type { Process } from "../types/process";
import type { Stage, ValueStream } from "../types/value-stream";
import { type ProcessCaller, processCallers } from "./process-calls";

/** At most this many hints per process, the first by the follow-up's key (spec §13). */
export const MAX_HAND_OFF_HINTS = 64;

/** A process's place on one value stream: the first `stage` of that stream (C4V-VS-002). */
export interface ProcessPlace {
  readonly valueStream: ValueStreamKey;
  readonly stage: StageKey;
  /** The stage's position in its value stream (0 first). */
  readonly order: number;
}

/**
 * A hand-off hint (C4V-VS-004): `process` reads transaction data the handing process writes, and
 * neither `triggers` nor `notTriggers` says whether it follows, and no step of either calls the
 * other (`calls`, spec 1.5, ADR-0048 §4).
 */
export interface HandOffHint {
  readonly process: ProcessKey;
  /** The transaction data the handing process writes and `process` reads, sorted by key. */
  readonly data: readonly DataKey[];
}

/** What spec §14 step 9 derives for one process. */
export interface ProcessHandOffs {
  /** One place per value stream, in the value streams' order (`valueStreamsInOrder`). */
  readonly places: readonly ProcessPlace[];
  /** `triggers` in written order, each once, without itself; only processes that exist. */
  readonly followUps: readonly ProcessKey[];
  /** Every process whose follow-ups name this one, by key. */
  readonly predecessors: readonly ProcessKey[];
  /** `notTriggers` in written order, each once, without itself and its follow-ups. */
  readonly declined: readonly ProcessKey[];
  /** The hand-off hints, by the follow-up's key, at most `MAX_HAND_OFF_HINTS`. */
  readonly hints: readonly HandOffHint[];
}

/** A value stream with its stages in their order (the written order, `Stage.order`). */
export interface OrderedValueStream {
  readonly valueStream: ValueStream;
  readonly stages: readonly Stage[];
}

/** Global hints whose reader is at the same or a later stage on this particular stream. */
export function handOffHintsOnStream(
  handOffs: Readonly<Record<ProcessKey, ProcessHandOffs>>,
  process: ProcessKey,
  stream: ValueStreamKey,
): readonly HandOffHint[] {
  const own = handOffs[process];
  const place = own?.places.find((entry) => entry.valueStream === stream);
  if (!own || !place) return [];
  return own.hints.filter((hint) => followsPlace(place, handOffs[hint.process]?.places ?? []));
}

/**
 * The value streams in their order: by file path, then position (ADR-0043 §1, the first is the one
 * a view shows first), each with its stages by `order`.
 */
export function valueStreamsInOrder(model: CompanyModel): readonly OrderedValueStream[] {
  const stages = elementsOfKind(model, "stage");
  return [...elementsOfKind(model, "valueStream")]
    .sort((a, b) => compareSourceOrder(a, b) || compareElementKeys(a.key, b.key))
    .map((valueStream) => ({
      valueStream,
      stages: stages
        .filter((stage) => stage.parent === valueStream.key)
        .sort((a, b) => a.order - b.order || compareElementKeys(a.key, b.key)),
    }));
}

/**
 * True for a process without a place of its own that a process with a place calls (`calls`, spec
 * 1.5, ADR-0048 §4): it has its place through its caller, whichever value stream that is on.
 * C4V-VS-006 stays silent for it, and the maturity score leaves it out of `coreProcessesPlaced`.
 * Direct calls only.
 */
export function placedThroughCaller(
  handOffs: Readonly<Record<ProcessKey, ProcessHandOffs>>,
  callers: Readonly<Record<ProcessKey, readonly ProcessCaller[]>>,
  process: ProcessKey,
): boolean {
  if ((handOffs[process]?.places.length ?? 0) > 0) return false;
  return (callers[process] ?? []).some(
    (caller) => (handOffs[caller.process]?.places.length ?? 0) > 0,
  );
}

/** A process the hints consider core: `category core` or no category (ADR-0043, further decisions). */
export function isCoreProcess(process: Process): boolean {
  return process.category === undefined || process.category === "core";
}

/** Per model: the rules, the maturity score, the pages and the MCP tools ask for the same one. */
const HAND_OFFS = new WeakMap<CompanyModel, Readonly<Record<ProcessKey, ProcessHandOffs>>>();

/**
 * The hand-offs of every process, by process key (inserted in key order), derived once per model
 * object (models are never changed) and shared by its callers. Follow-ups and declines
 * name existing processes only; a dangling key (a REF error) relates nothing. An archived process
 * (`isArchivedProcess`) relates nothing either: it is placed on no stage and is no follow-up,
 * predecessor, decline or hint of another process; its own entry is empty.
 */
export function processHandOffs(
  model: CompanyModel,
): Readonly<Record<ProcessKey, ProcessHandOffs>> {
  let handOffs = HAND_OFFS.get(model);
  if (handOffs === undefined) {
    handOffs = deriveHandOffs(model);
    HAND_OFFS.set(model, handOffs);
  }
  return handOffs;
}

function deriveHandOffs(model: CompanyModel): Readonly<Record<ProcessKey, ProcessHandOffs>> {
  const processes = activeProcesses(model);
  const exists = new Set<string>(processes.map((process) => process.key));
  const streamOrder = new Map<string, number>(
    valueStreamsInOrder(model).map(({ valueStream }, index) => [valueStream.key, index]),
  );

  const followUps = new Map<ProcessKey, ProcessKey[]>();
  const declined = new Map<ProcessKey, ProcessKey[]>();
  const places = new Map<ProcessKey, ProcessPlace[]>();
  const predecessors = new Map<ProcessKey, ProcessKey[]>();
  for (const process of processes) {
    const follows = unique(process.triggers).filter(
      (key) => key !== process.key && exists.has(key),
    );
    followUps.set(process.key, follows);
    declined.set(
      process.key,
      unique(process.notTriggers).filter(
        (key) => key !== process.key && exists.has(key) && !follows.includes(key),
      ),
    );
    places.set(process.key, placesOf(model, process, streamOrder));
    for (const next of follows) {
      const list = predecessors.get(next) ?? [];
      list.push(process.key);
      predecessors.set(next, list);
    }
  }

  const leadsTo = reachability(followUps);
  const hints = handOffHints(model, processes, places, leadsTo, declined, linkedByCall(model));
  const result: Record<ProcessKey, ProcessHandOffs> = {};
  for (const process of elementsOfKind(model, "process")) {
    if (isArchivedProcess(model, process)) {
      result[process.key] = {
        places: [],
        followUps: [],
        predecessors: [],
        declined: [],
        hints: [],
      };
      continue;
    }
    result[process.key] = {
      places: places.get(process.key) ?? [],
      followUps: followUps.get(process.key) ?? [],
      predecessors: [...(predecessors.get(process.key) ?? [])].sort(compareElementKeys),
      declined: declined.get(process.key) ?? [],
      hints: hints.get(process.key) ?? [],
    };
  }
  return result;
}

/** The first stage per value stream, in the value streams' order; unknown stages place nothing. */
function placesOf(
  model: CompanyModel,
  process: Process,
  streamOrder: ReadonlyMap<string, number>,
): ProcessPlace[] {
  const byStream = new Map<ValueStreamKey, ProcessPlace>();
  for (const key of process.stages) {
    const stage = model.elements[key];
    if (stage === undefined || byStream.has(stage.parent)) continue;
    byStream.set(stage.parent, { valueStream: stage.parent, stage: stage.key, order: stage.order });
  }
  return [...byStream.values()].sort(
    (a, b) =>
      (streamOrder.get(a.valueStream) ?? 0) - (streamOrder.get(b.valueStream) ?? 0) ||
      compareElementKeys(a.valueStream, b.valueStream),
  );
}

/**
 * Whether one process leads to another along follow-ups. What a process reaches is walked when a
 * hint first asks for it, once per process.
 */
function reachability(
  followUps: ReadonlyMap<ProcessKey, readonly ProcessKey[]>,
): (from: ProcessKey, to: ProcessKey) => boolean {
  const reach = new Map<ProcessKey, ReadonlySet<ProcessKey>>();
  const reachOf = (process: ProcessKey): ReadonlySet<ProcessKey> => {
    const known = reach.get(process);
    if (known !== undefined) return known;
    const seen = new Set<ProcessKey>();
    const queue = [...(followUps.get(process) ?? [])];
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(...(followUps.get(next) ?? []));
    }
    reach.set(process, seen);
    return seen;
  };
  return (from, to) => reachOf(from).has(to);
}

/** For each process, the processes a step of it calls and those with a step that calls it. */
function linkedByCall(model: CompanyModel): ReadonlyMap<ProcessKey, ReadonlySet<ProcessKey>> {
  const linked = new Map<ProcessKey, Set<ProcessKey>>();
  const link = (from: ProcessKey, to: ProcessKey) => {
    const set = linked.get(from) ?? new Set<ProcessKey>();
    set.add(to);
    linked.set(from, set);
  };
  for (const [called, callers] of Object.entries(processCallers(model))) {
    for (const caller of callers) {
      link(caller.process, called as ProcessKey);
      link(called as ProcessKey, caller.process);
    }
  }
  return linked;
}

/** The hints of spec §13, by handing process. */
function handOffHints(
  model: CompanyModel,
  processes: readonly Process[],
  places: ReadonlyMap<ProcessKey, readonly ProcessPlace[]>,
  leadsTo: (from: ProcessKey, to: ProcessKey) => boolean,
  declined: ReadonlyMap<ProcessKey, readonly ProcessKey[]>,
  linked: ReadonlyMap<ProcessKey, ReadonlySet<ProcessKey>>,
): ReadonlyMap<ProcessKey, HandOffHint[]> {
  const transactionData = new Set<string>(
    elementsOfKind(model, "transactionData").map((data) => data.key),
  );
  const lines = linesByHeader(model);
  const candidates = processes.filter(
    (process) => isCoreProcess(process) && (places.get(process.key) ?? []).length > 0,
  );
  // Readers of each transaction data, among the candidates.
  const readers = new Map<DataKey, Process[]>();
  for (const process of candidates) {
    for (const data of new Set(process.steps.flatMap((step) => step.reads))) {
      if (!transactionData.has(data)) continue;
      const list = readers.get(data) ?? [];
      list.push(process);
      readers.set(data, list);
    }
  }
  const hints = new Map<ProcessKey, HandOffHint[]>();
  for (const handing of candidates) {
    const written = writtenData(handing, transactionData, lines);
    const found = new Map<ProcessKey, Set<DataKey>>();
    for (const data of written) {
      for (const reader of readers.get(data) ?? []) {
        if (reader.key === handing.key || !follows(handing, reader, places)) continue;
        if (declined.get(handing.key)?.includes(reader.key)) continue;
        // A direct call either way explains the data flow (spec 1.5); it is no follow-up.
        if (linked.get(handing.key)?.has(reader.key)) continue;
        if (leadsTo(handing.key, reader.key) || leadsTo(reader.key, handing.key)) continue;
        const set = found.get(reader.key) ?? new Set<DataKey>();
        set.add(data);
        found.set(reader.key, set);
      }
    }
    const list = [...found]
      .sort(([a], [b]) => compareElementKeys(a, b))
      .slice(0, MAX_HAND_OFF_HINTS)
      .map(([process, data]) => ({ process, data: [...data].sort(compareElementKeys) }));
    if (list.length > 0) hints.set(handing.key, list);
  }
  return hints;
}

/** True when `reader` sits on a value stream of `handing` at a stage not before `handing`'s. */
function follows(
  handing: Process,
  reader: Process,
  places: ReadonlyMap<ProcessKey, readonly ProcessPlace[]>,
): boolean {
  const readerPlaces = places.get(reader.key) ?? [];
  return (places.get(handing.key) ?? []).some((place) => followsPlace(place, readerPlaces));
}

function followsPlace(place: ProcessPlace, readerPlaces: readonly ProcessPlace[]): boolean {
  return readerPlaces.some(
    (other) => other.valueStream === place.valueStream && other.order >= place.order,
  );
}

/** The transaction data a process's steps write, a header's lines included (spec §14). */
function writtenData(
  process: Process,
  transactionData: ReadonlySet<string>,
  lines: ReadonlyMap<DataKey, readonly DataKey[]>,
): ReadonlySet<DataKey> {
  const written = new Set<DataKey>();
  const queue = process.steps
    .flatMap((step) => step.writes)
    .filter((data) => transactionData.has(data));
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (written.has(next)) continue;
    written.add(next);
    queue.push(...(lines.get(next) ?? []));
  }
  return written;
}

/** The lines of each header (`partOf`), by header key. */
function linesByHeader(model: CompanyModel): ReadonlyMap<DataKey, readonly DataKey[]> {
  const lines = new Map<DataKey, DataKey[]>();
  for (const data of elementsOfKind(model, "transactionData")) {
    if (data.partOf === undefined) continue;
    const list = lines.get(data.partOf) ?? [];
    list.push(data.key);
    lines.set(data.partOf, list);
  }
  return lines;
}

/** Each key once, in first-written order. */
function unique<K extends string>(keys: readonly K[]): K[] {
  return [...new Set(keys)];
}

/** File path, then the declaration's start: the written order across files. */
function compareSourceOrder(a: ValueStream, b: ValueStream): number {
  const file =
    a.provenance.file < b.provenance.file ? -1 : a.provenance.file > b.provenance.file ? 1 : 0;
  if (file !== 0) return file;
  const x = a.provenance.range.start;
  const y = b.provenance.range.start;
  return x.line - y.line || x.character - y.character;
}
