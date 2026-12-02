import { describe, expect, test } from "vitest";
import { findingChipClass } from "../src/bpmn/task-overlay";
import { BPMN_MARKER, bpmnRendererOptions } from "../src/bpmn/viewer-options";
import { bpmnModelerStylesheets, bpmnStylesheets } from "./bpmn-test-utils";
import { rawColours } from "./raw-colours";

const scripts = import.meta.glob<string>("../src/bpmn/**/*.{ts,tsx}", {
  eager: true,
  query: "?raw",
  import: "default",
});

/** Every source of src/bpmn by path (CSS read from disk, see bpmnStylesheets). */
const sources: Record<string, string> = {
  ...scripts,
  "../src/bpmn/bpmn-view.css": bpmnStylesheets.view,
  "../src/bpmn/bpmn-modeler.css": bpmnModelerStylesheets.modeler,
};

/** The design tokens of src/theme/tokens.css (docs/design/README.md), without `--c4v-`. */
const TOKENS = new Set([
  "page",
  "sidebar",
  "surface",
  "surface-active",
  "surface-subtle",
  "track",
  "border",
  "border-control",
  "border-input",
  "text",
  "text-2",
  "text-3",
  "text-muted",
  "emphasis",
  "accent",
  "accent-hover",
  "accent-fill",
  "accent-line",
  "accent-tint",
  "on-accent",
  "connector",
  "code-keyword",
  "code-string",
  "lane",
  "lane-ot",
  "lane-external",
  "lane-capability",
  "card-ot-border",
  "card-external",
  "card-external-border",
  "card-overlap-border",
  "local-bg",
  "local-border",
  "error-text",
  "error-line",
  "error-bg",
  "warning-text",
  "warning-line",
  "warning-bg",
  "warning-card",
  "warning-card-border",
  "info-text",
  "info-line",
  "info-bg",
  "info-card",
  "info-card-border",
  "ok-text",
  "ok-bg",
  "shadow",
  "overlay",
  "font-sans",
  "font-mono",
]);

describe("light and dark theme", () => {
  test("src/bpmn has sources to check", () => {
    expect(Object.keys(sources)).toEqual(
      expect.arrayContaining([
        "../src/bpmn/bpmn-view.tsx",
        "../src/bpmn/task-overlay.tsx",
        "../src/bpmn/bpmn-view.css",
        "../src/bpmn/bpmn-modeler.css",
      ]),
    );
  });

  // Hex, colour functions, palette classes and named colours, outside comments.
  test.each(Object.keys(sources))("%s uses no raw colours", (path) => {
    expect(rawColours(sources[path] ?? "", path)).toEqual([]);
  });

  test("the check skips comments and catches named colours", () => {
    const css = "../src/bpmn/bpmn-view.css";
    const comment = "/* drill-down (#516) */ .c4v-bpmn { color: var(--c4v-text); }";
    expect(rawColours(comment, css)).toEqual([]);
    expect(rawColours(".c4v-bpmn .djs-outline { stroke: black; }", css)).toEqual(["black"]);
    const overlay = '<span style={{ color: "white" }} />';
    expect(rawColours(overlay, "../src/bpmn/task-overlay.tsx")).toEqual(["white"]);
  });

  test("the canvas container sets no selection outline colour (diagram-js redeclares it)", () => {
    // diagram-js declares `--element-selected-outline-stroke-color` on `.djs-parent` inside the
    // container, so a value on `.bjs-container` never applies; the outline is hidden anyway.
    expect(bpmnStylesheets.view).not.toContain("--element-selected-outline-stroke-color");
    expect(bpmnStylesheets.diagramJs).toMatch(
      /\.djs-parent \{[^}]*--element-selected-outline-stroke-color/,
    );
  });

  test.each(Object.keys(sources))("%s only uses defined design tokens", (path) => {
    for (const [, name] of (sources[path] ?? "").matchAll(/--c4v-([a-z0-9-]+)/g)) {
      expect(TOKENS.has(name ?? ""), `--c4v-${name}`).toBe(true);
    }
  });

  test("the diagram itself is coloured by tokens", () => {
    for (const value of Object.values(bpmnRendererOptions)) {
      expect(value).toMatch(/^var\(--c4v-[a-z0-9-]+\)$/);
    }
  });

  test.each([
    ["error", "error-bg", "error-line"],
    ["warning", "warning-card", "warning-line"],
    ["info", "info-card", "info-card-border"],
  ] as const)("tasks with a %s get its card tokens", (severity, fill, stroke) => {
    const marker = BPMN_MARKER.finding[severity];
    const body = ruleBodies(bpmnStylesheets.view, marker);
    expect(body).toHaveLength(1);
    expect(body[0]).toContain(`fill: var(--c4v-${fill}) !important`);
    expect(body[0]).toContain(`stroke: var(--c4v-${stroke}) !important`);
  });

  test("warning and error rules follow the unmapped rule and precede the highlight", () => {
    const order = [
      BPMN_MARKER.unmapped,
      BPMN_MARKER.finding.warning,
      BPMN_MARKER.finding.error,
      BPMN_MARKER.highlight,
    ].map((marker) => bpmnStylesheets.view.indexOf(`.${marker} `));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
  });

  test.each(Object.entries(findingChipClass))(
    "the %s chip uses only its own severity tokens (red only for errors)",
    (severity, classes) => {
      const names = classes.split(" ");
      const colours = names.filter((name) => /-(?:error|warning|info)-/.test(name));
      expect(colours.map((name) => name.split("-")[0]).sort()).toEqual(["bg", "border", "text"]);
      for (const name of colours) {
        expect(name, name).toMatch(new RegExp(`^(?:bg|text|border)-${severity}-`));
      }
    },
  );

  test("the watermark rules never hide or recolour it", () => {
    const rules = [...bpmnStylesheets.view.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(
      ([, selector]) => selector?.includes("bjs-powered-by"),
    );
    expect(rules.length).toBeGreaterThan(0);
    for (const [, , body] of rules) {
      expect(body).not.toMatch(
        /(?:^|[;\s])(?:display|visibility|opacity|color|filter|z-index)\s*:/,
      );
    }
  });
});

describe("collapsed sub-processes: breadcrumbs and drill-down button", () => {
  const view = cssRules(bpmnStylesheets.view);
  const BIO = ".c4v-bpmn .bjs-container, .c4v-bpmn .bjs-container .djs-parent";
  const bio = declarations(view.find(({ selector }) => selector === BIO)?.body ?? "");
  const container = declarations(
    view.find(({ selector }) => selector === ".c4v-bpmn .bjs-container")?.body ?? "",
  );

  test("every --bio-* variable bpmn-js declares is mapped, on both theme parents", () => {
    const defaults = cssRules(bpmnStylesheets.bpmnJs).find(
      ({ selector }) => selector === ".bio-theme-parent",
    );
    const names = Object.keys(declarations(defaults?.body ?? ""));
    expect(names.length).toBeGreaterThan(5);
    expect(Object.keys(bio).sort()).toEqual(names.sort());
    for (const [name, value] of Object.entries(bio)) {
      if (/radius/.test(name)) expect(value, name).toMatch(/^\d+px$/);
      else expect(value, name).toMatch(/^var\(--c4v-[a-z0-9-]+\)$/);
    }
    // bpmn-js puts the class on its container and diagram-js's canvas container inside it.
    expect(bpmnStylesheets.bpmnJs).toMatch(/\.bjs-container \{[^}]*--breadcrumbs-/);
  });

  test("breadcrumbs: a surface card with accent links; drill-down: accent-fill with on-accent", () => {
    expect(bio["--bio-surface-subtle"]).toBe("var(--c4v-surface)");
    expect(bio["--bio-border"]).toBe("var(--c4v-border-control)");
    expect(bio["--bio-radius-lg"]).toBe("8px");
    expect(bio["--bio-primary"]).toBe("var(--c4v-accent-fill)");
    expect(bio["--bio-text-on-primary"]).toBe("var(--c4v-on-accent)");
    expect(bio["--bio-radius-md"]).toBe("4px");
    expect(bio["--bio-focus"]).toBe("var(--c4v-accent-line)");
    // One `--accent-color` feeds both in bpmn-js; links are `accent`, the button `accent-fill`.
    expect(container["--breadcrumbs-item-color"]).toBe("var(--c4v-accent)");
    expect(container["--drilldown-background-color"]).toBe("var(--c4v-accent-fill)");
    const separator = view.find(({ selector }) =>
      selector.endsWith(".bjs-breadcrumbs li:not(:first-child)::before"),
    );
    expect(separator?.body).toContain("background-color: var(--c4v-text-muted)");
    expect(separator?.body).toContain('content: ""');
  });

  test("the raw-colour check covers the new rules", () => {
    const text = sources["../src/bpmn/bpmn-view.css"] ?? "";
    for (const part of ["--bio-", ".bjs-breadcrumbs", "data:image/svg+xml"]) {
      expect(text).toContain(part);
    }
    // bpmn-js's own values are what the check would catch.
    expect(bpmnStylesheets.bpmnJs).toMatch(/\b(?:rgba?|hsla?)\(/);
  });
});

describe("modeler theme (process editor designs)", () => {
  const modeler = bpmnModelerStylesheets.modeler;
  const rules = cssRules(modeler);
  const VARIABLES = ".c4v-bpmn.c4v-bpmn-modeler .djs-parent";
  const variables = declarations(rules.find(({ selector }) => selector === VARIABLES)?.body ?? "");
  /** The body of the rule with this selector (alone or in a selector list). */
  const rule = (selector: string) =>
    rules.find((candidate) => candidate.selectors.includes(selector))?.body ?? "";

  test("every variable diagram-js declares for its tools is mapped", () => {
    const defaults = cssRules(bpmnStylesheets.diagramJs).find(
      ({ selector }) => selector === ".djs-parent",
    );
    const names = Object.keys(declarations(defaults?.body ?? ""));
    expect(names.length).toBeGreaterThan(40);
    expect(Object.keys(variables).sort()).toEqual(names.sort());
  });

  test("the mapped colours are tokens: no bpmn.io colour and no literal", () => {
    for (const [name, value] of Object.entries(variables)) {
      if (/(?:radius|size|weight|family)$/.test(name)) {
        expect(value, name).toMatch(/^(?:\d+px|\d{3}|var\(--c4v-font-(?:sans|mono)\))$/);
      } else {
        expect(value, name).toMatch(
          /^(?:var\(--c4v-[a-z0-9-]+\)|transparent|color-mix\(in srgb, var\(--c4v-[a-z0-9-]+\) \d+%, transparent\))$/,
        );
      }
    }
    expect(modeler).not.toContain("--bio-");
  });

  test("palette, context pad and menus: surface cards, hover and active tool in the accent", () => {
    expect(variables["--palette-background-color"]).toBe("var(--c4v-surface)");
    expect(variables["--palette-border-color"]).toBe("var(--c4v-border-control)");
    expect(variables["--palette-entry-color"]).toBe("var(--c4v-text-2)");
    expect(variables["--palette-entry-hover-color"]).toBe("var(--c4v-accent)");
    expect(variables["--palette-entry-selected-color"]).toBe("var(--c4v-accent)");
    expect(variables["--surface-border-radius"]).toBe("8px");
    expect(rule(".c4v-bpmn.c4v-bpmn-modeler .djs-palette .highlighted-entry")).toContain(
      "background-color: var(--c4v-accent-tint)",
    );

    const pad = rule(".c4v-bpmn.c4v-bpmn-modeler .djs-context-pad.open");
    expect(pad).toContain("background-color: var(--c4v-surface)");
    expect(pad).toContain("border: 1px solid var(--c4v-border-control)");
    expect(pad).toContain("border-radius: 8px");
    expect(variables["--context-pad-entry-hover-background-color"]).toBe("var(--c4v-accent-tint)");

    expect(variables["--popup-background-color"]).toBe("var(--c4v-surface)");
    expect(variables["--popup-border-color"]).toBe("var(--c4v-border-control)");
    expect(variables["--popup-entry-selected-background-color"]).toBe("var(--c4v-accent-tint)");
    expect(variables["--popup-entry-selected-color"]).toBe("var(--c4v-accent)");
    expect(rule(".c4v-bpmn.c4v-bpmn-modeler .djs-popup")).toContain("border-radius: 8px");
  });

  test("the palette tooltip is a light card with the shortcut in the kbd style", () => {
    expect(variables["--hover-tooltip-background-color"]).toBe("var(--c4v-surface)");
    expect(variables["--hover-tooltip-color"]).toBe("var(--c4v-text)");
    expect(rule(".c4v-bpmn.c4v-bpmn-modeler .djs-hover-tooltip")).toContain(
      "border: 1px solid var(--c4v-border-control)",
    );
    const kbd = rule(".c4v-bpmn.c4v-bpmn-modeler .djs-palette-tooltip-shortcut");
    expect(kbd).toContain("border: 1px solid var(--c4v-border-control)");
    expect(kbd).toContain("font-family: var(--c4v-font-mono)");
    expect(kbd).toContain("font-size: 12px");
    expect(variables["--button-border-radius"]).toBe("4px");
  });

  test("menus have the top bar's search field and group headings in the label style", () => {
    const search = rule(".c4v-bpmn.c4v-bpmn-modeler .djs-popup-search input");
    expect(search).toContain("background-color: var(--c4v-surface-subtle)");
    expect(search).toContain("border-color: var(--c4v-border-input)");
    expect(variables["--popup-search-border-color"]).toBe("var(--c4v-border-input)");
    expect(variables["--search-input-border-color"]).toBe("var(--c4v-border-input)");
    expect(variables["--input-border-radius"]).toBe("8px");
    const heading = rule(".c4v-bpmn.c4v-bpmn-modeler .djs-popup-body .entry-header");
    for (const declaration of [
      "color: var(--c4v-text-muted)",
      "font-size: 12px",
      "font-weight: 600",
      "letter-spacing: 0.04em",
      "text-transform: uppercase",
    ]) {
      expect(heading).toContain(declaration);
    }
  });

  test("direct editing: a surface field with the 2px accent outline", () => {
    const field = rule(".c4v-bpmn.c4v-bpmn-modeler .djs-direct-editing-parent");
    expect(field).toContain("background-color: var(--c4v-surface) !important");
    expect(field).toContain("outline: 2px solid var(--c4v-accent-line) !important");
  });

  test("lasso and space tool: accent tint with a solid 1px accent line, no dashes", () => {
    for (const selector of [
      ".c4v-bpmn.c4v-bpmn-modeler .djs-lasso-overlay",
      ".c4v-bpmn.c4v-bpmn-modeler .djs-resize-overlay",
    ]) {
      const body = rule(selector);
      expect(body, selector).toContain("fill: var(--c4v-accent-tint)");
      expect(body, selector).toContain("stroke: var(--c4v-accent-line)");
      expect(body, selector).toContain("stroke-width: 1px");
      expect(body, selector).toContain("stroke-dasharray: none");
    }
    expect(rule(".c4v-bpmn.c4v-bpmn-modeler .djs-crosshair")).toContain("stroke-dasharray: none");
    expect(variables["--lasso-fill-color"]).toBe("var(--c4v-accent-tint)");
    expect(variables["--lasso-stroke-color"]).toBe("var(--c4v-accent-line)");
  });

  test("delete and drop not allowed are never red: track for the target", () => {
    expect(variables["--shape-drop-not-allowed-fill-color"]).toBe("var(--c4v-track)");
    expect(
      rule(".c4v-bpmn.c4v-bpmn-modeler .djs-shape.drop-not-ok > .djs-visual > :first-child"),
    ).toContain("fill: var(--c4v-track) !important");
    // Red only where diagram-js reports an error (its error tooltip).
    for (const [name, value] of Object.entries(variables)) {
      if (value.includes("--c4v-error-")) expect(name).toMatch(/^--tooltip-error-/);
    }
    const others = rules.filter(({ selector }) => selector !== VARIABLES).map(({ body }) => body);
    expect(others.join("\n")).not.toMatch(/--c4v-(?:error|warning)-/);
  });

  test("raises the watermark above popup menus and tooltips, and changes nothing else", () => {
    expect(rules.length).toBeGreaterThan(20);
    const WATERMARK = ".c4v-bpmn.c4v-bpmn-modeler .bjs-powered-by";
    // One stacking rule, above every layer diagram-js declares (popup menu 200, tooltip 1000).
    expect(rule(WATERMARK).trim()).toBe("z-index: 1001 !important;");
    for (const { selector, body } of rules) {
      if (selector === WATERMARK) continue;
      expect(selector).not.toContain("bjs-powered-by");
      expect(body, selector).not.toMatch(/z-index/);
    }
    const layers = cssRules(bpmnStylesheets.diagramJs)
      .filter(({ body }) => /z-index/.test(body))
      .map(({ selector, body }) => [selector, Number(/z-index:\s*(\d+)/.exec(body)?.[1])] as const);
    expect(Object.fromEntries(layers)).toMatchObject({
      ".djs-popup": 200,
      ".djs-hover-tooltip": 1000,
    });
    for (const [selector, zIndex] of layers) expect(zIndex, selector).toBeLessThan(1001);
  });
});

interface CssRule {
  readonly selector: string;
  readonly selectors: readonly string[];
  readonly body: string;
}

/** The plain rules of a stylesheet (no nesting), comments removed. */
function cssRules(css: string): CssRule[] {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^}]*)\}/g)].map(
    ([, selector = "", body = ""]) => {
      const trimmed = selector.trim().replace(/\s+/g, " ");
      return { selector: trimmed, selectors: trimmed.split(/\s*,\s*/), body };
    },
  );
}

/** The custom properties a rule body declares, by name. */
function declarations(body: string): Record<string, string> {
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name = "", value = ""]) => [
      name,
      value.trim(),
    ]),
  );
}

/** Bodies of the rules whose selector mentions the class. */
function ruleBodies(css: string, className: string): string[] {
  return [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter(([, selector]) => selector?.includes(`.${className} `))
    .map(([, , body]) => body ?? "");
}
