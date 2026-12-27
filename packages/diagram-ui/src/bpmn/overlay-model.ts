import { SEVERITIES } from "@c4visual/model";
import type {
  BpmnChangeKind,
  BpmnChangeMap,
  BpmnFindingSeverity,
  BpmnTaskFinding,
  BpmnTaskInfo,
  BpmnTaskInfoMap,
} from "./types";

/** The change kinds in the order their chips show (`BpmnViewProps.changes`). */
export const BPMN_CHANGE_KINDS: readonly BpmnChangeKind[] = [
  "added",
  "renamed",
  "retyped",
  "moved",
  "relinked",
];

/** The finding the "not linked" marker of unmapped tasks stands for. */
const UNMAPPED_CODE = "C4V-PR-004";

const NO_CHANGES: BpmnChangeMap = {};

/** What a diagram element is, for its accessible name and description in the modeler. */
export type BpmnElementKind = "task" | "subProcess" | "event" | "gateway" | "pool" | "lane";

/** A flow node of the imported diagram, reduced to what the overlays need (DI bounds). */
export interface BpmnDiagramNode {
  readonly id: string;
  readonly name?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /**
   * Counts like a task for coverage in `@c4visual/bpmn`: every task type, call activities and
   * sub-processes without flow nodes of their own. Only these get a marker when unmapped.
   */
  readonly task: boolean;
  /** What the element is (`diagramNodes` always sets it); absent: named as a task. */
  readonly kind?: BpmnElementKind;
}

/** What the overlay of one diagram element shows. Geometry-free apart from the element size. */
export interface BpmnTaskOverlay {
  readonly id: string;
  readonly name?: string;
  readonly width: number;
  readonly height: number;
  readonly task: boolean;
  readonly kind?: BpmnElementKind;
  /** No DSL step maps it: shows the "not linked" marker. */
  readonly unmapped: boolean;
  readonly systems: readonly string[];
  readonly reads: readonly string[];
  readonly writes: readonly string[];
  /** Findings, most severe first (as given within a severity), each severity and label once. */
  readonly findings: readonly BpmnTaskFinding[];
  /** Severity of the most severe finding: the task's card colours. Absent without findings. */
  readonly severity?: BpmnFindingSeverity;
  /** How it differs from the compared diagram, in `BPMN_CHANGE_KINDS` order, each kind once. */
  readonly changes: readonly BpmnChangeKind[];
  /** Open comments on the step (`BpmnTaskInfo.comments`); 0 for none. */
  readonly comments: number;
  /** Documents of the step (`BpmnTaskInfo.documents`); 0 for none. */
  readonly documents: number;
  /** Name of the process that describes the step (`BpmnTaskInfo.linkedProcess`). Absent: none. */
  readonly linkedProcess?: string;
}

/**
 * The overlays of a diagram: one per task and one per other node the props describe (a DSL step
 * may point at an event or gateway) or `changes` marks. With `all` (the modeler, where every node
 * can be selected with the keyboard), every node gets one; nodes that are no task and have no entry
 * show no badge. Ids in `tasks` and `changes` that are not in the diagram are ignored (C4V-PR-002
 * reports unknown step ids). Sorted by position (x, then y, then id), which is the reading and
 * keyboard order.
 */
export function taskOverlays(
  nodes: readonly BpmnDiagramNode[],
  tasks: BpmnTaskInfoMap,
  {
    all = false,
    changes = NO_CHANGES,
  }: { readonly all?: boolean; readonly changes?: BpmnChangeMap } = {},
): BpmnTaskOverlay[] {
  return nodes
    .map((node) => ({ node, changed: changesOf(changes, node.id) }))
    .filter(
      ({ node, changed }) =>
        all || node.task || infoOf(tasks, node.id) !== undefined || changed.length > 0,
    )
    .toSorted((a, b) => compareNodes(a.node, b.node))
    .map(({ node, changed }) => overlayOf(node, infoOf(tasks, node.id), changed));
}

/** The node's change kinds in chip order, each once; unknown kinds are dropped. */
function changesOf(changes: BpmnChangeMap, id: string): BpmnChangeKind[] {
  const kinds = Object.hasOwn(changes, id) ? (changes[id] ?? []) : [];
  return BPMN_CHANGE_KINDS.filter((kind) => kinds.includes(kind));
}

/** A stable key of the overlay ids, to resync overlay containers only when the set changes. */
export function overlayIdsKey(overlays: readonly BpmnTaskOverlay[]): string {
  return overlays.map((overlay) => overlay.id).join("\n");
}

function overlayOf(
  node: BpmnDiagramNode,
  info: BpmnTaskInfo | undefined,
  changes: readonly BpmnChangeKind[],
): BpmnTaskOverlay {
  const data = info?.data ?? [];
  // Without an entry (or its flag) only tasks count as unmapped (the "not linked" marker): an
  // event or a gateway with only comments or documents is no unlinked step (#425); with one, its flag.
  const unmapped = info?.mapped === undefined ? node.task : !info.mapped;
  const findings = findingsOf(info?.findings ?? [], unmapped);
  const severity = findings[0]?.severity;
  return {
    id: node.id,
    ...(node.name === undefined ? {} : { name: node.name }),
    width: node.width,
    height: node.height,
    task: node.task,
    ...(node.kind === undefined ? {} : { kind: node.kind }),
    unmapped,
    systems: (info?.systems ?? []).map((system) => system.label),
    reads: data.filter((item) => item.access === "read").map((item) => item.label),
    writes: data.filter((item) => item.access === "write").map((item) => item.label),
    findings,
    ...(severity === undefined ? {} : { severity }),
    changes,
    comments: Math.max(0, Math.floor(info?.comments ?? 0)),
    documents: Math.max(0, Math.floor(info?.documents ?? 0)),
    ...(info?.linkedProcess === undefined ? {} : { linkedProcess: info.linkedProcess.label }),
  };
}

/** Most severe first (stable), without repeats and without the finding the marker shows. */
function findingsOf(findings: readonly BpmnTaskFinding[], unmapped: boolean): BpmnTaskFinding[] {
  const seen = new Set<string>();
  return findings
    .filter((finding) => {
      if (unmapped && finding.code === UNMAPPED_CODE) return false;
      // Severities contain no spaces, so the first space ends the severity.
      const key = `${finding.severity} ${finding.label}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .toSorted((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
}

function infoOf(tasks: BpmnTaskInfoMap, id: string): BpmnTaskInfo | undefined {
  return Object.hasOwn(tasks, id) ? tasks[id] : undefined;
}

function compareNodes(a: BpmnDiagramNode, b: BpmnDiagramNode): number {
  if (a.x !== b.x) return a.x - b.x;
  if (a.y !== b.y) return a.y - b.y;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}
