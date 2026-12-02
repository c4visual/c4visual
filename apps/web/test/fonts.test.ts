// ADR-0019: IBM Plex ships with the SPA as IBM's own split woff2 files
// (@ibm/plex-sans, @ibm/plex-mono) and loads from the app's own origin only. The build guard
// (vite-plugins/same-origin-fonts.ts) fails `vite build` on a font URL to another origin; these
// tests cover its rules and the @font-face rules of diagram-ui's src/theme/fonts.css, which main.tsx
// imports (`@c4visual/diagram-ui/theme/fonts.css`). diagram-ui depends on IBM's packages.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import fontsCss from "@c4visual/diagram-ui/theme/fonts.css?raw";
import type { Rolldown } from "vite";
import { describe, expect, test } from "vitest";
import packageJson from "../package.json";
import mainSource from "../src/main.tsx?raw";
import { foreignFontUrls, foreignFontUrlsInBundle } from "../vite-plugins/same-origin-fonts.ts";

/** Resolves from diagram-ui's theme folder, as Vite does for the `url()`s of its fonts.css. */
const require = createRequire(
  createRequire(import.meta.url).resolve("@c4visual/diagram-ui/theme/fonts.css"),
);

interface PackageJson {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

const diagramUiPackage: PackageJson = JSON.parse(
  readFileSync(require.resolve("../../package.json"), "utf8"),
);

interface FontFace {
  family: string;
  style: string;
  weight: string;
  /** Every `url(…)` of the `src` descriptor. */
  urls: string[];
  src: string;
  /** The ranges of `unicode-range`, as written (`U+0020-007E`). */
  ranges: string[];
}

/** The `@font-face` rules of a stylesheet, comments removed. */
function fontFaces(css: string): FontFace[] {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/@font-face\s*\{([^}]*)\}/g);
  return [...rules].map(([, body = ""]) => {
    const descriptors = new Map<string, string>();
    for (const [, name = "", value = ""] of body.matchAll(/([a-z-]+)\s*:\s*([^;]+);?/g)) {
      descriptors.set(name, value.replace(/\s+/g, " ").trim());
    }
    const src = descriptors.get("src") ?? "";
    return {
      family: (descriptors.get("font-family") ?? "").replace(/^["']|["']$/g, ""),
      style: descriptors.get("font-style") ?? "",
      weight: descriptors.get("font-weight") ?? "",
      urls: [...src.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/g)].map(([, , url = ""]) => url),
      src,
      ranges: (descriptors.get("unicode-range") ?? "")
        .split(",")
        .map((range) => range.trim().toUpperCase())
        .filter((range) => range !== ""),
    };
  });
}

/** Weight → IBM's style name in the file names (`IBMPlexSans-SemiBold-Latin1.woff2`). */
const STYLE_NAMES: Record<string, string> = {
  "400": "Regular",
  "500": "Medium",
  "600": "SemiBold",
  "700": "Bold",
};

/** IBM's style name of a face: `Italic` for the upright weight's italic (400 only). */
function styleName(weight: string, style: string): string {
  return style === "italic" ? "Italic" : (STYLE_NAMES[weight] ?? "");
}

/**
 * The faces the design uses (docs/design/README.md): Plex Mono for ids and code, its SemiBold for
 * the editor's declared ids and its italic for the editor's comments, the only italic.
 */
const FACES = [
  { family: "IBM Plex Sans", weight: "400", style: "normal" },
  { family: "IBM Plex Sans", weight: "500", style: "normal" },
  { family: "IBM Plex Sans", weight: "600", style: "normal" },
  { family: "IBM Plex Sans", weight: "700", style: "normal" },
  { family: "IBM Plex Mono", weight: "400", style: "normal" },
  { family: "IBM Plex Mono", weight: "600", style: "normal" },
  { family: "IBM Plex Mono", weight: "400", style: "italic" },
];

/** IBM's bundled split subsets: Latin and Pi symbols. */
const SUBSETS = ["Latin1", "Latin2", "Pi"];

/**
 * Where fonts.css points its `url()`s: a relative path into diagram-ui's node_modules, which a
 * Tailwind entry importing `@c4visual/diagram-ui/theme.css` rebases
 * (packages/diagram-ui/test/theme.test.ts), not a bare specifier the importing app would resolve.
 */
const URL_PREFIX = "../../node_modules/";

/** `@ibm/plex-sans/fonts/split/woff2/IBMPlexSans-Regular-Latin1.woff2` for a face and subset. */
function splitFile(family: string, weight: string, style: string, subset: string): string {
  const font = family.replaceAll(" ", "");
  const pkg = family === "IBM Plex Mono" ? "@ibm/plex-mono" : "@ibm/plex-sans";
  return `${pkg}/fonts/split/woff2/${font}-${styleName(weight, style)}-${subset}.woff2`;
}

/** The unicode-range IBM's own split stylesheet (`<font>-<style>.css`) declares for a file. */
function ibmRanges(file: string): string[] {
  const css = readFileSync(file.replace(/-[^-]+\.woff2$/, ".css"), "utf8");
  const face = fontFaces(css).find((candidate) =>
    candidate.urls.some((url) => url === file.slice(file.lastIndexOf("/") + 1)),
  );
  if (face === undefined) throw new Error(`IBM's stylesheet declares no rule for ${file}`);
  return face.ranges;
}

const FONT_FACES = fontFaces(fontsCss);

describe("the fonts main.tsx loads", () => {
  test("main.tsx imports diagram-ui's theme/fonts.css, and no @fontsource package is left", () => {
    expect(mainSource).toMatch(/^import "@c4visual\/diagram-ui\/theme\/fonts\.css";$/m);
    expect(`${mainSource}\n${fontsCss}`).not.toContain("@fontsource");
    const dependencies = [packageJson, diagramUiPackage].flatMap((pkg: PackageJson) =>
      Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }),
    );
    expect(dependencies.filter((name) => name.startsWith("@fontsource/"))).toEqual([]);
    expect(Object.keys(diagramUiPackage.dependencies ?? {})).toEqual(
      expect.arrayContaining(["@ibm/plex-mono", "@ibm/plex-sans"]),
    );
  });

  test("are IBM Plex Sans 400–700 and Plex Mono 400, 600 and 400 italic, subsets Latin1, Latin2 and Pi", () => {
    expect(FONT_FACES.map((face) => `${face.family} ${face.style} ${face.weight}`)).toEqual(
      FACES.flatMap((face) => SUBSETS.map(() => `${face.family} ${face.style} ${face.weight}`)),
    );
    expect(FONT_FACES.map((face) => face.urls)).toEqual(
      FACES.flatMap((face) =>
        SUBSETS.map((subset) => [
          URL_PREFIX + splitFile(face.family, face.weight, face.style, subset),
        ]),
      ),
    );
  });

  test("load only woff2 files from IBM's split folder, never another format or origin", () => {
    expect(fontsCss).not.toMatch(/\.(woff|ttf|otf|eot)\b|format\("(?!woff2")/i);
    expect(foreignFontUrls(fontsCss)).toEqual([]);
    for (const face of FONT_FACES) {
      // One source each: no local() (every browser renders the bundled files), no other format.
      expect(face.src).toMatch(/^url\("[^"]+\.woff2"\) format\("woff2"\)$/);
      for (const url of face.urls) {
        expect(url).toMatch(
          /^\.\.\/\.\.\/node_modules\/@ibm\/plex-(sans|mono)\/fonts\/split\/woff2\/[\w-]+\.woff2$/,
        );
        expect(existsSync(require.resolve(url)), url).toBe(true);
      }
    }
  });

  test.each(FACES.flatMap((face) => SUBSETS.map((subset) => ({ ...face, subset }))))(
    "$family $weight $style $subset has IBM's unicode-range for its file",
    (face) => {
      const file = splitFile(face.family, face.weight, face.style, face.subset);
      const rule = FONT_FACES.find((candidate) => candidate.urls.includes(URL_PREFIX + file));
      expect(rule?.ranges.length).toBeGreaterThan(0);
      expect(rule?.ranges).toEqual(ibmRanges(require.resolve(file).replaceAll("\\", "/")));
    },
  );

  test.each(FACES)(
    "$family $weight $style covers German, Polish and Czech text and arrows",
    (face) => {
      const ranges = FONT_FACES.filter(
        (rule) =>
          rule.family === face.family && rule.weight === face.weight && rule.style === face.style,
      ).flatMap((rule) => rule.ranges);
      const covers = (point: number) =>
        ranges.some((range) => {
          const [from = "", to = from] = range.replace(/^U\+/, "").split("-");
          return point >= Number.parseInt(from, 16) && point <= Number.parseInt(to, 16);
        });
      for (const char of "Müller Größe „Łódź Wrocław“ – Řehoř Přibyslav · 5 € … → ↔") {
        expect(covers(char.codePointAt(0) ?? -1), char).toBe(true);
      }
    },
  );

  test("ship IBM's licence next to the split files", () => {
    for (const pkg of ["@ibm/plex-sans", "@ibm/plex-mono"]) {
      const dir = dirname(require.resolve(`${pkg}/package.json`));
      const licence = readFileSync(join(dir, "LICENSE.txt"), "utf8");
      expect(licence).toContain('Copyright © 2017 IBM Corp. with Reserved Font Name "Plex"');
      expect(licence).toContain("SIL OPEN FONT LICENSE Version 1.1");
    }
  });
});

describe("foreignFontUrls", () => {
  test("passes relative and root-relative font sources", () => {
    const css =
      "@font-face{font-family:IBM Plex Sans;font-weight:400;" +
      'src:url(/assets/plex-400-Ab12.woff2)format("woff2"),url("./files/plex-400.woff") format("woff")}' +
      "@font-face { font-family: 'X'; src: local('X'), url('fonts/x.woff2'); }";
    expect(foreignFontUrls(css)).toEqual([]);
  });

  test("reports font sources on other origins, protocol-relative and data: URLs", () => {
    const css =
      "@font-face{font-family:A;src:url(https://fonts.gstatic.com/s/a.woff2)}" +
      "@font-face{font-family:B;src:url('//cdn.example/b.woff2'),url(/assets/b.woff2)}" +
      '@font-face{font-family:C;src:url("data:font/woff2;base64,d09GMgABAAAA")}' +
      "@font-face{font-family:D;src:url(HTTP://intranet/d.woff)}";
    expect(foreignFontUrls(css)).toEqual([
      "https://fonts.gstatic.com/s/a.woff2",
      "//cdn.example/b.woff2",
      "data:font/woff2;base64,d09GMgABAAAA",
      "HTTP://intranet/d.woff",
    ]);
  });

  test("reports stylesheet imports from other origins, such as a font CDN", () => {
    const css =
      '@import url("https://fonts.googleapis.com/css2?family=IBM+Plex+Sans");' +
      "@import 'https://cdn.example/fonts.css' screen;@import url(./local.css);";
    expect(foreignFontUrls(css)).toEqual([
      "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans",
      "https://cdn.example/fonts.css",
    ]);
  });

  test("leaves other url()s to the CSP: they are not fonts", () => {
    const css =
      ".crumb{background:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E\")}";
    expect(foreignFontUrls(css)).toEqual([]);
  });
});

describe("the build guard", () => {
  test("checks every emitted stylesheet, and only stylesheets", () => {
    const asset = (fileName: string, source: string | Uint8Array) => ({
      type: "asset",
      fileName,
      source,
    });
    // The fields the guard reads; a real bundle also holds the JS chunks (type "chunk").
    const bundle = {
      "assets/index.js": { type: "chunk", fileName: "assets/index.js", code: "url(https://x/y)" },
      "assets/index.css": asset(
        "assets/index.css",
        "@font-face{font-family:A;src:url(/assets/a.woff2)}",
      ),
      "assets/view.css": asset(
        "assets/view.css",
        new TextEncoder().encode("@font-face{font-family:B;src:url(https://cdn.example/b.woff2)}"),
      ),
      "assets/notes.txt": asset("assets/notes.txt", "@import url(https://cdn.example/x.css);"),
    };

    expect(foreignFontUrlsInBundle(bundle as unknown as Rolldown.OutputBundle)).toEqual([
      "assets/view.css: https://cdn.example/b.woff2",
    ]);
  });
});
