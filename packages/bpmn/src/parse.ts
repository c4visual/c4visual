/// <reference path="./bpmn-moddle.d.ts" />
// The reference carries the declaration into every package that compiles this source package
// with its own tsc (engine, server, …); without it they fail with TS7016.
import { type CompanyModel, elementsOfKind, type FileSet } from "@c4visual/model";
import {
  BpmnModdle,
  type BpmnModdleInstance,
  type ModdleElement,
  type ParseWarning,
} from "bpmn-moddle";
import { compareIds } from "./compare";
import type {
  BpmnBounds,
  BpmnDocument,
  BpmnFiles,
  BpmnFlowNode,
  BpmnFlowNodeCategory,
  BpmnLane,
  BpmnLink,
  BpmnMessageFlow,
  BpmnParseError,
  BpmnParseResult,
  BpmnParticipant,
  BpmnProcess,
  BpmnSequenceFlow,
} from "./types";

let moddle: BpmnModdleInstance | undefined;

/**
 * Reads a BPMN 2.0 XML document into plain data. Never throws for bad input: a document that is
 * not well-formed (`invalid`), not BPMN (`notBpmn`), declares a document type (`doctype`) or
 * nests its elements deeper than `MAX_ELEMENT_DEPTH` (`tooDeep`) comes back with `ok: false`. So
 * does a document the parser read only in part, because it leaves out an element with everything
 * inside it: one whose id is outside its pattern (`unsupportedId`), one of the BPMN model
 * namespace that it does not know or does not accept at that place (`unsupportedElement`), or one
 * whose id the document has already (`invalid`). And so does a document with a tag name that is a
 * valid XML name but that the parser cannot read (`unsupportedElement`).
 *
 * A document with several of these problems gets one reason, in this order:
 *
 * 1. `doctype`, then `tooDeep`: the two scans before parsing.
 * 2. What stops the parser, which is the first such problem in document order: a tag name it
 *    cannot read (`unsupportedElement` for a valid XML name, else `invalid`), a root that is not
 *    BPMN (`notBpmn`), any other well-formedness error (`invalid`).
 * 3. What the parser left out of a document it read to the end, wherever each stands:
 *    `unsupportedId`, then `unsupportedElement`, then a duplicate id (`invalid`).
 *
 * Asynchronous only because bpmn-moddle's API is; the work itself is synchronous. External
 * entities are never resolved: documents with a `<!DOCTYPE …>` are refused up front, and the
 * underlying parser (saxen) has no DTD support and no IO either.
 */
export async function parseBpmn(xml: string): Promise<BpmnParseResult> {
  if (declaresDoctype(xml)) {
    return {
      ok: false,
      error: { reason: "doctype", message: "BPMN files must not declare a document type" },
      warnings: [],
    };
  }
  if (nestedDeeperThan(xml, MAX_ELEMENT_DEPTH)) {
    return {
      ok: false,
      error: {
        reason: "tooDeep",
        message: `BPMN elements must not be nested deeper than ${MAX_ELEMENT_DEPTH} levels`,
      },
      warnings: [],
    };
  }
  moddle ??= BpmnModdle();
  try {
    const { rootElement, warnings } = await moddle.fromXML(xml);
    const messages = warnings.map((warning) => warning.message);
    const dropped = droppedByTheParser(warnings);
    if (dropped !== undefined) return { ok: false, error: dropped, warnings: messages };
    return { ok: true, document: readDefinitions(rootElement), warnings: messages };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      error: { reason: reasonOfAbort(xml, message), message },
      warnings: warningsOf(error),
    };
  }
}

/**
 * Why the parser stopped with `message`. A tag name it cannot read comes first (it is where the
 * parser stopped), then a root that is not BPMN; anything else is not well-formed XML.
 */
function reasonOfAbort(xml: string, message: string): BpmnParseError["reason"] {
  if (UNREADABLE_TAG_NAME.test(message)) {
    const name = firstUnreadableTagName(xml);
    return name !== undefined && XML_NAME.test(name) ? "unsupportedElement" : "invalid";
  }
  return NOT_BPMN.test(message) && hasRootElement(xml) ? "notBpmn" : "invalid";
}

/**
 * The error of a document from which the parser left out an element. In its lax mode moddle-xml
 * turns the refusal into a warning and skips the element with its whole subtree (a task and its
 * flows' ends, a process and everything in it), so what it returns is not what the file says.
 * Three refusals count, in this order of precedence, wherever each stands in the document:
 *
 * 1. An id outside moddle-xml's pattern (ASCII letters, digits, `_`, `-`, `.`, not starting with
 *    a digit, `-` or `.`; `Prüfung_1` is a valid XML name but refused): `unsupportedId`.
 * 2. An element of the BPMN model namespace that the parser does not know (`<bpmn:usertask>`,
 *    `<bpmn:foo>`) or does not accept where it stands (a task inside a task):
 *    `unsupportedElement`. moddle-xml names the element by its own prefix of the namespace,
 *    `bpmn:`, whatever prefix the file uses, and a vendor namespace never gets that prefix, so
 *    the test is on the namespace. An unknown `bpmndi:` element, an unknown attribute and an
 *    element of a vendor namespace stay warnings: they are not part of the model the reader
 *    builds.
 * 3. A second element with an id the document has already, which is not valid BPMN: `invalid`.
 *
 * The texts are moddle-xml's (`Context.addElement`, `ElementHandler.createElement` and
 * `.handleChild`), pinned in `test/parse.test.ts`. Ids of vendor extension elements are never
 * checked.
 */
function droppedByTheParser(warnings: readonly ParseWarning[]): BpmnParseError | undefined {
  const nested = warnings.map((warning) => warning.error?.message ?? "");
  const unsupported = nested.find((message) => message.startsWith("illegal ID <"));
  if (unsupported !== undefined) return { reason: "unsupportedId", message: unsupported };
  const element = nested.find((message) => UNSUPPORTED_BPMN_ELEMENT.test(message));
  if (element !== undefined) return { reason: "unsupportedElement", message: element };
  const duplicate = nested.find((message) => message.startsWith("duplicate ID <"));
  return duplicate === undefined ? undefined : { reason: "invalid", message: duplicate };
}

/**
 * moddle-xml's refusal of an element of the BPMN model namespace: a type the BPMN schema does not
 * have (`unknown type <bpmn:Foo>`, the name with its first letter in upper case) or a known one
 * that its parent does not accept (`unrecognized element <bpmn:task>`).
 */
const UNSUPPORTED_BPMN_ELEMENT = /^(?:unknown type|unrecognized element) <bpmn:/;

/**
 * How moddle-xml reports saxen's refusal of a start tag's name (saxen's `illegal first char
 * nodeName` and `invalid nodeName`; it reports no other tag with these texts). saxen reads ASCII
 * names only, so it says the same of a name that XML does not allow (`<1a>`, `<a$b>`) and of a
 * valid one with a letter outside ASCII (`<x:prüfung>`, `<prüf:check>`).
 */
const UNREADABLE_TAG_NAME = /\n\tnested error: (?:illegal first char|invalid) nodeName$/;

/**
 * An XML 1.0 `Name` (productions 4, 4a and 5 of the fifth edition): what a tag name may be,
 * prefix and `:` included.
 */
const NAME_START_CHAR =
  ":A-Z_a-z\\u{C0}-\\u{D6}\\u{D8}-\\u{F6}\\u{F8}-\\u{2FF}\\u{370}-\\u{37D}\\u{37F}-\\u{1FFF}" +
  "\\u{200C}\\u{200D}\\u{2070}-\\u{218F}\\u{2C00}-\\u{2FEF}\\u{3001}-\\u{D7FF}\\u{F900}-\\u{FDCF}" +
  "\\u{FDF0}-\\u{FFFD}\\u{10000}-\\u{EFFFF}";
const XML_NAME = new RegExp(
  `^[${NAME_START_CHAR}][${NAME_START_CHAR}\\-.0-9\\u{B7}\\u{300}-\\u{36F}\\u{203F}\\u{2040}]*$`,
  "u",
);

/**
 * The name of the first start tag that saxen refuses for its name, which is where it stops with
 * `UNREADABLE_TAG_NAME`: the tag's text up to the first whitespace, tested as saxen tests it
 * (its parse loop, saxen 11.2: an ASCII letter, `_` or `:` first, then ASCII letters, digits,
 * `:`, `-`, `_` and `.`). The parser's own message is not used for the name: it quotes the
 * tag without its attributes and, for a tag over several lines, with a line that is not the
 * tag's. Undefined if every start tag has a name saxen reads.
 */
function firstUnreadableTagName(xml: string): string | undefined {
  for (let i = xml.indexOf("<"); i >= 0; ) {
    const { kind, end } = markupAt(xml, i);
    if (end < 0) return undefined;
    if (kind === "startTag") {
      const closed = xml.charCodeAt(end - 2) === 0x2f /* / */ ? end - 2 : end - 1;
      let nameEnd = i + 1;
      while (nameEnd < closed && !isSaxenWhitespace(xml.charCodeAt(nameEnd))) nameEnd++;
      const name = xml.slice(i + 1, nameEnd);
      if (!SAXEN_TAG_NAME.test(name)) return name;
    }
    i = xml.indexOf("<", end);
  }
  return undefined;
}

const SAXEN_TAG_NAME = /^[A-Za-z_:][A-Za-z0-9:\-_.]*$/;

/** What ends a tag's name for saxen: a space, or a tab, line feed, vertical tab, form feed or carriage return. */
function isSaxenWhitespace(code: number): boolean {
  return code === 0x20 || (code > 8 && code < 14);
}

/**
 * The deepest element nesting `parseBpmn` reads: root `definitions` at level 1, each process,
 * sub-process, lane set, lane and extension element one level more. Real diagrams stay far below
 * it; a file nested deeper is refused before parsing, in every runtime alike, so no pass over the
 * tree (the parser's, `stepOrder`'s, the reader's) can run into the call stack, whose size differs
 * between the main thread, a worker and the browser.
 */
const MAX_ELEMENT_DEPTH = 100;

/**
 * True if an element of `xml` is nested more than `max` levels deep. A linear scan of the markup
 * as the parser delimits it (`markupAt`): comments, CDATA sections, processing instructions and
 * declarations are skipped, and so are the quoted attribute values of tags. It does not check
 * well-formedness (the parser does).
 */
function nestedDeeperThan(xml: string, max: number): boolean {
  let depth = 0;
  for (let i = xml.indexOf("<"); i >= 0; ) {
    const { kind, end } = markupAt(xml, i);
    if (end < 0) return false;
    if (kind === "endTag") {
      depth = Math.max(0, depth - 1);
    } else if (kind === "startTag") {
      // An empty element (`<x/>`) is as deep as `<x></x>`; `/>` only closes it at once.
      if (depth + 1 > max) return true;
      if (xml.charCodeAt(end - 2) !== 0x2f /* / */) depth++;
    }
    i = xml.indexOf("<", end);
  }
  return false;
}

type MarkupKind = "comment" | "cdata" | "instruction" | "declaration" | "endTag" | "startTag";

/**
 * The markup that starts with the `<` at `i`: its kind and the index after it, -1 if it is not
 * closed. It delimits markup exactly as saxen, the parser below bpmn-moddle, does (its parse
 * loop, saxen 11.2), so the guards before parsing see the document the parser reads:
 *
 * - a comment (`<!--`), a CDATA section (`<![CDATA[`) and a processing instruction (`<?`) end
 *   at the first `-->`, `]]>` and `?>` searched from the `<` itself, so `<!-->`, `<!--->` and
 *   `<?>` are complete;
 * - a declaration (any other `<!`), an end tag and a start tag end at the first `>` outside
 *   quoted values, where a quote that nothing closes in the rest of the document opens no value.
 *
 * `test/parse.test.ts` and `test/xxe.test.ts` hold it to the parser, so a saxen update that
 * delimits differently fails there.
 */
function markupAt(xml: string, i: number): { readonly kind: MarkupKind; readonly end: number } {
  const after = (close: string): number => {
    const at = xml.indexOf(close, i);
    return at < 0 ? -1 : at + close.length;
  };
  if (xml.startsWith("![CDATA[", i + 1)) return { kind: "cdata", end: after("]]>") };
  if (xml.startsWith("!--", i + 1)) return { kind: "comment", end: after("-->") };
  const next = xml.charCodeAt(i + 1);
  if (next === 0x3f /* ? */) return { kind: "instruction", end: after("?>") };
  const kind =
    next === 0x21 /* ! */ ? "declaration" : next === 0x2f /* / */ ? "endTag" : "startTag";
  for (let j = i + 1; j < xml.length; j++) {
    const code = xml.charCodeAt(j);
    if (code === 0x22 /* " */ || code === 0x27 /* ' */) {
      const closing = xml.indexOf(code === 0x22 ? '"' : "'", j + 1);
      if (closing >= 0) j = closing;
    } else if (code === 0x3e /* > */) {
      return { kind, end: j + 1 };
    }
  }
  return { kind, end: -1 };
}

/**
 * How moddle-xml reports a document it read to the end without an XML error but whose root is not
 * the expected `bpmn:Definitions` (an SVG, a `<project>`, BPMN without its namespace). It says
 * the same for a document with no root element at all (only an XML declaration or a comment),
 * which is not well-formed, so `parseBpmn` also asks `hasRootElement`. Every other
 * well-formedness error is reported as `unparsable content … detected` instead.
 * `test/parse.test.ts` pins all of these, so a bpmn-moddle update that changes the text fails
 * there.
 */
const NOT_BPMN = /^failed to parse document as </;

/**
 * Parses the given workspace paths. Paths not in `files` are left out of the result, so the link
 * checks report them as missing (C4V-PR-001). Pass `bpmnFilePaths(model)` to read what the model
 * links, or every `.bpmn` path to read all diagrams.
 */
export async function parseBpmnFiles(files: FileSet, paths: Iterable<string>): Promise<BpmnFiles> {
  const present = [...new Set(paths)].filter((path) => files.has(path)).sort(compareIds);
  const results = await Promise.all(present.map((path) => parseBpmn(files.get(path) ?? "")));
  return new Map(present.map((path, i) => [path, results[i] as BpmnParseResult]));
}

/** The `bpmnFile` of every process, sorted and without duplicates. */
export function bpmnFilePaths(model: CompanyModel): readonly string[] {
  const paths = new Set<string>();
  for (const process of elementsOfKind(model, "process")) {
    if (process.bpmnFile !== undefined) paths.add(process.bpmnFile);
  }
  return [...paths].sort(compareIds);
}

/**
 * True if `xml` has a `<!DOCTYPE` (in any case, closed or not) before its first tag, as the
 * parser delimits the markup (`markupAt`): behind any comments, processing instructions, CDATA
 * sections, other declarations and text, all of which the parser passes over there. A linear
 * scan instead of a regular expression, so hostile input cannot cause backtracking.
 */
export function declaresDoctype(xml: string): boolean {
  for (let i = xml.indexOf("<"); i >= 0; ) {
    const { kind, end } = markupAt(xml, i);
    if (kind === "declaration" && xml.slice(i, i + 9).toUpperCase() === "<!DOCTYPE") return true;
    if (end < 0 || kind === "startTag" || kind === "endTag") return false;
    i = xml.indexOf("<", end);
  }
  return false;
}

/**
 * True if a start tag follows the prolog (XML declaration, processing instructions, comments and
 * whitespace). False for a document that is only a prolog, which is not well-formed XML.
 */
function hasRootElement(xml: string): boolean {
  const i = endOfProlog(xml);
  if (i < 0 || xml.charCodeAt(i) !== 0x3c /* < */ || i + 1 >= xml.length) return false;
  const next = xml.charCodeAt(i + 1);
  return next !== 0x21 /* ! */ && next !== 0x2f /* / */ && !isXmlWhitespace(next);
}

/**
 * The index of the first character after the leading byte order mark, whitespace, processing
 * instructions and comments (each as the parser delimits it, `markupAt`), or -1 if one of them
 * is not closed.
 */
function endOfProlog(xml: string): number {
  let i = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (;;) {
    while (i < xml.length && isXmlWhitespace(xml.charCodeAt(i))) i++;
    if (xml.charCodeAt(i) !== 0x3c /* < */) return i;
    const { kind, end } = markupAt(xml, i);
    if (kind !== "instruction" && kind !== "comment") return i;
    if (end < 0) return -1;
    i = end;
  }
}

function isXmlWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

function warningsOf(error: unknown): readonly string[] {
  if (typeof error !== "object" || error === null || !("warnings" in error)) return [];
  const { warnings } = error;
  if (!Array.isArray(warnings)) return [];
  return warnings.map((warning: unknown) =>
    typeof warning === "object" && warning !== null && "message" in warning
      ? String(warning.message)
      : String(warning),
  );
}

// Reading the moddle tree ////////////////////////////////////////////////////////////////////////

interface Collected {
  readonly participants: BpmnParticipant[];
  readonly lanes: BpmnLane[];
  readonly flowNodes: BpmnFlowNode[];
  readonly sequenceFlows: BpmnSequenceFlow[];
  readonly messageFlows: BpmnMessageFlow[];
}

function readDefinitions(definitions: ModdleElement): BpmnDocument {
  const shapes = readShapes(definitions);
  const collected: Collected = {
    participants: [],
    lanes: [],
    flowNodes: [],
    sequenceFlows: [],
    messageFlows: [],
  };
  const rootElements = children(definitions, "rootElements");

  for (const collaboration of rootElements) {
    if (!collaboration.$instanceOf("bpmn:Collaboration")) continue;
    for (const participant of children(collaboration, "participants")) {
      const id = idOf(participant);
      if (id === undefined) continue;
      const process = idOf(child(participant, "processRef"));
      collected.participants.push({
        id,
        ...nameOf(participant),
        ...(process === undefined ? {} : { process }),
        ...boundsOf(shapes, id),
      });
    }
    for (const flow of children(collaboration, "messageFlows")) {
      const id = idOf(flow);
      const source = idOf(child(flow, "sourceRef"));
      const target = idOf(child(flow, "targetRef"));
      if (id === undefined || source === undefined || target === undefined) continue;
      collected.messageFlows.push({ id, ...nameOf(flow), source, target });
    }
  }

  const processes: BpmnProcess[] = [];
  for (const process of rootElements) {
    if (!process.$instanceOf("bpmn:Process")) continue;
    const id = idOf(process);
    if (id === undefined) continue;
    processes.push({ id, ...nameOf(process) });
    const laneOf = new Map<string, string>();
    readLanes(children(process, "laneSets"), id, undefined, shapes, collected.lanes, laneOf);
    readFlowElements(process, {
      process: id,
      laneOf: (node) => laneOf.get(node),
      shapes,
      collected,
    });
  }

  const participants = collected.participants.sort(byId);
  return {
    processes: processes.sort(byId).map((process): BpmnProcess => {
      const pool = participants.find((participant) => participant.process === process.id);
      return pool === undefined ? process : { ...process, participant: pool.id };
    }),
    participants,
    lanes: collected.lanes.sort(byId),
    flowNodes: collected.flowNodes.sort(byId),
    sequenceFlows: collected.sequenceFlows.sort(byId),
    messageFlows: collected.messageFlows.sort(byId),
  };
}

/** Lanes, recursively. Children overwrite their parent in `laneOf`, so the innermost lane wins. */
function readLanes(
  laneSets: readonly ModdleElement[],
  process: string,
  parent: string | undefined,
  shapes: ReadonlyMap<string, BpmnBounds>,
  out: BpmnLane[],
  laneOf: Map<string, string>,
): void {
  for (const laneSet of laneSets) {
    for (const lane of children(laneSet, "lanes")) {
      const id = idOf(lane);
      if (id === undefined) continue;
      const flowNodes = [...new Set(ids(children(lane, "flowNodeRef")))].sort(compareIds);
      out.push({
        id,
        ...nameOf(lane),
        process,
        ...(parent === undefined ? {} : { parent }),
        flowNodes,
        ...boundsOf(shapes, id),
      });
      for (const node of flowNodes) laneOf.set(node, id);
      const childLaneSet = child(lane, "childLaneSet");
      if (childLaneSet !== undefined) {
        readLanes([childLaneSet], process, id, shapes, out, laneOf);
      }
    }
  }
}

interface ContainerScope {
  readonly process: string;
  readonly subProcess?: string;
  /** The lane of the enclosing sub-process. */
  readonly lane?: string;
  /** The innermost lane listing a node: the sub-processes' own lanes first, then the process's. */
  readonly laneOf: (node: string) => string | undefined;
  readonly shapes: ReadonlyMap<string, BpmnBounds>;
  readonly collected: Collected;
}

/** Flow nodes and sequence flows of a process or sub-process, recursively. */
function readFlowElements(container: ModdleElement, scope: ContainerScope): void {
  const { process, subProcess, collected } = scope;
  for (const element of children(container, "flowElements")) {
    const id = idOf(element);
    if (id === undefined) continue;

    if (element.$instanceOf("bpmn:SequenceFlow")) {
      const source = idOf(child(element, "sourceRef"));
      const target = idOf(child(element, "targetRef"));
      if (source === undefined || target === undefined) continue;
      collected.sequenceFlows.push({
        id,
        ...nameOf(element),
        source,
        target,
        process,
        ...(subProcess === undefined ? {} : { subProcess }),
      });
      continue;
    }
    if (!element.$instanceOf("bpmn:FlowNode")) continue;

    const category = categoryOf(element);
    const expanded =
      element.$instanceOf("bpmn:SubProcess") &&
      children(element, "flowElements").some((nested) => nested.$instanceOf("bpmn:FlowNode"));
    const lane = scope.laneOf(id) ?? scope.lane;
    const attachedTo = idOf(child(element, "attachedToRef"));
    const triggeredByEvent =
      element.$instanceOf("bpmn:SubProcess") && element.triggeredByEvent === true;
    const link = linkOf(element);
    collected.flowNodes.push({
      id,
      type: element.$type,
      category,
      task: category === "activity" && !expanded,
      ...nameOf(element),
      process,
      ...(subProcess === undefined ? {} : { subProcess }),
      ...(lane === undefined ? {} : { lane }),
      ...(attachedTo === undefined ? {} : { attachedTo }),
      ...(triggeredByEvent ? { triggeredByEvent: true as const } : {}),
      ...(link === undefined ? {} : { link }),
      ...boundsOf(scope.shapes, id),
    });
    if (element.$instanceOf("bpmn:SubProcess")) {
      // A sub-process may have lanes of its own, inside the lane it sits in.
      const own = new Map<string, string>();
      readLanes(children(element, "laneSets"), process, lane, scope.shapes, collected.lanes, own);
      readFlowElements(element, {
        ...scope,
        subProcess: id,
        ...(lane === undefined ? {} : { lane }),
        ...(own.size === 0
          ? {}
          : { laneOf: (node: string) => own.get(node) ?? scope.laneOf(node) }),
      });
    }
  }
}

/**
 * The link of a link event: its first `linkEventDefinition`, named by the definition or else by
 * the event itself. Throw events are the `throw` end, catch events the `catch` end.
 */
function linkOf(element: ModdleElement): BpmnLink | undefined {
  const end = element.$instanceOf("bpmn:ThrowEvent")
    ? "throw"
    : element.$instanceOf("bpmn:CatchEvent")
      ? "catch"
      : undefined;
  if (end === undefined) return undefined;
  const definition = children(element, "eventDefinitions").find((candidate) =>
    candidate.$instanceOf("bpmn:LinkEventDefinition"),
  );
  if (definition === undefined) return undefined;
  const name = nameOf(definition).name ?? nameOf(element).name;
  return name === undefined ? undefined : { name, end };
}

function categoryOf(node: ModdleElement): BpmnFlowNodeCategory {
  if (node.$instanceOf("bpmn:Activity")) return "activity";
  if (node.$instanceOf("bpmn:Event")) return "event";
  if (node.$instanceOf("bpmn:Gateway")) return "gateway";
  return "other";
}

/** Bounds by element id; the first shape in document order wins (files may hold several diagrams). */
function readShapes(definitions: ModdleElement): ReadonlyMap<string, BpmnBounds> {
  const shapes = new Map<string, BpmnBounds>();
  for (const diagram of children(definitions, "diagrams")) {
    for (const shape of children(child(diagram, "plane"), "planeElement")) {
      if (!shape.$instanceOf("bpmndi:BPMNShape")) continue;
      const id = idOf(child(shape, "bpmnElement"));
      const bounds = readBounds(child(shape, "bounds"));
      if (id !== undefined && bounds !== undefined && !shapes.has(id)) shapes.set(id, bounds);
    }
  }
  return shapes;
}

function readBounds(element: ModdleElement | undefined): BpmnBounds | undefined {
  if (element === undefined) return undefined;
  const { x, y, width, height } = element;
  if (![x, y, width, height].every((n) => typeof n === "number" && Number.isFinite(n))) {
    return undefined;
  }
  return { x: x as number, y: y as number, width: width as number, height: height as number };
}

// Defensive accessors: moddle elements come from untrusted XML //////////////////////////////////

function isModdleElement(value: unknown): value is ModdleElement {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { $instanceOf?: unknown }).$instanceOf === "function"
  );
}

function child(element: ModdleElement | undefined, property: string): ModdleElement | undefined {
  const value = element?.[property];
  return isModdleElement(value) ? value : undefined;
}

function children(element: ModdleElement | undefined, property: string): readonly ModdleElement[] {
  const value = element?.[property];
  return Array.isArray(value) ? value.filter(isModdleElement) : [];
}

function idOf(element: ModdleElement | undefined): string | undefined {
  const id = element?.id;
  return typeof id === "string" && id !== "" ? id : undefined;
}

function ids(elements: readonly ModdleElement[]): string[] {
  return elements.map(idOf).filter((id) => id !== undefined);
}

function nameOf(element: ModdleElement): { readonly name?: string } {
  const { name } = element;
  if (typeof name !== "string") return {};
  const normalized = name.replace(/\s+/g, " ").trim();
  return normalized === "" ? {} : { name: normalized };
}

function boundsOf(
  shapes: ReadonlyMap<string, BpmnBounds>,
  id: string,
): { readonly bounds?: BpmnBounds } {
  const bounds = shapes.get(id);
  return bounds === undefined ? {} : { bounds };
}

function byId(a: { readonly id: string }, b: { readonly id: string }): number {
  return compareIds(a.id, b.id);
}
