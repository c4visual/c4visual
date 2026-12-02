// Design tokens only (docs/design/README.md, ADR-0012): no raw colours in the package sources but
// src/theme/tokens.css, the one file that defines them, and the kind tables cover the view-graph
// vocabulary with memoized components. Node APIs read the stylesheets from disk, because Vitest
// replaces CSS imports, `?raw` included, with empty strings.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EDGE_KIND_STYLES, EDGE_TYPES, NODE_TYPES } from "@c4visual/diagram-ui";
import { EDGE_KINDS } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { NAMED_COLOURS, rawColours } from "./raw-colours";

const scripts = import.meta.glob<string>("../src/**/*.{ts,tsx}", {
  eager: true,
  import: "default",
  query: "?raw",
});

// A path, not a URL: jsdom replaces the global URL class.
const srcDir = join(dirname(fileURLToPath(import.meta.url)), "../src");

/** src/**\/*.css read from disk, keyed like the glob (`../src/canvas/view-canvas.css`). */
const stylesheets: Record<string, string> = Object.fromEntries(
  readdirSync(srcDir, { encoding: "utf8", recursive: true })
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => path.endsWith(".css"))
    .sort()
    .map((path) => [`../src/${path}`, readFileSync(join(srcDir, path), "utf8")]),
);

/** The theme: the tokens with their raw values, IBM Plex, and the entry importing both. */
const THEME = ["../src/theme/fonts.css", "../src/theme/theme.css", "../src/theme/tokens.css"];

/** Every source but the token definitions, which are the raw colours. */
const sources: Record<string, string> = Object.fromEntries(
  Object.entries({ ...scripts, ...stylesheets }).filter(
    ([file]) => file !== "../src/theme/tokens.css",
  ),
);

describe("design tokens", () => {
  test("the sources are found, the stylesheets with their content", () => {
    expect(Object.keys(sources)).toEqual(
      expect.arrayContaining([
        "../src/canvas/view-canvas.tsx",
        "../src/canvas/view-canvas.css",
        "../src/bpmn/bpmn-view.css",
        "../src/bpmn/bpmn-modeler.css",
        "../src/shared/severity.tsx",
      ]),
    );
    for (const [file, text] of Object.entries(sources)) {
      expect(text.trim(), file).not.toBe("");
    }
    // The real files, not Vitest's empty CSS modules: rules coloured by tokens.
    expect(Object.keys(stylesheets)).toEqual(expect.arrayContaining(THEME));
    for (const [file, css] of Object.entries(stylesheets)) {
      if (THEME.includes(file)) continue;
      expect(css, file).toMatch(/\{[^}]*var\(--c4v-[\w-]+\)[^}]*\}/);
    }
    expect(stylesheets["../src/canvas/view-canvas.css"]).toContain(".c4v-canvas {");
  });

  test.each(Object.keys(sources))("%s has no raw colours", (file) => {
    expect(rawColours(sources[file] ?? "", file), file).toEqual([]);
  });

  test("the check catches hex, rgb() and palette classes", () => {
    const hits = (code: string, file = "x.tsx") => rawColours(code, file).length > 0;
    expect(hits('stroke: "#8A8F98"')).toBe(true);
    expect(hits("background: rgba(21, 23, 28, 0.1)")).toBe(true);
    expect(hits('className="bg-white text-gray-500"')).toBe(true);
    expect(hits(".c4v-x { color: #fff; }", "x.css")).toBe(true);
    expect(hits(".c4v-x { fill: oklch(0.7 0.1 250 / 50%); }", "x.css")).toBe(true);
    expect(hits('stroke: "var(--c4v-connector)", url(#c4v-arrow-info)')).toBe(false);
    expect(hits("color-mix(in srgb, var(--c4v-page) 70%, transparent)", "x.css")).toBe(false);
    expect(hits("/* the mockup's #f97316 */ color: var(--c4v-warning-line);", "x.css")).toBe(false);
    // A comment may hold `(#516)`: it is no colour.
    expect(hits("/* drill-down (#516) */ .c4v-x { color: var(--c4v-text); }", "x.css")).toBe(false);
  });

  test("the check catches CSS named colours in colour-bearing declarations", () => {
    const css = (code: string) => rawColours(code, "x.css");
    expect(css(".c4v-x { color: white; }")).toEqual(["white"]);
    expect(css(".c4v-x { fill: red; stroke: Black }")).toEqual(["red", "Black"]);
    expect(css(".c4v-x { background: linear-gradient(navy, var(--c4v-page)); }")).toEqual(["navy"]);
    expect(css(".c4v-x { background-color: gold; border: 1px solid tan; }")).toEqual([
      "gold",
      "tan",
    ]);
    expect(css(".c4v-x { border-left-color: grey; outline: 2px solid lime; }")).toEqual([
      "grey",
      "lime",
    ]);
    expect(css(".c4v-x { --xy-edge-stroke-color: silver; --xy-node-color: teal; }")).toEqual([
      "silver",
      "teal",
    ]);
    expect(css("@media print { .c4v-x { box-shadow: 0 1px 2px black; } }")).toEqual(["black"]);
    // Allowed keywords, tokens, other properties and comments.
    expect(
      css(".c4v-x { color: currentColor; fill: none; stroke: transparent; background: inherit; }"),
    ).toEqual([]);
    expect(css(".c4v-x { border: 1px solid var(--c4v-border); outline: none; }")).toEqual([]);
    expect(css(".c4v-x { font-family: Tan, sans-serif; content: 'red'; }")).toEqual([]);
    expect(css("/* the board's white card */ .c4v-x { color: var(--c4v-text); }")).toEqual([]);
    expect(NAMED_COLOURS).toHaveLength(148);
  });

  test("the check catches named colours in inline styles and SVG attributes of .tsx", () => {
    const tsx = (code: string) => rawColours(code, "x.tsx");
    expect(tsx('<div style={{ color: "white" }} />')).toEqual(["white"]);
    expect(tsx('const style = { backgroundColor: "papayawhip", stroke: "black" };')).toEqual([
      "papayawhip",
      "black",
    ]);
    expect(tsx('style={{ borderTop: "1px solid gray", "--xy-edge-stroke": "red" }}')).toEqual([
      "gray",
      "red",
    ]);
    expect(tsx('style={{ fill: active ? "red" : "var(--c4v-surface)" }}')).toEqual(["red"]);
    expect(tsx('<path fill="black" stroke={"white"} />')).toEqual(["black", "white"]);
    expect(tsx('className="bg-[white] text-[color:red]"')).toEqual([
      "bg-[white]",
      "text-[color:red]",
    ]);
    // Allowed keywords, tokens, other keys and text.
    expect(
      tsx(
        'style={{ color: "currentColor", fill: "none", stroke: "transparent", background: "inherit" }}',
      ),
    ).toEqual([]);
    expect(tsx('<path fill="currentColor" stroke="var(--c4v-connector)" />')).toEqual([]);
    expect(tsx('const look = { tone: "red", label: "white" }; <p>Red and white</p>')).toEqual([]);
    expect(tsx('// stroke: "black" in the mockup\nconst x = 1;')).toEqual([]);
  });

  test("a raw colour added to view-canvas.css fails the check", () => {
    const css = stylesheets["../src/canvas/view-canvas.css"] ?? "";
    const file = "../src/canvas/view-canvas.css";
    expect(rawColours(`${css}\n.c4v-canvas { --xy-edge-stroke: #8a8f98; }\n`, file)).toContain(
      "#8a8f98",
    );
    expect(rawColours(`${css}\n.c4v-canvas { --xy-edge-stroke: gray; }\n`, file)).toEqual(["gray"]);
  });

  test("a bpmn.io colour left in the modeler theme fails the check", () => {
    const file = "../src/bpmn/bpmn-modeler.css";
    const css = stylesheets[file] ?? "";
    expect(rawColours(css, file)).toEqual([]);
    const leftover = ".djs-parent { --palette-background-color: hsl(225, 10%, 97%); }";
    expect(rawColours(`${css}\n${leftover}\n`, file)).toEqual(["hsl("]);
    const named = ".djs-parent { --palette-entry-color: black; }";
    expect(rawColours(`${css}\n${named}\n`, file)).toEqual(["black"]);
  });
});

describe("kind tables", () => {
  test("every edge kind of the view graph has a style", () => {
    expect(Object.keys(EDGE_KIND_STYLES).sort()).toEqual([...EDGE_KINDS].sort());
    expect(Object.keys(EDGE_TYPES).sort()).toEqual(
      [...Object.keys(EDGE_KIND_STYLES), "generic"].sort(),
    );
  });

  test("node and edge components are memoized", () => {
    const memo = Symbol.for("react.memo");
    for (const [type, component] of [
      ...Object.entries(NODE_TYPES),
      ...Object.entries(EDGE_TYPES),
    ]) {
      expect((component as { $$typeof?: symbol }).$$typeof, type).toBe(memo);
    }
  });
});
