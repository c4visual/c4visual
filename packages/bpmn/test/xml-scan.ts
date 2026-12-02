// A small namespace-aware XML scanner for the round-trip tests: it reads the trusted fixtures (and
// bpmn-moddle's output of them) without a DOM or another dependency. Not a validating parser; it
// knows elements, attributes, text, comments, CDATA and processing instructions.

const XML_NS = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";

/** The namespaces of BPMN 2.0 itself: everything else in a file is a vendor extension. */
export const BPMN_NAMESPACES: ReadonlySet<string> = new Set([
  "http://www.omg.org/spec/BPMN/20100524/MODEL",
  "http://www.omg.org/spec/BPMN/20100524/DI",
  "http://www.omg.org/spec/DD/20100524/DC",
  "http://www.omg.org/spec/DD/20100524/DI",
]);

export interface XmlAttribute {
  /** Namespace URI; `""` for an unprefixed attribute. */
  readonly ns: string;
  readonly local: string;
  readonly value: string;
}

export interface XmlElement {
  readonly ns: string;
  readonly local: string;
  /** Attributes without the `xmlns` declarations. */
  readonly attributes: readonly XmlAttribute[];
  /** The `id` of the element itself or of its nearest ancestor that has one. */
  readonly owner: string;
  /** Its own text and CDATA (not its children's), whitespace collapsed. */
  text: string;
}

export interface XmlScan {
  /** Elements in document order. */
  readonly elements: readonly XmlElement[];
  /** Every namespace URI an `xmlns` or `xmlns:prefix` attribute declares. */
  readonly namespaces: ReadonlySet<string>;
}

export function scanXml(xml: string): XmlScan {
  const elements: XmlElement[] = [];
  const namespaces = new Set<string>();
  const stack: { element: XmlElement; scope: ReadonlyMap<string, string> }[] = [];
  let scope: ReadonlyMap<string, string> = new Map([["xml", XML_NS]]);
  let i = 0;
  const skipPast = (end: string) => {
    const at = xml.indexOf(end, i);
    if (at < 0) throw new Error(`Unterminated markup at ${i}`);
    const content = xml.slice(i, at);
    i = at + end.length;
    return content;
  };
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    const text = xml.slice(i, lt < 0 ? xml.length : lt);
    appendText(stack.at(-1)?.element, decode(text));
    if (lt < 0) break;
    i = lt;
    if (xml.startsWith("<?", i)) {
      skipPast("?>");
    } else if (xml.startsWith("<!--", i)) {
      skipPast("-->");
    } else if (xml.startsWith("<![CDATA[", i)) {
      i += "<![CDATA[".length;
      appendText(stack.at(-1)?.element, skipPast("]]>"));
    } else if (xml.startsWith("<!", i)) {
      skipPast(">");
    } else if (xml.startsWith("</", i)) {
      skipPast(">");
      const closed = stack.pop();
      if (closed === undefined) throw new Error(`Unexpected end tag at ${i}`);
      scope = stack.at(-1)?.scope ?? new Map([["xml", XML_NS]]);
    } else {
      i += 1;
      const tag = readTag(xml, i);
      i = tag.end;
      const local = new Map(scope);
      for (const [name, value] of tag.attributes) {
        if (name === "xmlns") local.set("", value);
        else if (name.startsWith("xmlns:")) local.set(name.slice("xmlns:".length), value);
        else continue;
        namespaces.add(value);
      }
      const resolve = (qname: string, isAttribute: boolean) => {
        const colon = qname.indexOf(":");
        if (colon < 0) return { ns: isAttribute ? "" : (local.get("") ?? ""), local: qname };
        const prefix = qname.slice(0, colon);
        const ns = local.get(prefix);
        if (ns === undefined) throw new Error(`Undeclared prefix ${prefix} in ${xml.slice(lt, i)}`);
        return { ns, local: qname.slice(colon + 1) };
      };
      const attributes = tag.attributes
        .filter(([name]) => name !== "xmlns" && !name.startsWith("xmlns:"))
        .map(([name, value]) => ({ ...resolve(name, true), value }))
        .filter((attribute) => attribute.ns !== XMLNS_NS);
      const id = attributes.find((attribute) => attribute.ns === "" && attribute.local === "id");
      const element: XmlElement = {
        ...resolve(tag.name, false),
        attributes,
        owner: id?.value ?? stack.at(-1)?.element.owner ?? "",
        text: "",
      };
      elements.push(element);
      if (tag.selfClosing) continue;
      scope = local;
      stack.push({ element, scope });
    }
  }
  if (stack.length > 0) throw new Error("Unclosed elements at the end of the document");
  for (const element of elements) element.text = element.text.replace(/\s+/g, " ").trim();
  return { elements, namespaces };
}

function appendText(element: XmlElement | undefined, text: string) {
  if (element !== undefined) element.text += text;
}

interface Tag {
  readonly name: string;
  readonly attributes: readonly (readonly [string, string])[];
  readonly selfClosing: boolean;
  /** Index after the closing `>`. */
  readonly end: number;
}

function readTag(xml: string, start: number): Tag {
  const isSpace = (c: string | undefined) => c === " " || c === "\t" || c === "\n" || c === "\r";
  let i = start;
  while (i < xml.length && !isSpace(xml[i]) && xml[i] !== ">" && xml[i] !== "/") i++;
  const name = xml.slice(start, i);
  const attributes: (readonly [string, string])[] = [];
  for (;;) {
    while (isSpace(xml[i])) i++;
    if (xml.startsWith("/>", i)) return { name, attributes, selfClosing: true, end: i + 2 };
    if (xml[i] === ">") return { name, attributes, selfClosing: false, end: i + 1 };
    const eq = xml.indexOf("=", i);
    if (eq < 0) throw new Error(`Malformed attribute in <${name}>`);
    const attributeName = xml.slice(i, eq).trim();
    i = eq + 1;
    while (isSpace(xml[i])) i++;
    const quote = xml[i];
    if (quote !== '"' && quote !== "'") throw new Error(`Unquoted attribute in <${name}>`);
    const close = xml.indexOf(quote, i + 1);
    if (close < 0) throw new Error(`Unterminated attribute in <${name}>`);
    attributes.push([attributeName, decode(xml.slice(i + 1, close))]);
    i = close + 1;
  }
}

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_, entity: string) => {
    if (entity.startsWith("#x")) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith("#")) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[entity] ?? "";
  });
}

/**
 * Every vendor extension of a document as one line each, sorted: elements in a namespace other
 * than BPMN's (with their attributes and text) and attributes in such a namespace on any element.
 * Each line names the id of the element (or its nearest ancestor with one) it belongs to.
 */
export function vendorExtensions(scan: XmlScan): readonly string[] {
  const foreign = (ns: string) => ns !== "" && !BPMN_NAMESPACES.has(ns);
  const attribute = (a: XmlAttribute) => `${a.ns === "" ? "" : `{${a.ns}}`}${a.local}=${a.value}`;
  const lines: string[] = [];
  for (const element of scan.elements) {
    if (foreign(element.ns)) {
      const attributes = element.attributes.map(attribute).sort();
      lines.push(
        `${element.owner}: <{${element.ns}}${element.local} ${attributes.join(" ")}> ${element.text}`,
      );
      continue;
    }
    for (const a of element.attributes) {
      if (foreign(a.ns))
        lines.push(`${element.owner}: {${element.ns}}${element.local} @${attribute(a)}`);
    }
  }
  return lines.sort();
}

/** Namespace URIs `output` declares that `input` does not, sorted. */
export function addedNamespaces(input: string, output: string): readonly string[] {
  const before = scanXml(input).namespaces;
  return [...scanXml(output).namespaces].filter((ns) => !before.has(ns)).sort();
}
