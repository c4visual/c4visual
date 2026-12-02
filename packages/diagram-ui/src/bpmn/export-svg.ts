import { exportPalette, type SvgExport, textWidth } from "@c4visual/views/export";
import { type ExportBounds, union, vectorDecoration } from "./export-decoration";
import {
  canonicalizeSvgIds,
  EXPORT_FONT,
  finite,
  parseExportSvg,
  prepareExportSvg,
  rounded,
  svgElement,
} from "./export-svg-safety";
import type { BpmnTaskOverlay } from "./overlay-model";
import type { BpmnViewHandle } from "./types";
import type { BpmnJsInstance, CanvasService, ElementRegistryService } from "./viewer-services";

export interface BpmnExportSource {
  readonly viewer: BpmnJsInstance & { saveSVG(): Promise<{ svg?: string }> };
  readonly host: HTMLElement;
  readonly legend: HTMLElement | null;
  readonly slots: ReadonlyMap<string, HTMLElement>;
  readonly overlays: readonly BpmnTaskOverlay[];
  readonly highlighted: readonly string[];
  readonly current: () => boolean;
}

/**
 * Own bpmn-js saveSVG vectors, with detached vector copies of committed HTML decorations.
 * bpmn-js synchronously hides its outline while measuring, restoring that class in finally.
 * We never change the live import, selection, viewport, SVG attributes or overlay DOM.
 */
export async function exportBpmnSvg(
  source: BpmnExportSource,
  options: Parameters<BpmnViewHandle["saveSVG"]>[0],
): Promise<SvgExport> {
  const { viewer, host } = source;
  const theme = options.theme;
  const palette = exportPalette(theme, options.accent);
  const metadata = { ...options.metadata };
  const canvas = viewer.get<CanvasService>("canvas");
  const root = canvas.getRootElement();
  const check = () => {
    if (!source.current() || canvas.getRootElement() !== root) {
      throw new Error("The BPMN export source changed; export the current diagram again");
    }
  };
  check();
  // Same installed Plex faces as the displayed diagram, with no remote font or render request.
  if (host.ownerDocument.fonts !== undefined) await host.ownerDocument.fonts.ready;
  check();
  const { svg: raw } = await viewer.saveSVG();
  check();
  if (raw === undefined) throw new Error("BPMN viewer returned no SVG");
  const diagram = parseExportSvg(raw);
  prepareExportSvg(diagram, palette);
  const viewBox = (diagram.getAttribute("viewBox") ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (viewBox.length !== 4) throw new Error("BPMN SVG has no viewBox");
  const [x = 0, y = 0, width = 0, height = 0] = viewBox.map(finite);
  if (width <= 0 || height <= 0) throw new Error("BPMN SVG is empty");
  let bounds: ExportBounds = { x, y, width, height };
  const doc = diagram.ownerDocument;
  const registry = viewer.get<ElementRegistryService>("elementRegistry");
  const decorations: SVGGElement[] = [];
  // Avoid collisions with an authored/imported SVG ID, then normalize all IDs at the end.
  let prefix = "c4v-export-";
  const existingIds = [...diagram.querySelectorAll("[id]")].map((element) => element.id);
  while (existingIds.some((id) => id.startsWith(prefix))) prefix += "_";
  for (const [index, overlay] of source.overlays.entries()) {
    if (canvas.findRoot(overlay.id) !== root) continue;
    const element = registry.get(overlay.id);
    const slot = source.slots.get(overlay.id);
    if (
      slot === undefined ||
      element?.x === undefined ||
      element.y === undefined ||
      !slot.isConnected
    ) {
      throw new Error("BPMN badges are not committed");
    }
    const slotWidth = slot.getBoundingClientRect().width;
    if (slotWidth <= 0 || overlay.width <= 0) throw new Error("BPMN badges are not visible");
    const item = vectorDecoration(
      slot,
      doc,
      palette,
      {
        x: element.x,
        y: element.y,
        scale: slotWidth / overlay.width,
      },
      `${prefix}task-${index}`,
    );
    decorations.push(item.node);
    bounds = union(bounds, item.bounds);
  }
  // Inline wrapper CSS marker rules, in their existing precedence, on the original vectors.
  const byId = new Map(source.overlays.map((overlay) => [overlay.id, overlay]));
  const highlights = new Set(source.highlighted);
  for (const group of diagram.querySelectorAll<SVGGElement>(".djs-element")) {
    const id = group.getAttribute("data-element-id") ?? "";
    const visual = group.querySelector<SVGElement>(":scope > .djs-visual > :first-child");
    if (visual === null) continue;
    const item = byId.get(id);
    const set = (name: string, value: string) => visual.style.setProperty(name, value);
    if (group.classList.contains("c4v-bpmn-lane")) {
      set("fill", palette.lane);
      set("stroke", palette["border-control"]);
    }
    if (item?.unmapped || item?.severity === "info") {
      set("fill", palette["info-card"]);
      set("stroke", palette["info-card-border"]);
    }
    if (item && item.changes.length > 0) set("stroke", palette.text);
    if (item?.severity === "warning") {
      set("fill", palette["warning-card"]);
      set("stroke", palette["warning-line"]);
    }
    if (item?.severity === "error") {
      set("fill", palette["error-bg"]);
      set("stroke", palette["error-line"]);
    }
    if (highlights.has(id)) {
      for (const path of group.querySelectorAll<SVGElement>(":scope > .djs-visual > path")) {
        path.style.setProperty("stroke", palette["accent-line"]);
        path.style.setProperty("stroke-width", "2px");
      }
      if (group.classList.contains("djs-shape")) {
        set("stroke", palette["accent-line"]);
        set("stroke-width", "2px");
      }
    }
  }
  for (const label of diagram.querySelectorAll<SVGElement>(".djs-label"))
    label.style.textRendering = "geometricPrecision";
  const footer = `${metadata.company} · ${metadata.view} · ${metadata.ref} · ${metadata.asOf} ${metadata.commit} · ${metadata.date}`;
  const pad = 24;
  const footerWidth = Math.ceil(textWidth(footer, 12, "regular"));
  const legend =
    source.legend === null
      ? undefined
      : vectorDecoration(source.legend, doc, palette, { x: 0, y: 0, scale: 1 }, `${prefix}legend`);
  const bodyWidth = Math.max(bounds.width, legend?.bounds.width ?? 0, footerWidth);
  const legendHeight = legend === undefined ? 0 : legend.bounds.height + 16;
  const resultWidth = rounded(bodyWidth + pad * 2);
  const resultHeight = rounded(bounds.height + legendHeight + pad * 2 + 64 + 40);
  const outer = svgElement(doc, "svg", {
    xmlns: "http://www.w3.org/2000/svg",
    width: resultWidth,
    height: resultHeight,
    viewBox: `0 0 ${resultWidth} ${resultHeight}`,
    role: "img",
  });
  const title = svgElement(doc, "title");
  title.textContent = `${metadata.company} · ${metadata.view}`;
  const desc = svgElement(doc, "desc");
  desc.textContent = footer;
  outer.append(
    title,
    desc,
    svgElement(doc, "rect", { width: resultWidth, height: resultHeight, fill: palette.surface }),
  );
  const content = svgElement(doc, "g", {
    transform: `translate(${rounded(pad - bounds.x)} ${rounded(pad - bounds.y)})`,
  });
  // Preserve the library's own coordinate system; the encompassing frame includes badge overhang.
  diagram.setAttribute("x", String(x));
  diagram.setAttribute("y", String(y));
  diagram.setAttribute("width", String(width));
  diagram.setAttribute("height", String(height));
  diagram.setAttribute("overflow", "visible");
  content.append(diagram, ...decorations);
  outer.append(content);
  let nextY = pad + bounds.height + 16;
  if (legend !== undefined) {
    legend.node.setAttribute(
      "transform",
      `translate(${rounded(pad - legend.bounds.x)} ${rounded(nextY - legend.bounds.y)})`,
    );
    outer.append(legend.node);
    nextY += legendHeight;
  }
  const originalLogo = host.querySelector<SVGSVGElement>(".bjs-powered-by svg");
  if (originalLogo === null) throw new Error("The required bpmn.io watermark is missing");
  const logo = doc.importNode(originalLogo, true);
  // The actual logo's own viewBox and paths are retained, independent of browser layout scale.
  const logoWidth = Number.parseFloat(logo.getAttribute("width") ?? "") || 53;
  const logoHeight = Number.parseFloat(logo.getAttribute("height") ?? "") || 16;
  logo.setAttribute("x", String(resultWidth - pad - logoWidth - 4));
  logo.setAttribute("y", String(nextY + 2));
  logo.setAttribute("width", String(logoWidth));
  logo.setAttribute("height", String(logoHeight));
  if (theme === "dark")
    outer.append(
      svgElement(doc, "rect", {
        x: resultWidth - pad - logoWidth - 8,
        y: nextY,
        width: logoWidth + 8,
        height: logoHeight + 4,
        fill: palette["text-2"],
        rx: 4,
      }),
    );
  const watermark = svgElement(doc, "a", { href: "https://bpmn.io" });
  watermark.append(logo);
  outer.append(watermark);
  const footerText = svgElement(doc, "text", {
    x: pad,
    y: rounded(resultHeight - pad),
    fill: palette["text-2"],
    "font-family": EXPORT_FONT,
    "font-size": 12,
  });
  footerText.textContent = footer;
  outer.append(footerText);
  prepareExportSvg(outer, palette);
  check();
  canonicalizeSvgIds(outer);
  const serialized = new XMLSerializer().serializeToString(outer);
  parseExportSvg(serialized); // Reject invalid XML text too, rather than hand out a broken document.
  return { svg: serialized, width: resultWidth, height: resultHeight };
}
