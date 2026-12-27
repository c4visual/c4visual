import { type ExportPalette, textWidth } from "@c4visual/views/export";
import { EXPORT_FONT, finite, prepareExportSvg, rounded, svgElement } from "./export-svg-safety";

export interface ExportBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface VectorDecoration {
  readonly node: SVGGElement;
  readonly bounds: ExportBounds;
}

/**
 * Reads committed HTML badge geometry without changing the viewer. The DOM supplies the actual
 * flex/truncation boxes; detached SVG supplies vector text/icons in the requested token palette.
 * `origin` cancels viewer pan/zoom: the slot's upper-left is its registry element's DI position.
 */
export function vectorDecoration(
  source: HTMLElement,
  doc: Document,
  palette: ExportPalette,
  origin: { readonly x: number; readonly y: number; readonly scale: number },
  prefix: string,
): VectorDecoration {
  const base = source.getBoundingClientRect();
  const scale = finite(origin.scale);
  if (scale <= 0) throw new Error("BPMN badges have no rendered scale");
  let bounds: ExportBounds | undefined;
  let clipId = 0;
  // `shift`: how far left the content of a row moves in the export, in screen pixels: the room of
  // the skipped elements before it on its line (#425).
  const local = (rect: DOMRect, shift = 0): ExportBounds => ({
    x: finite(origin.x + (rect.x - shift - base.x) / scale),
    y: finite(origin.y + (rect.y - base.y) / scale),
    width: finite(rect.width / scale),
    height: finite(rect.height / scale),
  });
  const add = (box: ExportBounds) => {
    if (box.width > 0 && box.height > 0) bounds = union(bounds, box);
  };
  const root = svgElement(doc, "g");
  const visit = (
    element: Element,
    parent: SVGElement,
    clipped?: ExportBounds,
    shift = 0,
    freed = 0,
  ) => {
    if (skipped(element)) return;
    const rect = local(element.getBoundingClientRect(), shift);
    // A truncated label after a skipped chip takes back the room it lost to it, as far as its
    // text needs (`freed`: that room in screen pixels).
    if (freed > 0 && element.classList.contains("truncate")) {
      rect.width += Math.min(freed / scale, overflowOf(element, rect));
    }
    if (element !== source && (rect.width <= 0 || rect.height <= 0)) return;
    const group = svgElement(doc, "g");
    parent.append(group);
    let clip = clipped;
    if (element.classList.contains("overflow-hidden") || element.classList.contains("truncate")) {
      clip = intersect(clipped, rect);
      const id = `c4v-export-${prefix}-clip-${clipId++}`;
      const path = svgElement(doc, "clipPath", { id });
      path.append(svgElement(doc, "rect", attributes(clip)));
      group.append(path);
      group.setAttribute("clip-path", `url(#${id})`);
    }
    if (element.namespaceURI === "http://www.w3.org/2000/svg") {
      const icon = doc.importNode(element, true) as SVGSVGElement;
      for (const name of ["class", "style", "aria-hidden"]) icon.removeAttribute(name);
      for (const [name, value] of Object.entries(attributes(rect)))
        icon.setAttribute(name, String(value));
      icon.setAttribute("color", color(element, "text", palette));
      prepareExportSvg(icon, palette);
      group.append(icon);
      add(intersect(clip, rect));
      return;
    }
    const background = ownColor(element, "bg", palette);
    const border = element.classList.contains("border")
      ? ownColor(element, "border", palette)
      : undefined;
    if (background !== undefined || border !== undefined) {
      group.setAttribute(
        "data-badge",
        element.getAttribute("data-chip") ?? element.getAttribute("data-severity") ?? "chip",
      );
      group.append(
        svgElement(doc, "rect", {
          ...attributes(rect),
          rx: 4,
          fill: background ?? "none",
          stroke: border ?? "none",
          "stroke-width": border === undefined ? 0 : 1,
        }),
      );
      add(intersect(clip, rect));
    }
    // The room of a skipped child (such as the open comments chip, ADR-0044, or a step's documents) up to the
    // next shown sibling on its line, gap included: the siblings after it on that line move left
    // by it, so the export looks as if the chip had never been there.
    let room = 0;
    let line: number | undefined;
    // Skipped children beside each other give their room up to the same sibling: counted once.
    let freedFor: Element | undefined;
    const children = [...element.children];
    for (const child of element.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const box = (child as Element).getBoundingClientRect();
        if (line !== undefined && box.y !== line) room = 0;
        if (skipped(child as Element)) {
          const next = children
            .slice(children.indexOf(child as Element) + 1)
            .find((sibling) => !skipped(sibling));
          const nextBox = next?.getBoundingClientRect();
          if (
            next !== freedFor &&
            nextBox !== undefined &&
            nextBox.y === box.y &&
            nextBox.x > box.x
          ) {
            freedFor = next;
            room += nextBox.x - box.x;
            line = box.y;
          }
          continue;
        }
        visit(child as Element, group, widen(clip, room / scale), shift + room, freed + room);
      } else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) {
        const range = source.ownerDocument.createRange();
        range.selectNodeContents(child);
        for (const run of textRuns(child as Text, range)) {
          const textRect = local(run.rect, shift);
          if (textRect.width <= 0 || textRect.height <= 0) continue;
          const style = getComputedStyle(element);
          const fontSize = Number.parseFloat(style.fontSize) || 12;
          const weight =
            style.fontWeight === "600" || element.closest(".font-semibold")
              ? "semibold"
              : "regular";
          const available =
            clip === undefined ? textRect.width : Math.max(0, clip.x + clip.width - textRect.x);
          const width = Math.min(textRect.width, available);
          const label = run.text;
          // A fully visible real Range already fits. Conservative Plex metrics are used only
          // when that actual range crosses the clipping box, to draw its visible ellipsis.
          const shown =
            element.closest(".truncate") === null || textRect.width <= available + 0.01
              ? label
              : ellipsis(label, available, fontSize, weight);
          if (shown === "") continue;
          const text = svgElement(doc, "text", {
            x: rounded(textRect.x),
            y: rounded(textRect.y + (textRect.height - fontSize) / 2 + fontSize * 0.8),
            fill: color(element, "text", palette),
            "font-family": EXPORT_FONT,
            "font-size": fontSize,
            "font-weight": weight === "semibold" ? 600 : 400,
          });
          text.textContent = shown;
          if (shown !== label) {
            const title = svgElement(doc, "title");
            title.textContent = label;
            text.append(title);
          }
          group.append(text);
          add(intersect(clip, { ...textRect, width }));
        }
      }
    }
  };
  visit(source, root);
  return { node: root, bounds: bounds ?? { x: origin.x, y: origin.y, width: 0, height: 0 } };
}

function ownColor(element: Element, prefix: string, palette: ExportPalette): string | undefined {
  for (const name of element.classList) {
    if (!name.startsWith(`${prefix}-`)) continue;
    const token = name.slice(prefix.length + 1);
    if (Object.hasOwn(palette, token)) return palette[token as keyof ExportPalette];
  }
  return undefined;
}
function color(element: Element, prefix: string, palette: ExportPalette): string {
  let current: Element | null = element;
  while (current !== null) {
    const value = ownColor(current, prefix, palette);
    if (value !== undefined) return value;
    current = current.parentElement;
  }
  return palette["text-2"];
}
function ellipsis(
  label: string,
  width: number,
  size: number,
  weight: "regular" | "semibold",
): string {
  if (textWidth(label, size, weight) <= width) return label;
  if (textWidth("…", size, weight) > width) return "";
  const chars = Array.from(label);
  let low = 0,
    high = chars.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (textWidth(`${chars.slice(0, middle).join("")}…`, size, weight) <= width) low = middle;
    else high = middle - 1;
  }
  return `${chars.slice(0, low).join("")}…`;
}
function attributes(box: ExportBounds): Record<string, number> {
  return {
    x: rounded(box.x),
    y: rounded(box.y),
    width: rounded(box.width),
    height: rounded(box.height),
  };
}
export function union(a: ExportBounds | undefined, b: ExportBounds): ExportBounds {
  if (a === undefined) return b;
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}
function intersect(a: ExportBounds | undefined, b: ExportBounds): ExportBounds {
  if (a === undefined) return b;
  const x = Math.max(a.x, b.x),
    y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
}

/** Only wrapped text needs per-glyph boxes; ordinary one-line chips use one DOM Range read. */
function textRuns(node: Text, range: Range): Array<{ text: string; rect: DOMRect }> {
  const text = node.data;
  if (typeof range.getClientRects !== "function" || range.getClientRects().length <= 1) {
    return [{ text, rect: range.getBoundingClientRect() }];
  }
  if (text.length > 20_000) throw new Error("Wrapped BPMN text exceeds the export limit");
  const runs: Array<{ text: string; rect: DOMRect }> = [];
  let offset = 0;
  for (const glyph of text) {
    range.setStart(node, offset);
    offset += glyph.length;
    range.setEnd(node, offset);
    const rect = range.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const last = runs.at(-1);
    if (last !== undefined && Math.abs(last.rect.y - rect.y) < 0.5) {
      last.text += glyph;
      last.rect = DOMRect.fromRect(union(last.rect, rect));
    } else runs.push({ text: glyph, rect });
  }
  return runs;
}

/** An element the export leaves out: buttons, hidden and screen-reader-only text, app data. */
function skipped(element: Element): boolean {
  return (
    element.localName === "button" ||
    element.hasAttribute("hidden") ||
    // Beside the drawing (open comments, ADR-0044; a step's documents, #561): never in an export.
    element.hasAttribute("data-export-skip") ||
    element.classList.contains("sr-only")
  );
}

/** `clip` reaching `extra` further right (a row whose skipped chip freed that room). */
function widen(clip: ExportBounds | undefined, extra: number): ExportBounds | undefined {
  return clip === undefined || extra <= 0 ? clip : { ...clip, width: clip.width + extra };
}

/**
 * How much wider a truncated element `rect` (export units) would be to show its whole text, with
 * the padding on its right as on its left: 0 when its text fits.
 */
function overflowOf(element: Element, rect: ExportBounds): number {
  const range = element.ownerDocument.createRange();
  range.selectNodeContents(element);
  const text = range.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  if (box.width <= 0 || text.width <= 0) return 0;
  const ratio = rect.width / box.width;
  const padding = Math.max(0, text.x - box.x);
  return Math.max(0, (text.width + 2 * padding - box.width) * ratio);
}
