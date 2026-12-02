/** Detached SVG only. Never operates on the viewer's live SVG. */
import type { ExportPalette } from "@c4visual/views/export";

export const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";
const XML_NS = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";
const ELEMENTS = new Set([
  "svg",
  "g",
  "defs",
  "marker",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "title",
  "desc",
  "clipPath",
  "mask",
  "pattern",
  "linearGradient",
  "radialGradient",
  "stop",
  "use",
  "a",
]);
const PINNED_DOCTYPE =
  '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">';
export const EXPORT_FONT = "IBM Plex Sans, system-ui, sans-serif";

/** bpmn-js's pinned SVG1.1 declaration is removed before parsing; every other DTD is refused. */
export function parseExportSvg(raw: string): SVGSVGElement {
  if (raw.length > 16 * 1024 * 1024) throw new Error("BPMN SVG exceeds the export limit");
  const clean = raw.replace(PINNED_DOCTYPE, "");
  if (/<!DOCTYPE|<!ENTITY/i.test(clean)) throw new Error("BPMN SVG must not contain a DTD");
  // Bound parser allocation too, not only the constructed tree. Every valid opening tag
  // starts here; the existing byte bound keeps this scan bounded as well.
  let openings = 0;
  for (const _opening of clean.matchAll(/<(?![!?/])/g)) {
    if (++openings > 200_000) throw new Error("BPMN SVG has too many elements");
  }
  const doc = new DOMParser().parseFromString(clean, "image/svg+xml");
  const root = doc.documentElement;
  if (
    doc.querySelector("parsererror") ||
    root.localName !== "svg" ||
    root.namespaceURI !== SVG_NS
  ) {
    throw new Error("Invalid BPMN SVG");
  }
  return root as unknown as SVGSVGElement;
}

/** Keep original vectors, but deny active content, foreign namespaces and external resources. */
export function prepareExportSvg(svg: SVGSVGElement, palette: ExportPalette): void {
  const elements = [svg, ...svg.querySelectorAll("*")];
  if (elements.length > 200_000) throw new Error("BPMN SVG has too many elements");
  for (const element of elements) {
    if (element.namespaceURI !== SVG_NS || !ELEMENTS.has(element.localName)) {
      throw new Error(`Unsupported SVG element: ${element.localName}`);
    }
    for (const attribute of [...element.attributes]) {
      const { name, localName, namespaceURI } = attribute;
      if (
        /^on/i.test(localName) ||
        localName === "base" ||
        (namespaceURI !== null &&
          namespaceURI !== XLINK_NS &&
          namespaceURI !== XML_NS &&
          namespaceURI !== XMLNS_NS)
      ) {
        throw new Error(`Unsafe SVG attribute: ${name}`);
      }
      const value = resolveTokens(attribute.value, palette);
      if (
        localName === "href" &&
        !/^#[^\s]+$/.test(value) &&
        !(element.localName === "a" && /^https?:\/\/bpmn\.io\/?$/.test(value))
      ) {
        throw new Error("External SVG reference");
      }
      if (
        (localName === "style" ||
          /^(?:fill|stroke|filter|mask|clip-path|marker.*|cursor)$/.test(localName)) &&
        /[\\]|\/\*/.test(value)
      )
        throw new Error("Escaped SVG resource syntax");
      // Presentation attributes (fill/stroke/filter/mask...) are resources too, not just style.
      if (
        /(?:@import|expression\s*\(|javascript\s*:|data\s*:)/i.test(value) ||
        [...value.matchAll(/url\s*\(([^)]*)\)/gi)].some(
          (match) => !/^['"]?#[\w:.-]+['"]?$/.test((match[1] ?? "").trim()),
        )
      ) {
        throw new Error("External SVG resource");
      }
      if (/url\s*\(/i.test(value.replace(/url\s*\([^)]*\)/gi, ""))) {
        throw new Error("Malformed SVG resource");
      }
      if (namespaceURI === null && (name === "xmlns" || name.startsWith("xmlns:"))) {
        element.removeAttribute(name);
        element.setAttributeNS(XMLNS_NS, name, value);
      } else element.setAttributeNS(namespaceURI, name, value);
    }
    // Text keeps the library's coordinates and line breaks, but never an external font name.
    if (element.localName === "text" || element.localName === "tspan") {
      (element as SVGElement).style.fontFamily = EXPORT_FONT;
    }
    // diagram-js's invisible hit boxes/outlines rely on external CSS, absent in a standalone SVG.
    if (element.classList.contains("djs-hit") || element.classList.contains("djs-outline")) {
      (element as SVGElement).style.display = "none";
    }
  }
}

function resolveTokens(value: string, palette: ExportPalette): string {
  const result = value.replace(/var\(\s*--c4v-([\w-]+)\s*\)/g, (_whole, name: string) => {
    if (name === "font-sans") return EXPORT_FONT;
    if (!Object.hasOwn(palette, name)) throw new Error(`Unknown SVG token: ${name}`);
    return palette[name as keyof ExportPalette];
  });
  if (/var\s*\(/i.test(result)) throw new Error("Unresolved SVG token");
  return result;
}

export function svgElement<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  name: K,
  attrs: Readonly<Record<string, string | number>> = {},
): SVGElementTagNameMap[K] {
  const element = doc.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  return element;
}

export function finite(value: number): number {
  if (!Number.isFinite(value) || Math.abs(value) > 10_000_000)
    throw new Error("Invalid SVG geometry");
  return value;
}
export function rounded(value: number): number {
  return Math.round(finite(value) * 1000) / 1000;
}

/** Deterministic standalone IDs: retain data-element-id, rewrite only local SVG references. */
export function canonicalizeSvgIds(svg: SVGSVGElement): void {
  const ids = new Map<string, string>();
  const elements = [svg, ...svg.querySelectorAll("*")];
  for (const element of elements) {
    const id = element.getAttribute("id");
    if (id === null) continue;
    if (ids.has(id)) throw new Error("Duplicate SVG identifier");
    ids.set(id, `c4v-vector-${ids.size}`);
  }
  const target = (id: string): string => {
    const value = ids.get(id);
    if (value === undefined) throw new Error("Missing local SVG reference");
    return value;
  };
  for (const element of elements) {
    for (const attribute of [...element.attributes]) {
      let value = attribute.value;
      if (attribute.localName === "id") value = target(value);
      else if (attribute.localName === "href" && value.startsWith("#"))
        value = `#${target(value.slice(1))}`;
      else
        value = value.replace(
          /url\(\s*['"]?#([\w:.-]+)['"]?\s*\)/gi,
          (_whole, id: string) => `url(#${target(id)})`,
        );
      attribute.value = value;
    }
  }
}
