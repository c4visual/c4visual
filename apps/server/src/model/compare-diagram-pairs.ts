import { createHash } from "node:crypto";
import type { CompareDiagramChange } from "@c4visual/api-contract";
import {
  type BpmnDiff,
  type BpmnDocument,
  type BpmnParseResult,
  diffBpmn,
  parseBpmn,
} from "@c4visual/bpmn";
import { compareElementKeys, isSafeRelativePath } from "@c4visual/model";
import type { CompareDiagramPair } from "./compare-diagrams.ts";

const EMPTY: BpmnDocument = {
  processes: [],
  participants: [],
  lanes: [],
  flowNodes: [],
  sequenceFlows: [],
  messageFlows: [],
};
function structural(change: BpmnDiff): boolean {
  return Object.values(change).some((group) =>
    Object.values(group).some((entries) => Array.isArray(entries) && entries.length > 0),
  );
}
/** Parsed BPMN collections are sets here; DI bounds and incidental XML/property order do not count. */
function canonicalNonDi(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalNonDi).sort().join(",")}]`;
  if (value !== null && typeof value === "object") {
    const fields = Object.entries(value).filter(
      ([key, item]) => key !== "bounds" && item !== undefined,
    );
    fields.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${fields.map(([key, item]) => `${JSON.stringify(key)}:${canonicalNonDi(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"',
};
/** The text of XML character data: the predefined entities and character references decoded. */
function decodeXml(text: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const start = text.indexOf("&", at);
    if (start === -1) return out + text.slice(at);
    const end = text.indexOf(";", start);
    if (end === -1 || end - start > 12) {
      out += text.slice(at, start + 1);
      at = start + 1;
      continue;
    }
    const name = text.slice(start + 1, end);
    const code = name.startsWith("#x")
      ? Number.parseInt(name.slice(2), 16)
      : name.startsWith("#")
        ? Number.parseInt(name.slice(1), 10)
        : Number.NaN;
    const decoded =
      ENTITIES[name] ??
      (Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : null);
    out += text.slice(at, start) + (decoded ?? `&${name};`);
    at = end + 1;
  }
}
const isSpace = (char: string | undefined) => char === " " || char === "\t" || char === "\n";
/**
 * The attributes of a start tag's text from `at` on, as `[name, value]` with the values
 * normalized as an XML parser does (a literal tab or line break is a space, then references are
 * decoded; nothing else changes); `null` when they do not read as attributes. Linear in the input.
 */
function attributesOf(body: string, at: number): [string, string][] | null {
  const attributes: [string, string][] = [];
  let index = at;
  const skipSpace = () => {
    while (isSpace(body[index])) index += 1;
  };
  for (;;) {
    skipSpace();
    if (index >= body.length) return attributes;
    const keyStart = index;
    while (index < body.length && !isSpace(body[index]) && body[index] !== "=") index += 1;
    const key = body.slice(keyStart, index);
    skipSpace();
    if (body[index] !== "=") return null;
    index += 1;
    skipSpace();
    const quote = body[index];
    if (quote !== '"' && quote !== "'") return null;
    const end = body.indexOf(quote, index + 1);
    if (end === -1) return null;
    attributes.push([key, decodeXml(body.slice(index + 1, end).replace(/[\t\n]/g, " "))]);
    index = end + 1;
  }
}
const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
const XSI_TYPE = "{http://www.w3.org/2001/XMLSchema-instance}type";
const BPMN = "{http://www.omg.org/spec/BPMN/20100524/MODEL}";
/** QName attributes and element text in the BPMN semantic schema. */
const QNAME_ATTRIBUTES = new Set([
  "activityRef",
  "attachedToRef",
  "calledChoreographyRef",
  "calledCollaborationRef",
  "calledElement",
  "categoryValueRef",
  "correlationKeyRef",
  "correlationPropertyRef",
  "dataStoreRef",
  "definition",
  "definitionalCollaborationRef",
  "errorRef",
  "escalationRef",
  "evaluatesToTypeRef",
  "implementationRef",
  "initiatingParticipantRef",
  "innerConversationNodeRef",
  "innerMessageFlowRef",
  "itemRef",
  "itemSubjectRef",
  "messageRef",
  "noneBehaviorEventRef",
  "oneBehaviorEventRef",
  "operationRef",
  "outerConversationNodeRef",
  "outerMessageFlowRef",
  "parameterRef",
  "partitionElementRef",
  "processRef",
  "signalRef",
  "sourceRef",
  "structureRef",
  "targetRef",
]);
const QNAME_ELEMENTS = new Set([
  "categoryValueRef",
  "choreographyRef",
  "correlationPropertyRef",
  "endPointRef",
  "errorRef",
  "eventDefinitionRef",
  "incoming",
  "inMessageRef",
  "innerParticipantRef",
  "interfaceRef",
  "loopDataInputRef",
  "loopDataOutputRef",
  "messageFlowRef",
  "operationRef",
  "outerParticipantRef",
  "outgoing",
  "outMessageRef",
  "participantRef",
  "resourceRef",
  "source",
  "supportedInterfaceRef",
  "supports",
  "target",
]);

function isQNameAttribute(element: string, attribute: string): boolean {
  if (attribute === XSI_TYPE) return true;
  if (!element.startsWith(BPMN) || !attribute.startsWith("{}")) return false;
  const name = attribute.slice(2);
  if (name === "type")
    return element === BPMN + "correlationProperty" || element === BPMN + "resourceParameter";
  if (name === "sourceRef" || name === "targetRef") return element !== BPMN + "sequenceFlow";
  return QNAME_ATTRIBUTES.has(name);
}

const BPMN_DIAGRAM = "{http://www.omg.org/spec/BPMN/20100524/DI}BPMNDiagram";
/** Prefix → namespace URI in scope (`""`: the default namespace). */
type Scope = ReadonlyMap<string, string>;
/**
 * `{uri}local` of a qualified name; an unprefixed attribute (`element: false`) is in no
 * namespace. `null` for an undeclared prefix.
 */
function resolve(name: string, scope: Scope, element: boolean): string | null {
  const colon = name.indexOf(":");
  if (colon === -1) return `{${element ? (scope.get("") ?? "") : ""}}${name}`;
  const prefix = name.slice(0, colon);
  const uri = prefix === "xml" ? XML_NAMESPACE : scope.get(prefix);
  return uri === undefined ? null : `{${uri}}${name.slice(colon + 1)}`;
}
interface XmlElement {
  readonly name: string;
  readonly start: string;
  readonly scope: Scope;
  readonly children: string[];
  /** Text immediately before each child, then after the last child. */
  readonly text: string[];
}
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
function digestOf(element: XmlElement): string {
  const { name, scope, start, children, text } = element;
  if (children.length === 0) {
    const value = text[0] ?? "";
    const qualified = name.startsWith(BPMN) && QNAME_ELEMENTS.has(name.slice(BPMN.length));
    const normalized = value.trim().replace(/\s+/g, " ");
    return sha256(
      JSON.stringify([start, qualified ? (resolve(normalized, scope, true) ?? normalized) : value]),
    );
  }
  if (text.some((part) => part.trim() !== "")) {
    // When markup and text are mixed, preserve both positions and child order.
    return sha256(JSON.stringify([start, text, children]));
  }
  return sha256(JSON.stringify([start, children.sort()]));
}
function addChild(parent: XmlElement, child: XmlElement): void {
  parent.children.push(digestOf(child));
  parent.text.push("");
}

/**
 * Digest the content outside BPMN diagram interchange. Namespace declarations, prefixes and
 * formatting between elements do not count. Schema-defined QNames count by namespace URI.
 * Extension attribute strings and mixed content retain their literal meaning.
 */
function nonDiXml(source: string): string | null {
  // XML's end-of-line handling: a parser reads CRLF and a lone CR as LF.
  const xml = source.replace(/\r\n?/g, "\n");
  const root: XmlElement = { name: "", start: "", scope: new Map(), children: [], text: [""] };
  const open: XmlElement[] = [root];
  let skipped = 0; // depth inside a BPMNDiagram
  let at = 0;
  const text = (value: string) => {
    const element = open[open.length - 1];
    if (skipped > 0 || element === undefined) return;
    const last = element.text.length - 1;
    element.text[last] = (element.text[last] ?? "") + value;
  };
  while (at < xml.length) {
    const lt = xml.indexOf("<", at);
    text(decodeXml(xml.slice(at, lt === -1 ? xml.length : lt)));
    if (lt === -1) break;
    const close = (marker: string, from: number) => {
      const end = xml.indexOf(marker, from);
      return end === -1 ? -1 : end + marker.length;
    };
    if (xml.startsWith("<!--", lt) || xml.startsWith("<?", lt)) {
      at = close(xml.startsWith("<?", lt) ? "?>" : "-->", lt + 2);
      if (at === -1) return null;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      at = close("]]>", lt + 9);
      if (at === -1) return null;
      text(xml.slice(lt + 9, at - 3));
      continue;
    }
    if (xml.startsWith("<!", lt)) return null;
    let end = lt + 1;
    let quote = "";
    for (; end < xml.length; end++) {
      const char = xml[end];
      if (quote !== "") {
        if (char === quote) quote = "";
      } else if (char === '"' || char === "'") quote = char;
      else if (char === ">") break;
    }
    if (end >= xml.length) return null;
    at = end + 1;
    let body = xml.slice(lt + 1, end).trim();
    if (body.startsWith("/")) {
      if (skipped > 0) {
        skipped -= 1;
        continue;
      }
      const element = open.pop();
      const parent = open[open.length - 1];
      if (element === undefined || parent === undefined) return null;
      addChild(parent, element);
      continue;
    }
    const empty = body.endsWith("/");
    if (empty) body = body.slice(0, -1);
    if (skipped > 0) {
      if (!empty) skipped += 1;
      continue;
    }
    const name = body.match(/^[^\s]+/)?.[0] ?? "";
    const attributes = attributesOf(body, name.length);
    const parent = open[open.length - 1];
    if (attributes === null || parent === undefined) return null;
    let own: Map<string, string> | undefined;
    for (const [key, value] of attributes) {
      if (key !== "xmlns" && !key.startsWith("xmlns:")) continue;
      own ??= new Map(parent.scope);
      own.set(key === "xmlns" ? "" : key.slice("xmlns:".length), value);
    }
    const scope: Scope = own ?? parent.scope;
    const identity = resolve(name, scope, true);
    if (identity === null) return null;
    if (identity === BPMN_DIAGRAM) {
      if (!empty) skipped = 1;
      continue;
    }
    const entries: string[] = [];
    for (const [key, raw] of attributes) {
      if (key === "xmlns" || key.startsWith("xmlns:")) continue;
      const attribute = resolve(key, scope, false);
      if (attribute === null) return null;
      const normalized = raw.trim().replace(/\s+/g, " ");
      const value = isQNameAttribute(identity, attribute)
        ? (resolve(normalized, scope, true) ?? normalized)
        : raw;
      entries.push(`${attribute}=${JSON.stringify(value)}`);
    }
    const element: XmlElement = {
      name: identity,
      start: `${identity} ${entries.sort().join(" ")}`,
      scope,
      children: [],
      text: [""],
    };
    if (empty) addChild(parent, element);
    else open.push(element);
  }
  return open.length === 1 && skipped === 0 ? digestOf(root) : null;
}
/** Worker-only: one bounded task parses only the selected immutable XML pairs, without compiling. */
export async function compareDiagramPairs(
  pairs: readonly CompareDiagramPair[],
): Promise<CompareDiagramChange[]> {
  const parsed = new Map<string, Promise<BpmnParseResult>>();
  const parse = (xml: string) => {
    let result = parsed.get(xml);
    if (result === undefined) {
      result = parseBpmn(xml);
      parsed.set(xml, result);
    }
    return result;
  };
  const result: CompareDiagramChange[] = [];
  const outsideDi = new Map<string, string | null>();
  const nonDi = (xml: string) => {
    let value = outsideDi.get(xml);
    if (value === undefined) {
      // An unreadable form never compares equal: the change stays visible.
      value = nonDiXml(xml) ?? `unreadable:${xml}`;
      outsideDi.set(xml, value);
    }
    return value;
  };
  const canonical = new WeakMap<BpmnDocument, string>();
  const shape = (document: BpmnDocument) => {
    let value = canonical.get(document);
    if (value === undefined) {
      value = canonicalNonDi(document);
      canonical.set(document, value);
    }
    return value;
  };
  for (const pair of pairs) {
    const { process, beforePath, bpmnFile, before: from, after: to } = pair;
    const [old, next] = await Promise.all([
      from === undefined ? undefined : parse(from),
      to === undefined ? undefined : parse(to),
    ]);
    const safeBefore = from !== undefined && isSafeRelativePath(beforePath);
    const common = {
      process,
      ...(safeBefore && beforePath !== bpmnFile ? { beforeBpmnFile: beforePath } : {}),
    };
    if (
      !isSafeRelativePath(bpmnFile) ||
      (from !== undefined && !safeBefore) ||
      next?.ok !== true ||
      (from !== undefined && old?.ok !== true)
    ) {
      result.push({
        ...common,
        ...(isSafeRelativePath(bpmnFile) ? { bpmnFile: bpmnFile } : {}),
        file: to === undefined ? "deleted" : from === undefined ? "added" : "modified",
        comparison: "unavailable",
      });
      continue;
    }
    const beforeDocument = old?.ok ? old.document : EMPTY;
    if (!structural(diffBpmn(beforeDocument, next.document))) {
      if (
        shape(beforeDocument) !== shape(next.document) ||
        (from !== undefined && to !== undefined && nonDi(from) !== nonDi(to))
      ) {
        // The existing diff cannot describe this non-DI change: a parsed one, or one the parsed
        // document leaves out (a timer, a condition). No fabricated marks/zero.
        result.push({
          ...common,
          bpmnFile: bpmnFile,
          file: from === undefined ? "added" : "modified",
          comparison: "unavailable",
        });
      }
      continue;
    }
    result.push({
      ...common,
      bpmnFile: bpmnFile,
      file: from === undefined ? "added" : "modified",
      comparison: "available",
    });
  }
  return result.sort((a, b) =>
    (a.bpmnFile ?? "") < (b.bpmnFile ?? "")
      ? -1
      : (a.bpmnFile ?? "") > (b.bpmnFile ?? "")
        ? 1
        : compareElementKeys(a.process, b.process),
  );
}
