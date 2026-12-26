/**
 * Process journey and Medienbruch ([spec §13](../../../../docs/reference/language-specification.md#13-processes-and-bpmn-linking)):
 * the steps of a process in step order (the drawn order; for BPMN, `stepOrder`), the systems they
 * run on and the data handed over between those systems, with the interfaces that carry it and a
 * Medienbruch marker. Feeds the process journey view and the rules C4V-PR-003 and C4V-PR-005.
 */

import {
  compareElementKeys,
  compareStrings,
  type DataKey,
  type InterfaceKey,
  type LandscapeKey,
  type ProcessKey,
} from "../keys";
import { type CompanyModel, elementsOfKind } from "../model";
import type { Provenance } from "../source";
import type { Interface } from "../types/interface";
import type { PerformerKey, Process, ProcessStep } from "../types/process";
import { systemOf } from "./system-of";

/**
 * The step order of a process's steps (the drawn order; for BPMN, `stepOrder`). For a process
 * with BPMN it comes from the BPMN sequence flows (spec §13, computed by `bpmn`); without it the
 * journey uses the written order.
 */
export interface StepSequence {
  /**
   * Step ids in step order (for BPMN: flow-node ids in traversal order). Ids without a step
   * (events, gateways, unmapped tasks) are skipped; an id given twice counts at its first place.
   */
  readonly order: readonly string[];
  /**
   * BPMN lane (or participant) id per flow-node id, from `flowNodeRef`. Gives the performer of a
   * step without its own `role` through the process's `lane` statements.
   */
  readonly lanes?: Readonly<Record<string, string>>;
  /**
   * The flow graph the handovers follow (spec §13 Reachability, ADR-0030), computed by `bpmn`
   * (`flowGraph`). Absent: every step reaches every later one, as in written order.
   */
  readonly flow?: StepFlow;
  /**
   * The drawn tasks (what the BPMN coverage counts) that no `step` declares, by flow-node id: their name in
   * the drawing, or an empty text. They are steps of the process as well (ADR-0049 §2): a document may
   * describe one. Absent when there is none.
   */
  readonly tasks?: Readonly<Record<string, string>>;
}

/**
 * The BPMN edges between flow nodes, for the reachability of spec §13 (ADR-0030). Depends on the
 * flows only, never on DI positions. Every record has its keys in flow-node id order.
 */
export interface StepFlow {
  /**
   * Per flow-node id, the flow nodes its edges lead to, sorted by id: the sequence flows (loop
   * flows included), an activity to its boundary events, a throwing link event to the catching
   * link events of the same link name in its process or sub-process, an expanded
   * sub-process to the nodes inside it, every node inside one to where the sub-process leads,
   * every node around an event sub-process to it, and the message flows between pools (an end on
   * a pool's border stands for every node of its process). Nodes without an edge have no entry.
   * A key that is no flow node (not in `pools`) is a connector: it stands for the edges from
   * everything that leads to it to everything it leads to, so a path passes through it; it never
   * writes or reads.
   */
  readonly successors: Readonly<Record<string, readonly string[]>>;
  /** The BPMN process (pool) of every flow node: which ids are flow nodes of the file. */
  readonly pools: Readonly<Record<string, string>>;
  /**
   * Flow nodes that no start event of their process reaches along the edges other than message
   * flows (fragments, a drawing without flows), sorted by id. As a reader such a node is reached by
   * every step before it.
   */
  readonly unreached: readonly string[];
}

/**
 * Whether step `from` reaches step `to` (flow-node ids, spec §13): a path of `successors` leads
 * from one to the other, also across pools along message flows. Also true when they are
 * the same node and when `to` is unreached or not in the flow at all.
 */
export interface StepReach {
  (from: string, to: string): boolean;
  /**
   * The reaching definitions of a read at `to` (ADR-0030 as amended on 2026-11-16): the
   * flow nodes `isWriter` accepts from which a path of `successors` leads to `to` without passing
   * another node it accepts, sorted by id. `to` itself counts when a loop leads back to it. Only
   * real paths, no fallback. Absent without a flow: every earlier step reaches (written order).
   */
  readonly lastWriters?: (to: string, isWriter: (id: string) => boolean) => readonly string[];
  /**
   * Whether `to` is a flow node that a start event of its process reaches, so `lastWriters` is
   * the whole answer for it. False for an unreached node or an id that is no flow node: as a
   * reader it keeps the step-order fallback.
   */
  readonly inFlow?: (to: string) => boolean;
}

/**
 * The reachability check over `flow`, memoized per reading node. Without a flow (written order, or
 * a BPMN process whose sequence carries none) every step reaches every other.
 */
export function flowReaches(flow: StepFlow | undefined): StepReach {
  if (flow === undefined) return everyStepReaches;
  const unreached = new Set(flow.unreached);
  const predecessors = new Map<string, string[]>();
  for (const [source, targets] of Object.entries(flow.successors)) {
    for (const target of targets) {
      const list = predecessors.get(target);
      if (list === undefined) predecessors.set(target, [source]);
      else list.push(source);
    }
  }
  const reaching = new Map<string, ReadonlySet<string>>();
  const ancestorsOf = (to: string): ReadonlySet<string> => {
    let ancestors = reaching.get(to);
    if (ancestors === undefined) {
      const found = new Set<string>();
      const queue = [to];
      for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
        for (const source of predecessors.get(id) ?? []) {
          if (!found.has(source)) {
            found.add(source);
            queue.push(source);
          }
        }
      }
      ancestors = found;
      reaching.set(to, ancestors);
    }
    return ancestors;
  };
  const reaches = (from: string, to: string): boolean => {
    if (from === to || unreached.has(to)) return true;
    if (!Object.hasOwn(flow.pools, to)) return true;
    return ancestorsOf(to).has(from);
  };
  // Backwards from `to`: a writer ends the walk on its path, every other node passes it on.
  const lastWriters = (to: string, isWriter: (id: string) => boolean): readonly string[] => {
    const found: string[] = [];
    const seen = new Set<string>();
    const queue = [...(predecessors.get(to) ?? [])];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (isWriter(id)) found.push(id);
      else queue.push(...(predecessors.get(id) ?? []));
    }
    return found.sort(compareStrings);
  };
  const inFlow = (to: string): boolean => Object.hasOwn(flow.pools, to) && !unreached.has(to);
  return Object.assign(reaches, { lastWriters, inFlow });
}

function everyStepReaches(): boolean {
  return true;
}

/** Step sequences by process key, for the rules that follow the step order (PR-003, PR-005). */
export type StepSequences = Readonly<Record<ProcessKey, StepSequence>>;

/**
 * What the process rules need beyond the model. Processes without a sequence are checked in
 * written order, which is also the fallback for a BPMN process whose order is unknown.
 */
export interface ProcessRuleContext {
  readonly stepSequences?: StepSequences;
}

/** A step of the journey: the `ProcessStep` with its system collapsed and its performer resolved. */
export interface JourneyStep {
  /** BPMN flow-node id, or the DSL id for a process without BPMN. */
  readonly id: string;
  readonly name?: string;
  /** The step's `system` as written: a system, module, container, component or asset. */
  readonly element?: LandscapeKey;
  /** `element` collapsed to its system (`systemOf`). Absent for steps without a system. */
  readonly system?: LandscapeKey;
  /** The step's `role`, else the performer of the BPMN lane it is in (see `StepSequence.lanes`). */
  readonly performer?: PerformerKey;
  readonly reads: readonly DataKey[];
  readonly writes: readonly DataKey[];
  readonly via: readonly InterfaceKey[];
  readonly manual: boolean;
  /**
   * The process that describes the step in full (`calls`, spec 1.5, ADR-0048), as written: it may
   * dangle. It takes no part in the handovers: data is not followed into the called process.
   */
  readonly calls?: ProcessKey;
  readonly provenance: Provenance;
}

/**
 * Data handed over between two steps on different systems (spec §13): step `toStep` reads
 * `data`, and `fromStep`, a step with a system whose write of it reaches `toStep` (spec §13
 * Reachability, ADR-0030), runs on another system. Every such writer gives its own handover:
 * after a join, one per branch whose last writer differs. `fromStep` can come after
 * `toStep` in step order: over a loop flow, or in a pool drawn below the reader's along a message
 * flow.
 */
export interface Handover {
  /**
   * The data as `toStep` reads it. `fromStep` writes exactly this key, or, when no step that
   * writes exactly this key reaches `toStep`, its master-data object or one of its groups.
   */
  readonly data: DataKey;
  /** Position of the writing step in `ProcessJourney.steps`; after `toIndex` over a loop or pool. */
  readonly fromIndex: number;
  /** Position of the reading step in `ProcessJourney.steps`. */
  readonly toIndex: number;
  readonly fromStep: string;
  readonly toStep: string;
  readonly fromSystem: LandscapeKey;
  readonly toSystem: LandscapeKey;
  /**
   * Interfaces from `fromSystem` to `toSystem` (directly, or with one of them as middleware) that
   * carry `data`, its master-data object or one of its groups, `protocol manual` ones included.
   * When none of them is automated, also the interfaces of the shortest chain through intermediate
   * systems (an integration hub), each automated and carrying the data. Sorted by key.
   */
  readonly interfaces: readonly InterfaceKey[];
  /**
   * No interface but a `protocol manual` one carries the data, and no chain of automated
   * interfaces does: it is handed over by hand (C4V-PR-003). The manual interfaces in `interfaces`
   * document such a handover; they do not resolve it, so with `medienbruch` every interface listed
   * is manual and leads from `fromSystem` to `toSystem` itself.
   */
  readonly medienbruch: boolean;
}

export interface ProcessJourney {
  readonly process: ProcessKey;
  /** The steps in step order (the drawn order; for BPMN, `stepOrder`). */
  readonly steps: readonly JourneyStep[];
  /** Ordered by reading step, then data key, then writing step. */
  readonly handovers: readonly Handover[];
  /**
   * Landscape elements the journey touches, sorted by key: the step systems and the endpoints and
   * middleware of the step `via` interfaces and of the handover interfaces, collapsed to systems
   * (assets and actors stay).
   */
  readonly elements: readonly LandscapeKey[];
  /** The step `via` interfaces and the handover interfaces that resolve, sorted by key. */
  readonly interfaces: readonly InterfaceKey[];
  /** Ids of steps missing from the given `StepSequence` (C4V-PR-002), in written order. */
  readonly unplacedSteps: readonly string[];
}

/**
 * The journey of `process`, in the order of `sequence` or, without one, in written order.
 *
 * Handovers follow spec §13: for each step `S` with a system and each data `d` it reads, every
 * step `W` with a system whose write of `d` reaches `S` (no other such writer on the way, along
 * `sequence.flow`; ADR-0030) is found; if its system differs from `S`'s (at
 * system level), that is a handover, and a Medienbruch unless an interface whose protocol is not
 * `manual`, or a chain of such interfaces through intermediate systems, carries the data
 * (`carryingInterfaces`). Steps without a system (by hand) neither hand over nor receive data: as
 * writers they are passed through, so the last system that wrote `d` before them hands over.
 * `W` writes exactly `d`, else, when no step that does reaches `S`, the object of a read group or
 * a group of a read object (`reachingWriters`); an interface then has to carry what was written or
 * read, not a sibling group. Reads without such a writer are not handovers (see C4V-PR-005). The steps keep
 * the order of `sequence` (the drawn order).
 */
export function processJourney(
  model: CompanyModel,
  process: Process,
  sequence?: StepSequence,
): ProcessJourney {
  const { placed, unplaced } = placeSteps(process, sequence);
  const steps = placed.map((step) => journeyStep(model, process, step, sequence));
  const routes = interfaceRoutes(model);
  const reaches = flowReaches(sequence?.flow);
  const related = relatedData(model);

  const handovers: Handover[] = [];
  steps.forEach((reader, toIndex) => {
    if (reader.system === undefined) return;
    for (const data of uniqueSorted(reader.reads)) {
      for (const fromIndex of reachingWriters(steps, toIndex, data, reaches, related)) {
        const writer = steps[fromIndex] as JourneyStep;
        if (writer.system === undefined || writer.system === reader.system) continue;
        // What an interface may carry: `d`, its object or its groups; after a write at another
        // granularity only what was written or read (a group written and its object read: that
        // group or the object, not a sibling group).
        const keys = related(data);
        const carried = writer.writes.includes(data)
          ? keys
          : keys.filter((key) => key === data || writer.writes.includes(key));
        const interfaces = carryingInterfaces(routes, writer.system, reader.system, carried);
        handovers.push({
          data,
          fromIndex,
          toIndex,
          fromStep: writer.id,
          toStep: reader.id,
          fromSystem: writer.system,
          toSystem: reader.system,
          interfaces,
          medienbruch: interfaces.every((key) => routes.get(key)?.interface.protocol === "manual"),
        });
      }
    }
  });

  const interfaces = uniqueSorted([
    ...steps.flatMap((step) => step.via).filter((key) => model.elements[key] !== undefined),
    ...handovers.flatMap((handover) => handover.interfaces),
  ]);
  const elements = uniqueSorted([
    ...steps.flatMap((step) => (step.system === undefined ? [] : [step.system])),
    ...interfaces.flatMap((key) => routes.get(key)?.path ?? []),
  ]);

  return { process: process.key, steps, handovers, elements, interfaces, unplacedSteps: unplaced };
}

/**
 * The step sequence of `process` in a rule or view context (an engine `CompileResult` is one), if
 * the caller provided one. The one lookup for the process rules and the journey view.
 */
export function sequenceOf(
  context: ProcessRuleContext,
  process: ProcessKey,
): StepSequence | undefined {
  const sequences = context.stepSequences;
  return sequences !== undefined && Object.hasOwn(sequences, process)
    ? sequences[process]
    : undefined;
}

/**
 * Positions of the steps that hand `data` to the step at `index` (spec §13), in step order: the
 * reaching definitions. Every step with a system that writes exactly `data` and from
 * which a flow path leads to the step without passing another such writer
 * (`reaches.lastWriters`): after a join one per branch with its own last writer, a writer before
 * the split too when a branch passes it on, a writer after the step over a loop flow, and one in
 * another pool along a message flow, whatever the drawn order. Empty when none reaches the step
 * (C4V-PR-005). For a step the flow has no exact answer for (unreached, not a flow node) and
 * without a flow (written order, one path), the closest earlier writer in step order; for an
 * unreached step, when there is none, the writers that reach it along a real path.
 *
 * - **A step without a system is passed through** (by hand: print, sign, carry over): it
 *   never is a writer, so the last step with a system that wrote the data before it hands over.
 * - **Another granularity, only when no step that writes exactly `data` reaches the step**
 *   (`related`, from `relatedData(model)`; an exact writer on another branch does not count): the
 *   same search again for a step that writes the object of a read group or a group of a read
 *   object. Without `related` only exact writers count.
 */
export function reachingWriters(
  steps: readonly JourneyStep[],
  index: number,
  data: DataKey,
  reaches: StepReach = everyStepReaches,
  related?: (data: DataKey) => readonly DataKey[],
): readonly number[] {
  const exact = lastWriters(steps, index, reaches, (writes) => writes.includes(data));
  if (exact.length > 0 || related === undefined) return exact;
  const others = related(data).filter((key) => key !== data);
  if (others.length === 0) return [];
  return lastWriters(steps, index, reaches, (writes) => writes.some((key) => others.includes(key)));
}

/** `reachingWriters` for one way of matching what a step writes. */
function lastWriters(
  steps: readonly JourneyStep[],
  index: number,
  reaches: StepReach,
  matches: (writes: readonly DataKey[]) => boolean,
): readonly number[] {
  const reader = steps[index];
  if (reader === undefined) return [];
  const writes = (step: JourneyStep | undefined) =>
    step?.system !== undefined && matches(step.writes);
  const walk = reaches.lastWriters;
  const along = (to: string): readonly number[] => {
    if (walk === undefined) return [];
    const writers = new Map<string, number[]>();
    steps.forEach((step, i) => {
      if (!writes(step)) return;
      const list = writers.get(step.id);
      if (list === undefined) writers.set(step.id, [i]);
      else list.push(i);
    });
    return walk(to, (id) => writers.has(id))
      .flatMap((id) => writers.get(id) ?? [])
      .sort((a, b) => a - b);
  };
  if (reaches.inFlow?.(reader.id) === true) return along(reader.id);
  for (let i = index - 1; i >= 0; i--) if (writes(steps[i])) return [i];
  return along(reader.id);
}

// ---------------------------------------------------------------------------------------------

function placeSteps(
  process: Process,
  sequence: StepSequence | undefined,
): { readonly placed: readonly ProcessStep[]; readonly unplaced: readonly string[] } {
  if (sequence === undefined) return { placed: process.steps, unplaced: [] };
  const placedIds = new Set<string>();
  const placed: ProcessStep[] = [];
  for (const id of sequence.order) {
    if (placedIds.has(id)) continue;
    const matching = process.steps.filter((step) => step.id === id);
    if (matching.length === 0) continue;
    placedIds.add(id);
    placed.push(...matching);
  }
  const unplaced = [
    ...new Set(process.steps.map((step) => step.id).filter((id) => !placedIds.has(id))),
  ];
  return { placed, unplaced };
}

function journeyStep(
  model: CompanyModel,
  process: Process,
  step: ProcessStep,
  sequence: StepSequence | undefined,
): JourneyStep {
  const performer = stepPerformer(process, step.id, step, sequence);
  return {
    id: step.id,
    ...(step.name === undefined ? {} : { name: step.name }),
    ...(step.system === undefined
      ? {}
      : { element: step.system, system: systemOf(model, step.system) }),
    ...(performer === undefined ? {} : { performer }),
    reads: step.reads,
    writes: step.writes,
    via: step.via,
    manual: step.manual,
    ...(step.calls === undefined ? {} : { calls: step.calls }),
    provenance: step.provenance,
  };
}

/**
 * Who performs a step: its own `role`, else the performer of the lane it is drawn in. `step` is
 * absent for a task that is only drawn.
 */
export function stepPerformer(
  process: Process,
  stepId: string,
  step: Pick<ProcessStep, "performer"> | undefined,
  sequence: StepSequence | undefined,
): PerformerKey | undefined {
  if (step?.performer !== undefined) return step.performer;
  const lanes = sequence?.lanes;
  if (lanes === undefined || !Object.hasOwn(lanes, stepId)) return undefined;
  const laneId = lanes[stepId];
  return process.lanes.find((lane) => lane.id === laneId)?.performer;
}

/** An interface with its endpoints (and middleware) collapsed to systems, in flow direction. */
interface Route {
  readonly interface: Interface;
  /** `[source, target]` or `[source, middleware, target]`. */
  readonly path: readonly LandscapeKey[];
}

function interfaceRoutes(model: CompanyModel): ReadonlyMap<InterfaceKey, Route> {
  const cached = ROUTES.get(model);
  if (cached !== undefined) return cached;
  const routes = new Map<InterfaceKey, Route>();
  for (const element of elementsOfKind(model, "interface")) {
    const ends = [element.source, element.middleware, element.target].filter(
      (key): key is LandscapeKey => key !== undefined,
    );
    routes.set(element.key, { interface: element, path: ends.map((key) => systemOf(model, key)) });
  }
  ROUTES.set(model, routes);
  return routes;
}

/**
 * The interface routes per model object, built on the first journey of a model: the process
 * rules (C4V-PR-003, C4V-PR-005) ask for one journey per process, so a compile builds them once,
 * not once per process. A model is never changed after its merge, so the cache cannot go stale.
 */
const ROUTES = new WeakMap<CompanyModel, ReadonlyMap<InterfaceKey, Route>>();

/** `relatedData` per model object, for the same reason as {@link ROUTES}. */
const RELATED = new WeakMap<CompanyModel, (data: DataKey) => readonly DataKey[]>();

/**
 * The interfaces that carry one of the keys `carried` from system `from` to system `to` (spec
 * §13), sorted by key:
 *
 * - **direct:** the interfaces whose own route leads there (source → target, source → middleware
 *   or middleware → target; both ways when bidirectional), `protocol manual` ones included;
 * - **a chain, only when no direct one is automated**: the interfaces of the shortest
 *   chain through intermediate systems (an integration hub modelled as two interfaces), each with
 *   a protocol other than `manual` and each carrying one of the keys (`interfaceChain`). The
 *   direct manual interfaces stay listed beside it, as they do beside a direct automated one.
 *
 * Without such a chain the result is the direct interfaces alone, so a handover that stays a
 * Medienbruch lists manual interfaces only.
 */
function carryingInterfaces(
  routes: ReadonlyMap<InterfaceKey, Route>,
  from: LandscapeKey,
  to: LandscapeKey,
  carried: readonly DataKey[],
): readonly InterfaceKey[] {
  const direct: InterfaceKey[] = [];
  const automated: Route[] = [];
  let resolved = false;
  for (const [key, route] of routes) {
    if (!route.interface.carries.some((data) => carried.includes(data))) continue;
    const manual = route.interface.protocol === "manual";
    if (!manual) automated.push(route);
    const leads =
      leadsFromTo(route.path, from, to) ||
      (route.interface.bidirectional && leadsFromTo(route.path, to, from));
    if (!leads) continue;
    direct.push(key);
    if (!manual) resolved = true;
  }
  return uniqueSorted(resolved ? direct : [...direct, ...interfaceChain(automated, from, to)]);
}

function leadsFromTo(path: readonly LandscapeKey[], from: LandscapeKey, to: LandscapeKey): boolean {
  const start = path.indexOf(from);
  return start >= 0 && path.indexOf(to, start + 1) > start;
}

/**
 * The interfaces of the shortest chain of `routes` from system `from` to system `to`, in chain
 * order; `[]` when none leads there. A breadth-first search over the hops of every route (source →
 * middleware → target, the consecutive pairs of its path; reversed as well when bidirectional).
 * Every system is visited once, so cycles end; among chains of the same length the one whose
 * interfaces come first in key order wins, so the result does not depend on the model's order.
 */
function interfaceChain(
  routes: readonly Route[],
  from: LandscapeKey,
  to: LandscapeKey,
): readonly InterfaceKey[] {
  const hops = new Map<
    LandscapeKey,
    { readonly next: LandscapeKey; readonly via: InterfaceKey }[]
  >();
  const addHop = (source: LandscapeKey, next: LandscapeKey, via: InterfaceKey) => {
    const list = hops.get(source);
    if (list === undefined) hops.set(source, [{ next, via }]);
    else list.push({ next, via });
  };
  const sorted = [...routes].sort((a, b) => compareElementKeys(a.interface.key, b.interface.key));
  for (const { interface: carrier, path } of sorted) {
    for (let i = 0; i + 1 < path.length; i++) {
      const source = path[i] as LandscapeKey;
      const next = path[i + 1] as LandscapeKey;
      addHop(source, next, carrier.key);
      if (carrier.bidirectional) addHop(next, source, carrier.key);
    }
  }

  const cameBy = new Map<
    LandscapeKey,
    { readonly previous: LandscapeKey; readonly via: InterfaceKey }
  >();
  const visited = new Set<LandscapeKey>([from]);
  const queue: LandscapeKey[] = [from];
  for (let head = 0; head < queue.length && !cameBy.has(to); head++) {
    const system = queue[head] as LandscapeKey;
    for (const { next, via } of hops.get(system) ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      cameBy.set(next, { previous: system, via });
      queue.push(next);
    }
  }

  const chain: InterfaceKey[] = [];
  for (let step = cameBy.get(to); step !== undefined; step = cameBy.get(step.previous)) {
    if (chain[chain.length - 1] !== step.via) chain.push(step.via);
  }
  return chain.reverse();
}

/**
 * Per data key, the key plus what stands for it at the other granularity (spec §13): the
 * master-data object of a group, or the groups of an object, never a sibling group. An interface
 * may carry any of them, and a step writing one of the others hands the data over when no step
 * that writes exactly the key reaches the reader (`reachingWriters`). The groups are indexed once per model on first use,
 * and every call for the same model object answers the same function.
 */
export function relatedData(model: CompanyModel): (data: DataKey) => readonly DataKey[] {
  const cached = RELATED.get(model);
  if (cached !== undefined) return cached;
  let groupsOf: Map<DataKey, DataKey[]> | undefined;
  const related = (data: DataKey): readonly DataKey[] => {
    const element = model.elements[data];
    if (element?.kind === "attributeGroup") return [data, element.parent];
    if (element?.kind !== "masterData") return [data];
    if (groupsOf === undefined) {
      groupsOf = new Map();
      for (const group of elementsOfKind(model, "attributeGroup")) {
        const list = groupsOf.get(group.parent);
        if (list === undefined) groupsOf.set(group.parent, [group.key]);
        else list.push(group.key);
      }
    }
    return [data, ...(groupsOf.get(data) ?? [])];
  };
  RELATED.set(model, related);
  return related;
}

function uniqueSorted<K extends DataKey | InterfaceKey | LandscapeKey>(keys: readonly K[]): K[] {
  return [...new Set(keys)].sort(compareElementKeys);
}
