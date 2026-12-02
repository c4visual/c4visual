import { DSL_RESERVED_WORDS } from "./dsl-keywords";
import type { DataKey, InterfaceKey, LandscapeKey, OrgKey, RoleKey } from "./keys";

/** Conservative input bounds for interview drafts, not general BPMN import limits. */
export const PROCESS_DESCRIPTION_LIMITS = {
  id: 100,
  name: 200,
  key: 256,
  lanes: 32,
  tasks: 100,
  nodes: 256,
  flows: 384,
  links: 32,
  openPoints: 32,
  statement: 2000,
  /** Structured blocks (XOR, parallel, loop) active at once: one outer plus one nested level. */
  nestingDepth: 2,
} as const;
export const PROCESS_OPEN_POINT_REASONS = [
  "loop",
  "parallel_gateway",
  "unsupported_gateway",
  "unsupported_event",
  "subprocess",
  "multiple_pools",
  "message_flow",
  "data_object",
  "unstructured_choice",
  "unknown_reference",
  /** A question the interview leaves for the review (2026-11-17: `note_open_point`). */
  "clarification",
  /**
   * A change to a drawn diagram the interview does not redraw (ADR-0025): step names, order or
   * new steps of a process whose BPMN an Expert drew; the Expert changes it in the modeler.
   */
  "drawn_diagram",
] as const;
export type ProcessOpenPointReason = (typeof PROCESS_OPEN_POINT_REASONS)[number];
/** Preserve unsupported statements for clarification; never invent supported nodes to replace them. */
export interface ProcessOpenPoint {
  readonly reason: ProcessOpenPointReason;
  readonly statement: string;
}
export interface ProcessDescriptionLane {
  readonly id: string;
  readonly name: string;
  /**
   * A role (own, or another department's existing role referenced read-only, ADR-0017
   * 2026-11-11), or exactly the department as the unknown-role fallback.
   */
  readonly performer: RoleKey | OrgKey;
}
/** DSL linking metadata only. The BPMN generator must not emit data objects or extension attributes. */
export interface ProcessTaskLinks {
  readonly system?: LandscapeKey;
  readonly reads?: readonly DataKey[];
  readonly writes?: readonly DataKey[];
  readonly manual?: boolean;
  readonly via?: readonly InterfaceKey[];
}
interface ProcessDescriptionNodeBase {
  readonly id: string;
  readonly lane: string;
}
export interface ProcessNoneStart extends ProcessDescriptionNodeBase {
  readonly kind: "noneStart";
  readonly name?: string;
}
export interface ProcessNoneEnd extends ProcessDescriptionNodeBase {
  readonly kind: "noneEnd";
  readonly name?: string;
}
export interface ProcessDescriptionTask extends ProcessDescriptionNodeBase {
  readonly kind: "task";
  readonly name: string;
  readonly links?: ProcessTaskLinks;
}
export interface ProcessXorBranch {
  readonly flow: string;
  readonly label: string;
}
export interface ProcessXorSplit extends ProcessDescriptionNodeBase {
  readonly kind: "xorSplit";
  readonly name: string;
  readonly branches: readonly ProcessXorBranch[];
  /** Omit only for a terminal choice: each branch must end separately, without a merge. */
  readonly pairedJoin?: string;
}
export interface ProcessXorJoin extends ProcessDescriptionNodeBase {
  readonly kind: "xorJoin";
  readonly split: string;
}
/** One unconditional flow of a parallel split; parallel branches carry no condition labels. */
export interface ProcessParallelBranch {
  readonly flow: string;
}
/** All 2–3 branches run; the paired parallel join waits for every one of them. */
export interface ProcessParallelSplit extends ProcessDescriptionNodeBase {
  readonly kind: "parallelSplit";
  readonly name?: string;
  readonly branches: readonly ProcessParallelBranch[];
  readonly pairedJoin: string;
}
export interface ProcessParallelJoin extends ProcessDescriptionNodeBase {
  readonly kind: "parallelJoin";
  readonly split: string;
}
/**
 * Where a repeated part begins: an exclusive merge with two incoming flows, the one from
 * before the loop and the `repeat` flow of its loop split.
 */
export interface ProcessLoopJoin extends ProcessDescriptionNodeBase {
  readonly kind: "loopJoin";
  readonly loop: string;
}
/**
 * The question after the repeated part: an exclusive split whose `repeat` flow goes back
 * to its loop join and whose `exit` flow continues. The repeat flow is the only permitted cycle.
 */
export interface ProcessLoopSplit extends ProcessDescriptionNodeBase {
  readonly kind: "loopSplit";
  readonly name: string;
  readonly join: string;
  readonly repeat: ProcessXorBranch;
  readonly exit: ProcessXorBranch;
}
export type ProcessDescriptionNode =
  | ProcessNoneStart
  | ProcessNoneEnd
  | ProcessDescriptionTask
  | ProcessXorSplit
  | ProcessXorJoin
  | ProcessParallelSplit
  | ProcessParallelJoin
  | ProcessLoopJoin
  | ProcessLoopSplit;
export interface ProcessDescriptionFlow {
  readonly id: string;
  readonly source: string;
  readonly target: string;
}
/** One bounded structured draft; no XML, process trigger, generic event or arbitrary gateway types. */
export interface ProcessDescription {
  readonly id: string;
  readonly name: string;
  readonly department: OrgKey;
  readonly pool: { readonly id: string };
  readonly lanes: readonly ProcessDescriptionLane[];
  readonly nodes: readonly ProcessDescriptionNode[];
  readonly flows: readonly ProcessDescriptionFlow[];
  readonly openPoints: readonly ProcessOpenPoint[];
}
const RESERVED: ReadonlySet<string> = new Set(DSL_RESERVED_WORDS);
/** Same identifier subset as explicit NewProcessStep.id, also safe as an XML id. */
export function isProcessDescriptionId(value: string): boolean {
  return (
    value.length <= PROCESS_DESCRIPTION_LIMITS.id &&
    /^[A-Za-z_][A-Za-z0-9_]*$/.test(value) &&
    !RESERVED.has(value)
  );
}
/** XML 1.0 characters; for-of exposes lone surrogates separately, so they are refused too. */
export function isProcessDescriptionText(
  value: string,
  max: number = PROCESS_DESCRIPTION_LIMITS.name,
  multiline = false,
): boolean {
  if (value.length > max || value.trim() === "") return false;
  // Match existing operation display names; only unsupported-statement text permits line breaks.
  const controls = multiline ? /(?![\t\n\r])[\p{Cc}\p{Zl}\p{Zp}]/u : /[\p{Cc}\p{Zl}\p{Zp}]/u;
  if (controls.test(value)) return false;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (
      !(
        code === 9 ||
        code === 10 ||
        code === 13 ||
        (code >= 0x20 && code <= 0xd7ff) ||
        (code >= 0xe000 && code <= 0xfffd) ||
        (code >= 0x10000 && code <= 0x10ffff)
      )
    )
      return false;
  }
  return true;
}
export const PROCESS_DESCRIPTION_ISSUE_REASONS = [
  "limit_exceeded",
  "invalid_id",
  "duplicate_id",
  "invalid_text",
  "invalid_performer",
  "invalid_reference",
  "invalid_links",
  "unsupported_kind",
  "invalid_degree",
  "invalid_branch",
  "invalid_pair",
  "cycle",
  "unreachable",
  "unstructured_flow",
  "nesting_too_deep",
] as const;
export type ProcessDescriptionIssueReason = (typeof PROCESS_DESCRIPTION_ISSUE_REASONS)[number];
export interface ProcessDescriptionIssue {
  readonly reason: ProcessDescriptionIssueReason;
  readonly path: readonly (string | number)[];
}
