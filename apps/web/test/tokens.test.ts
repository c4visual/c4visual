// The token contract shared with packages/diagram-ui: names, both themes, the
// Tailwind mapping, and no raw colours in the app (the tokens live in diagram-ui's
// src/theme/tokens.css).
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import tokensCss from "@c4visual/diagram-ui/theme/tokens.css?raw";
import { compile } from "tailwindcss";
import tailwindCss from "tailwindcss/index.css?raw";
import { describe, expect, test } from "vitest";
import indexCss from "../src/theme/index.css?raw";
import { rawColours } from "./raw-colours";

/** Every colour token, as listed in apps/web/CLAUDE.md. */
const TOKENS = [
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
  "brand-mark",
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
  "palette-red-tint",
  "palette-red-border",
  "palette-red-text",
  "palette-orange-tint",
  "palette-orange-border",
  "palette-orange-text",
  "palette-amber-tint",
  "palette-amber-border",
  "palette-amber-text",
  "palette-green-tint",
  "palette-green-border",
  "palette-green-text",
  "palette-teal-tint",
  "palette-teal-border",
  "palette-teal-text",
  "palette-blue-tint",
  "palette-blue-border",
  "palette-blue-text",
  "palette-indigo-tint",
  "palette-indigo-border",
  "palette-indigo-text",
  "palette-violet-tint",
  "palette-violet-border",
  "palette-violet-text",
  "palette-pink-tint",
  "palette-pink-border",
  "palette-pink-text",
  "palette-grey-tint",
  "palette-grey-border",
  "palette-grey-text",
  "shadow",
  "overlay",
];

/** The declarations of the first rule with this selector: `{ name: value }`. */
function rule(css: string, selector: string): Map<string, string> {
  const start = css.search(
    new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{`, "m"),
  );
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("\n}", start));
  const declarations = [...body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)];
  return new Map(declarations.map(([, name, value]) => [name as string, (value as string).trim()]));
}

const COLOUR = /^(#[0-9a-f]{6}|rgba\(\d+, \d+, \d+, (0|0?\.\d+|1)\))$/;

describe("tokens.css", () => {
  const light = rule(tokensCss, ":root");
  const dark = rule(tokensCss, ".dark");
  const theme = rule(tokensCss, "@theme inline");

  test("defines every colour token for light and dark, and nothing else", () => {
    const names = TOKENS.map((token) => `--c4v-${token}`);
    expect([...light.keys()].filter((name) => !name.startsWith("--c4v-font-")).sort()).toEqual(
      [...names].sort(),
    );
    expect([...dark.keys()].sort()).toEqual([...names].sort());
    for (const [name, value] of [...light, ...dark]) {
      if (name.startsWith("--c4v-font-")) continue;
      expect(value, name).toMatch(COLOUR);
    }
  });

  test("values follow docs/design/README.md", () => {
    expect(light.get("--c4v-page")).toBe("#f5f5f2");
    expect(dark.get("--c4v-page")).toBe("#121312");
    expect(light.get("--c4v-emphasis")).toBe("#15171c");
    expect(dark.get("--c4v-emphasis")).toBe("#c9ccd1");
    expect(dark.get("--c4v-accent-fill")).toBe("#3a66d4");
    expect(dark.get("--c4v-accent-line")).toBe("#6f93e8");
    expect(light.get("--c4v-on-accent")).toBe("#ffffff");
    expect(dark.get("--c4v-surface-active")).toBe("#363733");
    expect(dark.get("--c4v-local-border")).toBe("#d9963f");
  });

  test("fonts: IBM Plex with system fallbacks, no font sources in the theme", () => {
    expect(light.get("--c4v-font-sans")).toBe('"IBM Plex Sans", system-ui, sans-serif');
    expect(light.get("--c4v-font-mono")).toBe('"IBM Plex Mono", ui-monospace, monospace');
    expect(theme.get("--font-sans")).toBe("var(--c4v-font-sans)");
    expect(theme.get("--font-mono")).toBe("var(--c4v-font-mono)");
    // The @font-face rules live in diagram-ui's fonts.css, which main.tsx imports (test/fonts.test.ts).
    expect(`${tokensCss}\n${indexCss}`).not.toMatch(/@font-face|url\(|fonts\.googleapis/);
  });

  test("every token is a Tailwind colour reading the variable", () => {
    for (const token of TOKENS) {
      expect(theme.get(`--color-${token}`), token).toBe(`var(--c4v-${token})`);
    }
  });
});

/** Compiles src/theme/index.css with Tailwind, as the Vite build does, for the given classes. */
async function buildCss(candidates: string[]): Promise<string> {
  const files: Record<string, string> = {
    tailwindcss: tailwindCss,
    "@c4visual/diagram-ui/theme/tokens.css": tokensCss,
  };
  const compiler = await compile(indexCss, {
    base: "/",
    loadStylesheet: async (id, base) => {
      const content = files[id];
      if (content === undefined) throw new Error(`unexpected @import ${id}`);
      return { path: id, base, content };
    },
  });
  return compiler.build(candidates);
}

/** The declarations of the rule for one class in compiled CSS. */
function utility(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
}

describe("index.css", () => {
  test("token classes exist; the default palette does not", async () => {
    const css = await buildCss([
      "bg-surface",
      "text-text-muted",
      "border-border-control",
      "stroke-connector",
      "fill-local-bg",
      "bg-warning-card",
      "font-sans",
      "font-mono",
      "bg-red-500",
      "text-white",
    ]);

    expect(utility(css, ".bg-surface")).toContain("background-color: var(--c4v-surface);");
    expect(utility(css, ".text-text-muted")).toContain("color: var(--c4v-text-muted);");
    expect(utility(css, ".border-border-control")).toContain(
      "border-color: var(--c4v-border-control);",
    );
    expect(utility(css, ".stroke-connector")).toContain("stroke: var(--c4v-connector);");
    expect(utility(css, ".fill-local-bg")).toContain("fill: var(--c4v-local-bg);");
    expect(utility(css, ".bg-warning-card")).toContain(
      "background-color: var(--c4v-warning-card);",
    );
    expect(utility(css, ".font-sans")).toContain("font-family: var(--c4v-font-sans);");
    expect(utility(css, ".font-mono")).toContain("font-family: var(--c4v-font-mono);");
    expect(css).not.toContain(".bg-red-500");
    expect(css).not.toContain(".text-white");
    expect(css).not.toContain("--color-red");
  });

  test("dark: variants follow the .dark class on <html>", async () => {
    const css = await buildCss(["dark:bg-accent-fill"]);

    expect(css).toContain(".dark\\:bg-accent-fill");
    expect(css).toContain(":where(.dark, .dark *)");
    expect(css).not.toContain("prefers-color-scheme");
  });

  test("scans the diagram-ui sources for classes", () => {
    const source = /@source "([^"]+)";/.exec(indexCss)?.[1];
    expect(source).toBe("../../../../packages/diagram-ui/src");
    const resolved = new URL(`${source}/index.ts`, new URL("../src/theme/", import.meta.url));
    expect(resolved.pathname).toMatch(/\/packages\/diagram-ui\/src\/index\.ts$/);
  });
});

describe("no raw colours in the app", () => {
  const scripts = import.meta.glob<string>(["../src/**/*.{ts,tsx}", "!../src/generated/**"], {
    eager: true,
    query: "?raw",
    import: "default",
  });
  // From disk: Vitest empties a `?raw` stylesheet outside src/theme (vitest.config.ts `css`), so
  // the glob would hand over features/editor/monaco/code-editor.css as "". A path, not a URL:
  // jsdom replaces the global URL class.
  const srcDir = join(dirname(fileURLToPath(import.meta.url)), "../src");
  const stylesheets = Object.fromEntries(
    readdirSync(srcDir, { encoding: "utf8", recursive: true })
      .map((path) => path.replaceAll("\\", "/"))
      .filter((path) => path.endsWith(".css"))
      .map((path) => [`../src/${path}`, readFileSync(join(srcDir, path), "utf8")]),
  );
  const sources: Record<string, string> = { ...scripts, ...stylesheets };

  test("source files use tokens only", () => {
    const files = Object.keys(sources);
    expect(files.length).toBeGreaterThan(20);
    expect(files).toContain("../src/features/editor/monaco/code-editor.css");
    for (const file of files) {
      const text = sources[file] ?? "";
      expect(text.trim(), file).not.toBe("");
      expect(rawColours(text, file), file).toEqual([]);
    }
  });

  test("an issue reference in a comment is no colour", () => {
    const script = [
      "// Follow-up from #185 (PR #219), see #1234.",
      "/** The lanes (#240, #12345678). */",
      "const a = 1; /* #abc */ const b = 2; // #fff",
      `const url = \`\${base}/x\`; // #185`,
      "const view = <div>{/* #240 */}</div>;",
      "const v = <p>a</p>; // #185",
      "const w = <><span>x</span>{/* #240 */}</>;",
      "const t = <p>it's done</p>; // #185",
    ].join("\n");
    expect(rawColours(script, "a.tsx")).toEqual([]);
    const css = "/* the lane (#240) */\n.lane { color: var(--c4v-lane); }";
    expect(rawColours(css, "a.css")).toEqual([]);
  });

  test("a colour in code, a string or a template is still caught", () => {
    const script = [
      "const fill = '#fff';",
      'const stroke = "#15171c"; // #185',
      'const url = "https://example.com"; const line = "#abcdef";',
      `const css = \`stroke: \${'#123'}; fill: #456;\`;`,
      "const shade = 'rgba(0, 0, 0, 0.1)';",
      "const pattern = /[/*'\"]/; const edge = '#000';",
      "const view = <div style={{ color: '#999' }} />;",
      "const tag = <p>it's</p>; const ink = '#ccc';",
    ].join("\n");
    expect(rawColours(script, "a.tsx")).toEqual([
      "1: #fff",
      "2: #15171c",
      "3: #abcdef",
      "4: #123",
      "4: #456",
      "5: rgba(",
      "6: #000",
      "7: #999",
      "8: #ccc",
    ]);
    const css = '/* #240 */ .a { color: #fff; background: url("//cdn/x.svg"); fill: hsl(0 0 0); }';
    expect(rawColours(css, "a.css")).toEqual(["1: #fff", "1: hsl("]);
  });
});

/** WCAG relative luminance of the actual six-digit theme token. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map(
    (offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255,
  );
  const linear = channels.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return (linear[0] ?? 0) * 0.2126 + (linear[1] ?? 0) * 0.7152 + (linear[2] ?? 0) * 0.0722;
}
test.each([":root", ".dark"])(
  "input boundaries reach 3:1 against the shared theme surfaces (%s)",
  (selector) => {
    const values = rule(tokensCss, selector);
    const border = values.get("--c4v-border-input");
    if (border === undefined) throw new Error("Missing input border token");
    for (const name of [
      "page",
      "sidebar",
      "surface",
      "surface-active",
      "surface-subtle",
      "track",
    ]) {
      const surface = values.get(`--c4v-${name}`);
      if (surface === undefined) throw new Error(`Missing ${name} surface token`);
      const first = luminance(border),
        second = luminance(surface);
      const ratio = (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
      expect(ratio, `${selector} input boundary against ${name}`).toBeGreaterThanOrEqual(3);
    }
  },
);

test("buttons, cards and dialogs keep the approved light border; inputs the darker one", () => {
  const light = rule(tokensCss, ":root");
  const dark = rule(tokensCss, ".dark");
  expect(light.get("--c4v-border-control")).toBe("#d9dad5");
  expect(dark.get("--c4v-border-control")).toBe("#3a3c39");
  expect(light.get("--c4v-border-input")).toBe("#6e737d");
  expect(dark.get("--c4v-border-input")).toBe("#7d828b");
});

test("forced-colors selection retains a shape cue in built CSS", async () => {
  const css = await buildCss([]);
  expect(css).toMatch(/@media\s*\(forced-colors:\s*active\)/);
  expect(css).toMatch(/\.c4v-segment\[aria-pressed=["']?true["']?\]/);
  expect(css).toMatch(/outline:\s*2px solid Highlight/i);
  expect(css).toMatch(/outline-offset:\s*-3px/);
});

describe("colour classes name a token (#422)", () => {
  const scripts = import.meta.glob<string>(["../src/**/*.{ts,tsx}", "!../src/generated/**"], {
    eager: true,
    query: "?raw",
    import: "default",
  });
  /** A utility that takes a colour, followed by a name of a token family: `text-text-link`. */
  const FAMILIES = [...new Set(TOKENS.map((token) => token.split("-")[0] as string))].join("|");
  const CLASS = new RegExp(
    `(?<![\\w-])(?:text|bg|border|ring|outline|fill|stroke|decoration|divide|placeholder|caret|accent|from|via|to)-((?:${FAMILIES})(?:-[a-z0-9]+)*)(?![\\w-])`,
    "g",
  );
  const known = new Set(TOKENS);

  /** The colour classes of a text whose name no token has. */
  function unknownColours(text: string): string[] {
    return [...text.matchAll(CLASS)]
      .map((match) => match[1] as string)
      .filter((name) => !known.has(name));
  }

  test("a colour class names a token, never one that does not exist", () => {
    for (const [file, text] of Object.entries(scripts))
      expect(unknownColours(text), file).toEqual([]);
  });

  test("the check finds a missing token and passes a real one", () => {
    expect(unknownColours('className="text-text-link hover:text-accent-hover"')).toEqual([
      "text-link",
    ]);
    expect(unknownColours('className="text-accent-text bg-surface-subtle"')).toEqual([
      "accent-text",
    ]);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the class text as the source holds it
    expect(unknownColours("`${id}-text-error` border-border-input")).toEqual([]);
  });
});
