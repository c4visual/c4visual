/**
 * Plain data read from a BPMN 2.0 file: JSON-serializable, every list sorted by BPMN id. Absent
 * values are omitted, never `null`. Ids are BPMN element ids exactly as in the file (`Task_1`,
 * `sid-4F2A…`, `Activity_0x1y2z`, Bizagi GUIDs).
 */

/** Shape bounds from BPMN DI (`dc:Bounds`), in diagram coordinates. */
export interface BpmnBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The BPMN base class of a flow node. `other` covers choreography activities. */
export type BpmnFlowNodeCategory = "activity" | "event" | "gateway" | "other";

export interface BpmnFlowNode {
  readonly id: string;
  /** The BPMN type as in bpmn-js: `bpmn:UserTask`, `bpmn:StartEvent`, `bpmn:ExclusiveGateway`. */
  readonly type: string;
  readonly category: BpmnFlowNodeCategory;
  /**
   * Counts for step coverage (C4V-PR-004): tasks of every kind, call activities and sub-processes
   * without flow nodes of their own (collapsed). An expanded sub-process does not count; its
   * contents do.
   */
  readonly task: boolean;
  /** Whitespace (including the line breaks modelers put into labels) collapsed to single spaces. */
  readonly name?: string;
  /** The process (pool) containing the node, also for nodes inside sub-processes. */
  readonly process: string;
  /** The innermost enclosing sub-process, for nodes nested in one. */
  readonly subProcess?: string;
  /**
   * The innermost lane listing the node. Nodes inside a sub-process are listed by the lanes of
   * that sub-process, if it has any; a node no lane lists inherits the sub-process's lane, because
   * the lanes of a process list only its top-level nodes.
   */
  readonly lane?: string;
  /** Boundary events: the activity the event is attached to. */
  readonly attachedTo?: string;
  /** Event sub-processes (`triggeredByEvent="true"`); absent otherwise. */
  readonly triggeredByEvent?: true;
  /** Link events (off-page connectors): the link and which end of it the event is. */
  readonly link?: BpmnLink;
  /** From the first diagram that shows the node; absent in files without DI. */
  readonly bounds?: BpmnBounds;
}

/**
 * The link of a link event (an event with a `linkEventDefinition`). A throwing link event leads to
 * the catching link events of the same `name` in its process or sub-process (`flowGraph`,
 * `stepOrder`).
 */
export interface BpmnLink {
  /**
   * The name of the link event definition, else the event's own name (its label), which is what a
   * modeler shows; whitespace collapsed. A link event without either has no `link`.
   */
  readonly name: string;
  /** `throw`: the flow leaves here (an intermediate throw event); `catch`: it goes on here. */
  readonly end: "throw" | "catch";
}

export interface BpmnSequenceFlow {
  readonly id: string;
  readonly name?: string;
  /** Flow node ids. */
  readonly source: string;
  readonly target: string;
  readonly process: string;
  /** The sub-process containing the flow, for flows inside one. */
  readonly subProcess?: string;
}

/**
 * A message flow of a collaboration, between two pools. Each end is a flow node (a task, an event,
 * a collapsed sub-process) or a participant (the pool's border, also a black-box pool). Ends that
 * are neither (a conversation node) are kept as written; the flow graph ignores them.
 */
export interface BpmnMessageFlow {
  readonly id: string;
  readonly name?: string;
  /** A flow node or participant id. */
  readonly source: string;
  /** A flow node or participant id. */
  readonly target: string;
}

export interface BpmnLane {
  readonly id: string;
  readonly name?: string;
  readonly process: string;
  /**
   * The enclosing lane: for nested lanes (`childLaneSet`) the lane around them, for the top lanes
   * of a sub-process the lane of the sub-process.
   */
  readonly parent?: string;
  /** Ids of the flow nodes the lane lists itself (`flowNodeRef`), sorted. */
  readonly flowNodes: readonly string[];
  readonly bounds?: BpmnBounds;
}

/** A pool of a collaboration. */
export interface BpmnParticipant {
  readonly id: string;
  readonly name?: string;
  /** The process shown in the pool; absent for black-box pools. */
  readonly process?: string;
  readonly bounds?: BpmnBounds;
}

export interface BpmnProcess {
  readonly id: string;
  readonly name?: string;
  /** The pool showing the process (the first by id if several do). */
  readonly participant?: string;
}

export interface BpmnDocument {
  readonly processes: readonly BpmnProcess[];
  readonly participants: readonly BpmnParticipant[];
  readonly lanes: readonly BpmnLane[];
  /** Flow nodes of every process and sub-process. */
  readonly flowNodes: readonly BpmnFlowNode[];
  readonly sequenceFlows: readonly BpmnSequenceFlow[];
  /** Message flows of every collaboration in the file. */
  readonly messageFlows: readonly BpmnMessageFlow[];
}

export interface BpmnParseError {
  /**
   * `doctype`: refused because the file declares a document type, which BPMN never needs and
   * which could declare entities (XXE). `invalid`: not well-formed XML (also an empty file).
   * `notBpmn`: well-formed XML whose root is not BPMN 2.0 `definitions`. `tooDeep`: elements
   * nested more than 100 levels deep, refused before parsing. `unsupportedId`: an element id the
   * parser does not read (anything but ASCII letters, digits, `_`, `-` and `.`, or starting with
   * a digit, `-` or `.`), which it would leave out with everything inside it. A second element
   * with an id the file has already is `invalid`. `unsupportedElement`: an element the parser
   * does not read, either one of the BPMN model namespace that it does not know or does not
   * accept at that place, which it would leave out with everything inside it, or one whose tag
   * name is a valid XML name with a character outside ASCII, at which it stops. `parseBpmn` says
   * which reason a file with several of these problems gets. C4V-PR-007 carries it as its
   * `reason` param.
   */
  readonly reason:
    | "doctype"
    | "invalid"
    | "notBpmn"
    | "tooDeep"
    | "unsupportedElement"
    | "unsupportedId";
  /** Technical detail from the parser, in English. Not meant for end users. */
  readonly message: string;
}

/**
 * Result of reading one BPMN file. `warnings` are the parser's technical notes in English (unknown
 * elements, unresolved references), in document order.
 */
export type BpmnParseResult =
  | {
      readonly ok: true;
      readonly document: BpmnDocument;
      readonly warnings: readonly string[];
    }
  | {
      readonly ok: false;
      readonly error: BpmnParseError;
      readonly warnings: readonly string[];
    };

/**
 * Parsed BPMN files by workspace path (POSIX, as in the `FileSet`), in path order. A path that is
 * absent was not found in the workspace.
 */
export type BpmnFiles = ReadonlyMap<string, BpmnParseResult>;
