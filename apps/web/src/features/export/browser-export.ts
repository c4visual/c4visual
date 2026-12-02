import type { SvgExport } from "@c4visual/views/export";

/** Bounded 2x rasterization. Large pictures still have the lossless SVG/print paths. */
export const MAX_RASTER_SIDE = 16384;
export const MAX_RASTER_PIXELS = 64_000_000;
const SVG_NS = "http://www.w3.org/2000/svg";

export function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const revoke = URL.revokeObjectURL.bind(URL);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // Keep the URL alive through the download gesture's task (also Safari).
  setTimeout(() => revoke(url), 0);
}
function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
/** The app already serves these unmodified OFL faces from its own origin. */
/** The editor's Plex Mono SemiBold and italic faces: no diagram uses them, so exports skip them. */
function editorOnlyFace(rule: CSSFontFaceRule): boolean {
  const { fontFamily, fontStyle, fontWeight } = rule.style;
  return fontStyle === "italic" || (fontFamily.includes("Mono") && fontWeight === "600");
}
function fontRules(): string[] {
  const found: string[] = [];
  const visit = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (
        rule.type === CSSRule.FONT_FACE_RULE &&
        (rule as CSSFontFaceRule).style.fontFamily.includes("IBM Plex") &&
        !editorOnlyFace(rule as CSSFontFaceRule)
      )
        found.push(rule.cssText);
      else if ("cssRules" in rule) visit((rule as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    if (sheet.href !== null && new URL(sheet.href, location.href).origin !== location.origin)
      continue;
    visit(sheet.cssRules);
  }
  if (found.length === 0) throw new Error("Export fonts are unavailable");
  return found;
}
let embeddedFonts: Promise<string> | undefined;
/** SVG image contexts cannot load outside resources; inline only the existing same-origin fonts. */
export function exportFontCss(): Promise<string> {
  embeddedFonts ??= Promise.all(
    fontRules().map(async (rule) => {
      const urls = [...rule.matchAll(/url\(["']?([^"')]+)["']?\)/gu)];
      let css = rule;
      for (const match of urls) {
        const url = new URL(match[1] ?? "", location.href);
        if (url.origin !== location.origin) throw new Error("Export fonts must be same-origin");
        const response = await fetch(url, { credentials: "same-origin" });
        if (!response.ok) throw new Error("Export font could not be read");
        const bytes = new Uint8Array(await response.arrayBuffer());
        css = css.replace(match[0], `url("data:font/woff2;base64,${base64(bytes)}")`);
      }
      return css;
    }),
  )
    .then((rules) => rules.join("\n"))
    .catch((error: unknown) => {
      embeddedFonts = undefined;
      throw error;
    });
  return embeddedFonts;
}
function hasExternalUrl(value: string): boolean {
  return [...value.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/giu)].some(
    (match) => !match[1]?.trim().startsWith("#"),
  );
}
function svgDocument(source: SvgExport, css: string): SVGSVGElement {
  const doc = new DOMParser().parseFromString(source.svg, "image/svg+xml");
  const root = doc.documentElement;
  if (
    root.localName !== "svg" ||
    root.namespaceURI !== SVG_NS ||
    doc.querySelector("parsererror") !== null
  )
    throw new Error("Export SVG is invalid");
  // Library-generated BPMN and our pure renderer are the only inputs. Fail closed on active content.
  for (const node of [root, ...root.querySelectorAll("*")]) {
    if (["script", "foreignObject", "iframe", "image", "animate", "set"].includes(node.localName))
      throw new Error("Export SVG contains active or external content");
    const css =
      node.localName === "style" ? (node.textContent ?? "") : (node.getAttribute("style") ?? "");
    if (/@import/iu.test(css) || hasExternalUrl(css))
      throw new Error("Export SVG contains external styles");
    for (const attribute of node.attributes) {
      if (hasExternalUrl(attribute.value))
        throw new Error("Export SVG contains an external paint or filter");
      if (attribute.name.toLowerCase().startsWith("on"))
        throw new Error("Export SVG contains an event handler");
      if (
        ["href", "xlink:href"].includes(attribute.name) &&
        !attribute.value.startsWith("#") &&
        !(
          node.localName === "a" &&
          ["https://bpmn.io", "https://bpmn.io/", "http://bpmn.io", "http://bpmn.io/"].includes(
            attribute.value,
          )
        )
      )
        throw new Error("Export SVG contains an external resource");
    }
  }
  const style = doc.createElementNS(SVG_NS, "style");
  style.textContent = css;
  root.prepend(style);
  return root as unknown as SVGSVGElement;
}
export async function rasterizeSvg(source: SvgExport): Promise<Blob> {
  const width = Math.ceil(source.width * 2),
    height = Math.ceil(source.height * 2);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_RASTER_SIDE ||
    height > MAX_RASTER_SIDE ||
    width * height > MAX_RASTER_PIXELS
  )
    throw new Error("Export picture exceeds the raster limit");
  const root = svgDocument(source, await exportFontCss());
  const background = root.querySelector(":scope > rect")?.getAttribute("fill");
  if (background === undefined || background === null || !/^#[0-9a-f]{6}$/iu.test(background))
    throw new Error("Export requires an opaque canonical frame background");
  const data = new XMLSerializer().serializeToString(root);
  const image = new Image();
  const loaded = new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Export picture could not be rendered"));
  });
  image.src = `data:image/svg+xml;base64,${base64(new TextEncoder().encode(data))}`;
  await loaded;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("Canvas is unavailable");
  // Fractional SVG viewports can anti-alias the outer image rows to alpha254. The frame is
  // intentionally opaque: cover the entire integer canvas with that same validated palette.
  context.fillStyle = background;
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob === null ? reject(new Error("PNG is unavailable")) : resolve(blob)),
      "image/png",
    ),
  );
}

/** CSS pixels are 3/4 physical point. Round the requested paper up and add one point so
 * browser paper-unit conversion cannot clip a fractional SVG viewport. The declared guard is
 * under 2pt; no margins, scaling, PDF rewriting or tolerance changes. */
export function printPageSize(source: SvgExport): {
  readonly width: number;
  readonly height: number;
} {
  if (
    !Number.isFinite(source.width) ||
    !Number.isFinite(source.height) ||
    source.width <= 0 ||
    source.height <= 0
  )
    throw new Error("Export size is invalid");
  return { width: Math.ceil(source.width * 0.75) + 1, height: Math.ceil(source.height * 0.75) + 1 };
}

/** One custom-sized print page; the browser's dialog offers Save as PDF. No PDF service or library. */
export async function printSvg(source: SvgExport, fileName: string): Promise<void> {
  const page = printPageSize(source);
  const frame = document.createElement("iframe");
  frame.title = fileName;
  frame.setAttribute("data-view-export-print", "");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;width:1px;height:1px;left:-10000px;border:0";
  document.body.append(frame);
  try {
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (doc === null || win === null) throw new Error("Print is unavailable");
    doc.title = fileName;
    const style = doc.createElement("style");
    style.textContent = `@page{size:${page.width}pt ${page.height}pt;margin:0}html,body{margin:0;padding:0;width:${source.width}px;height:${source.height}px}svg{display:block;width:${source.width}px;height:${source.height}px;break-inside:avoid;print-color-adjust:exact}`;
    doc.head.append(style);
    doc.body.append(doc.importNode(svgDocument(source, fontRules().join("\n")), true));
    await doc.fonts.ready;
    win.addEventListener("afterprint", () => frame.remove(), { once: true });
    win.print();
  } catch (error) {
    frame.remove();
    throw error;
  }
}
