import type { BrandLogoType } from "@c4visual/api-contract";

/** A PNG file's signature, then the length and type of its first chunk, which is `IHDR`. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const IHDR = [0x49, 0x48, 0x44, 0x52] as const;
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

function isPng(bytes: Uint8Array): boolean {
  return (
    bytes.length > 16 &&
    PNG_SIGNATURE.every((byte, index) => bytes[index] === byte) &&
    IHDR.every((byte, index) => bytes[12 + index] === byte)
  );
}

/**
 * The text after the XML prolog: an XML declaration, comments, processing instructions and a
 * document type declaration (with an internal subset), in any order, with white space between.
 * `null` when one of them is not closed.
 */
function afterProlog(text: string): string | null {
  let rest = text.replace(/^﻿/, "");
  for (;;) {
    rest = rest.trimStart();
    if (rest.startsWith("<?")) {
      const end = rest.indexOf("?>");
      if (end === -1) return null;
      rest = rest.slice(end + 2);
    } else if (rest.startsWith("<!--")) {
      const end = rest.indexOf("-->", 4);
      if (end === -1) return null;
      rest = rest.slice(end + 3);
    } else if (rest.startsWith("<!DOCTYPE")) {
      const subset = rest.indexOf("[");
      const close = rest.indexOf(">");
      const end = subset !== -1 && subset < close ? rest.indexOf("]", subset) : close;
      if (end === -1) return null;
      const after = rest.indexOf(">", end);
      if (after === -1) return null;
      rest = rest.slice(after + 1);
    } else {
      return rest;
    }
  }
}

function isSvg(bytes: Uint8Array): boolean {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  const root = afterProlog(text);
  if (root === null || !/^<svg[\s/>]/.test(root)) return false;
  const startTag = root.slice(0, root.indexOf(">") + 1);
  // Browsers draw an SVG as an image only in the SVG namespace; the end tag closes the document.
  return (
    startTag !== "" &&
    startTag.includes(SVG_NAMESPACE) &&
    (startTag.endsWith("/>") || /<\/svg\s*>\s*$/.test(root.replace(/<!--[\s\S]*?-->/g, "")))
  );
}

/**
 * The type of a logo file by its content, never its name: a PNG by its signature and
 * `IHDR` chunk, an SVG as UTF-8 text whose root element is `<svg>` in the SVG namespace. `null`
 * for anything else (a JPEG, an HTML page, an SVG with another root).
 */
export function logoTypeOf(bytes: Uint8Array): BrandLogoType | null {
  if (isPng(bytes)) return "image/png";
  if (isSvg(bytes)) return "image/svg+xml";
  return null;
}
