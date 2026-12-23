import type {
  CapabilityKey,
  DataKey,
  InterfaceKey,
  LandscapeKey,
  OrgKey,
  ProcessKey,
  RoleKey,
  StageKey,
} from "../keys";
import type { Provenance } from "../source";
import type { CommonAttributes, ElementBase } from "./common";
import type { ProcessCategory } from "./values";

/** Who performs a lane or step: a role, an actor (`element:`) or a department (`org:`). */
export type PerformerKey = RoleKey | LandscapeKey | OrgKey;

/** `lane <bpmnId> { role … | actor … | department … }` (spec §13). */
export interface ProcessLane {
  /** BPMN id of the lane or participant. */
  readonly id: string;
  readonly performer: PerformerKey;
  readonly provenance: Provenance;
}

/** `step` (spec §13). With BPMN the id is a flow-node id, otherwise a DSL identifier. */
export interface ProcessStep extends CommonAttributes {
  readonly id: string;
  /**
   * Display name. Steps of a process without BPMN must have one (C4V-PR-006). For BPMN processes
   * the engine fills it from the flow node's name when the DSL gives none (or a blank one); a DSL
   * name wins.
   */
  readonly name?: string;
  /** System or module performing the step. */
  readonly system?: LandscapeKey;
  readonly reads: readonly DataKey[];
  readonly writes: readonly DataKey[];
  /** Interfaces used or triggered. */
  readonly via: readonly InterfaceKey[];
  /** The DSL `role` statement (role, actor or department). BPMN lanes usually cover this. */
  readonly performer?: PerformerKey;
  /**
   * The process that describes this step in full (`calls`, spec 1.5, ADR-0048), of any department.
   * The first statement counts (C4V-SYN-002); the key may dangle after a C4V-REF finding. Who
   * calls a process is derived, never declared.
   */
  readonly calls?: ProcessKey;
  /** Performed without IT (paper, phone). */
  readonly manual: boolean;
  readonly provenance: Provenance;
}

/**
 * `process` (spec §13), declared in a department. Key `process:<id>` (process ids are global).
 */
export interface Process extends ElementBase<"process", "process"> {
  /** The declaring department. */
  readonly department: OrgKey;
  readonly category?: ProcessCategory;
  /**
   * The `bpmn` file, resolved to a workspace-relative POSIX path (the DSL path is relative to the
   * declaring `.c4v` file).
   */
  readonly bpmnFile?: string;
  readonly capabilities: readonly CapabilityKey[];
  /**
   * Its places on value streams (`stage`, spec 1.3, ADR-0043), in written order, every statement
   * kept (one stage per stream counts: the first, C4V-VS-002). May dangle after a REF error.
   */
  readonly stages: readonly StageKey[];
  /**
   * Its follow-up processes (`triggers`, spec 1.3), in written order, duplicates kept; any
   * department. Predecessors are derived, never declared. May dangle after a REF error.
   */
  readonly triggers: readonly ProcessKey[];
  /**
   * The hand-off hints it declines (`notTriggers`, spec 1.3), in written order, duplicates kept.
   * May dangle after a REF error.
   */
  readonly notTriggers: readonly ProcessKey[];
  readonly lanes: readonly ProcessLane[];
  /** In source order: the execution order when there is no BPMN file. */
  readonly steps: readonly ProcessStep[];
}
