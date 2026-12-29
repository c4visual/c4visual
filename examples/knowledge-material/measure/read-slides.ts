// An own reader for PowerPoint files on the building blocks of packages/import (its zip package within
// limits, its XML parser, its relationships). A trial for #658, no product code.
// Run: node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/read-slides.ts [<file.pptx> …]
// Prints what it finds; without a file it reads the two decks of crm-slides/.

import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { OFFICE_DOCUMENT, readRelationships } from "../../../packages/import/src/ooxml";
import { parseXml, ZipPackage } from "../../../packages/import/src/zip-xml";

const NAMESPACES = {
  "http://schemas.openxmlformats.org/presentationml/2006/main": "p",
  "http://purl.oclc.org/ooxml/presentationml/main": "p",
  "http://schemas.openxmlformats.org/drawingml/2006/main": "a",
  "http://purl.oclc.org/ooxml/drawingml/main": "a",
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships": "r",
  "http://purl.oclc.org/ooxml/officeDocument/relationships": "r",
} as const;

interface Shape {
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  placed: boolean;
  lines: string[];
  rows: string[][];
  picture: boolean;
}

export interface Slide {
  readonly number: number;
  readonly title: string;
  readonly markdown: string;
  readonly notes: string;
  readonly hidden: boolean;
  /** Nothing but a picture: reported like a scanned page. */
  readonly pictureOnly: boolean;
  /** Texts outside the slide, which nobody who sees the slide reads. */
  readonly outside: number;
}

/** The shapes of a slide or a notes page, in the order of the file. */
function shapesOf(xml: string, part: string): { shapes: Shape[]; hidden: boolean } {
  const shapes: Shape[] = [];
  let shape: Shape | undefined;
  let hidden = false;
  let text: string | undefined;
  let level = 0;
  let inText = false;
  let row: string[] | undefined;
  let above: string[] = [];
  let merged = "";
  let span = 1;
  let cell = "";
  // The position of a group is the position of what it holds: enough to tell above from below.
  parseXml(xml, part, NAMESPACES, {
    open(name, attrs) {
      if (name === "p:sld") hidden = attrs().show === "0" || attrs().show === "false";
      else if (["p:sp", "p:pic", "p:graphicFrame"].includes(name)) {
        shape = {
          kind: "",
          ...{ x: 0, y: 0, width: 0, height: 0, placed: false },
          ...{ lines: [], rows: [], picture: name === "p:pic" },
        };
      } else if (name === "p:ph" && shape) shape.kind = attrs().type ?? "body";
      else if (name === "a:off" && shape && !shape.placed) {
        shape.x = Number(attrs().x);
        shape.y = Number(attrs().y);
        shape.placed = true;
      } else if (name === "a:ext" && shape && attrs().cx !== undefined && shape.width === 0) {
        shape.width = Number(attrs().cx);
        shape.height = Number(attrs().cy);
      } else if (name === "a:tr") row = [];
      else if (name === "a:tc") {
        const { hMerge, vMerge, gridSpan } = attrs();
        merged = vMerge === "1" ? "above" : hMerge === "1" ? "left" : "";
        span = Number(gridSpan ?? 1);
        cell = "";
      } else if (name === "a:p") {
        text = "";
        level = 0;
      } else if (name === "a:pPr") level = Number(attrs().lvl ?? 0);
      else if (name === "a:t") inText = true;
      else if (name === "a:br" && text !== undefined) text += " ";
    },
    text(value) {
      if (inText && text !== undefined) text += value;
    },
    close(name) {
      if (name === "a:t") inText = false;
      else if (name === "a:p" && text !== undefined) {
        if (row) cell += (cell === "" ? "" : " ") + text.trim();
        else if (text.trim() !== "") shape?.lines.push(`${"  ".repeat(level)}${text.trim()}`);
        text = undefined;
      } else if (name === "a:tc" && row) {
        // A merged cell repeats its value, to the right and downwards.
        if (merged === "above") row.push(above[row.length] ?? "");
        else if (merged === "") for (let at = 0; at < span; at++) row.push(cell);
      } else if (name === "a:tr" && row) {
        shape?.rows.push(row);
        above = row;
        row = undefined;
      } else if (["p:sp", "p:pic", "p:graphicFrame"].includes(name) && shape) {
        shapes.push(shape);
        shape = undefined;
      }
    },
  });
  return { shapes, hidden };
}

export function readSlides(data: Uint8Array): Slide[] {
  const pkg = new ZipPackage(data, { maxBytes: 64 * 1024 * 1024, maxFiles: 1 });
  const main = [...readRelationships(pkg, "").values()].find((one) =>
    one.type.endsWith(OFFICE_DOCUMENT),
  )?.target;
  if (main === undefined) throw new Error("No presentation");
  const order: string[] = [];
  let wide = 0;
  let high = 0;
  parseXml(pkg.read([main]).get(main) ?? "", main, NAMESPACES, {
    open(name, attrs) {
      if (name === "p:sldId") order.push(attrs()["r:id"] ?? "");
      if (name === "p:sldSz") {
        wide = Number(attrs().cx);
        high = Number(attrs().cy);
      }
    },
  });
  const parts = readRelationships(pkg, main);
  return order.map((id, index) => {
    const part = parts.get(id)?.target ?? "";
    const { shapes, hidden } = shapesOf(pkg.read([part]).get(part) ?? "", part);
    const seen = shapes.filter(
      (one) =>
        !one.placed ||
        !(one.x >= wide || one.y >= high || one.x + one.width <= 0 || one.y + one.height <= 0),
    );
    const isTitle = (one: Shape) => one.kind === "title" || one.kind === "ctrTitle";
    const title = seen.find(isTitle)?.lines.join(" ").trim() ?? "";
    const rest = seen
      .filter((one) => !isTitle(one) && !["sldNum", "ftr", "dt"].includes(one.kind))
      // A placeholder without a place of its own takes the layout's: it stays below the title.
      .sort((a, b) => (a.placed ? a.y : 1) - (b.placed ? b.y : 1) || a.x - b.x);
    const blocks = rest.flatMap((one) => {
      if (one.rows.length > 0) {
        const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
        const [head = [], ...body] = one.rows;
        return [[line(head), `|${"---|".repeat(head.length)}`, ...body.map(line)].join("\n")];
      }
      if (one.lines.length === 0) return [];
      return [
        one.lines.length > 1
          ? one.lines.map((line) => line.replace(/^( *)/, "$1- ")).join("\n")
          : (one.lines[0] ?? "").trim(),
      ];
    });
    const notesPart = [...readRelationships(pkg, part).values()].find((one) =>
      one.type.endsWith("/notesSlide"),
    )?.target;
    const notes =
      notesPart === undefined
        ? ""
        : shapesOf(pkg.read([notesPart]).get(notesPart) ?? "", notesPart)
            .shapes.filter((one) => one.kind === "body")
            .flatMap((one) => one.lines)
            .join("\n");
    return {
      number: index + 1,
      title,
      markdown: [title === "" ? "" : `# ${title}`, ...blocks]
        .filter((one) => one !== "")
        .join("\n\n"),
      notes,
      hidden,
      pictureOnly: title === "" && blocks.length === 0 && seen.some((one) => one.picture),
      outside: shapes.length - seen.length,
    };
  });
}

if (process.argv[1]?.endsWith("read-slides.ts")) {
  const given = process.argv.slice(2);
  const decks =
    given.length > 0
      ? given
      : ["crm-grundlagen-de.pptx", "crm-administration-en.pptx"].map((name) =>
          fileURLToPath(new URL(`../crm-slides/${name}`, import.meta.url)),
        );
  for (const file of decks) {
    const begin = performance.now();
    const slides = readSlides(new Uint8Array(readFileSync(file)));
    const ms = Math.round(performance.now() - begin);
    console.log(`\n=== ${basename(file)}: ${slides.length} slides in ${ms} ms`);
    for (const slide of slides) {
      const marks = [
        slide.hidden && "HIDDEN",
        slide.pictureOnly && "PICTURE ONLY",
        slide.outside > 0 && `${slide.outside} text outside`,
      ].filter(Boolean);
      console.log(`\n--- ${slide.number} ${marks.join(", ")}\n${slide.markdown}`);
      if (slide.notes) console.log(`Notes: ${slide.notes}`);
    }
  }
}
