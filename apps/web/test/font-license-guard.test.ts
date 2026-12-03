// the web build fails on a font file whose license nobody checked. The guard
// (vite-plugins/font-license-guard.ts) lets through IBM Plex (ADR-0019) and the files named in
// EMBEDDED_FILES of scripts/embedded-licenses.mjs (Monaco's codicon font per ADR-0027, bpmn-js's
// BPMN icon font per ADR-0019). The rules run on fixture bundles; one real build of a tiny project
// with a fake unknown font checks that Vite's bundle looks the way the guard reads it.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build, type Rolldown } from "vite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { EMBEDDED_FILES } from "../../../scripts/embedded-licenses.mjs";
import viteConfigSource from "../vite.config.ts?raw";
import {
  fontLicenseGuard,
  isCheckedFont,
  isFontAsset,
  PLEX_PACKAGES,
  packageFile,
  uncheckedFonts,
} from "../vite-plugins/font-license-guard.ts";

/** A source path as Vite records it, relative to apps/web, in pnpm's layout. */
function pkg(name: string, path: string, version = "1.0.0"): string {
  return `../../node_modules/.pnpm/${name.replace("/", "+")}@${version}/node_modules/${name}/${path}`;
}

const PLEX = pkg("@ibm/plex-sans", "fonts/split/woff2/IBMPlexSans-Regular-Latin1.woff2", "1.1.0");
const CODICON = pkg("monaco-editor", "esm/vs/base/browser/ui/codicons/codicon/codicon.ttf");
const BPMN = pkg("bpmn-js", "dist/assets/bpmn-font/font/bpmn.woff2?44822120", "18.31.1");
const UNKNOWN = pkg("fancy-icons", "dist/fancy.woff2");

function asset(fileName: string, originalFileNames: string[], source: string | Uint8Array = "") {
  return { type: "asset" as const, fileName, originalFileNames, source };
}

function bundleOf(...files: { fileName: string }[]): Rolldown.OutputBundle {
  return Object.fromEntries(files.map((file) => [file.fileName, file])) as Rolldown.OutputBundle;
}

describe("the rules", () => {
  test("the build runs the guard", () => {
    expect(viteConfigSource).toMatch(/plugins:\s*\[[^\]]*\bfontLicenseGuard\(\)/);
  });

  test("finds the package and the file after the last node_modules, scoped or not", () => {
    expect(packageFile(PLEX)).toEqual({
      package: "@ibm/plex-sans",
      file: "fonts/split/woff2/IBMPlexSans-Regular-Latin1.woff2",
    });
    expect(packageFile(BPMN)).toEqual({
      package: "bpmn-js",
      file: "dist/assets/bpmn-font/font/bpmn.woff2",
    });
    expect(packageFile("C:\\repo\\node_modules\\monaco-editor\\esm\\codicon.ttf#x")).toEqual({
      package: "monaco-editor",
      file: "esm/codicon.ttf",
    });
    expect(packageFile("src/theme/own.woff2")).toBeUndefined();
    expect(packageFile("node_modules/@scope/")).toBeUndefined();
  });

  test("checks IBM Plex as a whole and other packages by file", () => {
    expect(PLEX_PACKAGES).toEqual(["@ibm/plex-mono", "@ibm/plex-sans"]);
    expect(isCheckedFont(PLEX, [])).toBe(true);
    expect(isCheckedFont(pkg("@ibm/plex-mono", "fonts/any.ttf"), [])).toBe(true);
    expect(isCheckedFont(pkg("@ibm/plex-serif", "fonts/any.ttf"), [])).toBe(false);
    expect(isCheckedFont(CODICON, EMBEDDED_FILES)).toBe(true);
    expect(isCheckedFont(BPMN, EMBEDDED_FILES)).toBe(true);
    // Another file of a package with a named file, or the named path in another package.
    expect(isCheckedFont(pkg("monaco-editor", "esm/other.ttf"), EMBEDDED_FILES)).toBe(false);
    expect(
      isCheckedFont(pkg("not-monaco", "esm/vs/base/browser/ui/codicons/codicon/codicon.ttf"), [
        ...EMBEDDED_FILES,
      ]),
    ).toBe(false);
    expect(isCheckedFont(UNKNOWN, EMBEDDED_FILES)).toBe(false);
    expect(isCheckedFont("src/theme/own.woff2", EMBEDDED_FILES)).toBe(false);
  });

  test("names every font format, and an SVG only when it holds a font", () => {
    for (const name of ["a.ttf", "a.OTF", "a.woff", "a.woff2", "a.eot"]) {
      expect(isFontAsset({ fileName: `assets/${name}`, source: "" }), name).toBe(true);
    }
    expect(isFontAsset({ fileName: "assets/icons.svg", source: '<svg><defs><font id="x">' })).toBe(
      true,
    );
    expect(
      isFontAsset({
        fileName: "assets/icons.svg",
        source: new TextEncoder().encode("<svg><font-face/><font>"),
      }),
    ).toBe(true);
    expect(isFontAsset({ fileName: "assets/logo.svg", source: "<svg><path d='M0'/></svg>" })).toBe(
      false,
    );
    expect(isFontAsset({ fileName: "assets/index.css", source: "@font-face{}" })).toBe(false);
  });

  test("passes the fonts the app ships today", () => {
    const bundle = bundleOf(
      asset("assets/IBMPlexSans-Regular-Latin1-abc.woff2", [PLEX]),
      asset("assets/IBMPlexSans-Regular-Pi-abc.woff2", [
        pkg("@ibm/plex-sans", "fonts/split/woff2/IBMPlexSans-Regular-Pi.woff2", "1.1.0"),
      ]),
      asset("assets/codicon-abc.ttf", [CODICON]),
      asset("assets/bpmn-abc.woff2", [BPMN]),
      asset("assets/logo-abc.svg", ["src/logo.svg"], "<svg/>"),
    );

    expect(uncheckedFonts(bundle)).toEqual([]);
  });

  test("names a fake unknown font file, one without a source and each unchecked source", () => {
    const bundle = bundleOf(
      // Referenced twice (`fancy.woff2?a`, `fancy.woff2?b`), named once.
      asset("assets/fancy-abc.woff2", [UNKNOWN, UNKNOWN]),
      asset("assets/own-abc.otf", ["src/theme/own.otf"]),
      asset("assets/generated-abc.ttf", []),
      // Vite emits one file for identical sources; one unchecked source is enough to fail.
      asset("assets/shared-abc.ttf", [PLEX, UNKNOWN]),
    );

    expect(uncheckedFonts(bundle)).toEqual([
      "assets/fancy-abc.woff2 (../../node_modules/.pnpm/fancy-icons@1.0.0/node_modules/fancy-icons/dist/fancy.woff2)",
      "assets/generated-abc.ttf (no source file)",
      "assets/own-abc.otf (src/theme/own.otf)",
      "assets/shared-abc.ttf (../../node_modules/.pnpm/fancy-icons@1.0.0/node_modules/fancy-icons/dist/fancy.woff2)",
    ]);
  });
});

// A tiny project, built once by Vite (as in test/editor-bundle-guard.test.ts): a stylesheet
// whose @font-face rules name an IBM Plex file, Monaco's codicon font, a fake unknown font in a
// package, an unknown SVG font and an SVG image, all from a fake node_modules. Nothing is
// inlined, so every file is emitted as an asset.
describe("a real build", () => {
  let root = "";
  /** The guard's error message, or "" when the build passed. */
  let message = "";

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "c4v-font-guard-"));
    const codicon =
      "node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.ttf";
    const files: Record<string, string> = {
      "index.html": '<!doctype html><script type="module" src="/main.js"></script>',
      "main.js": 'import "./fonts.css";',
      "fonts.css": [
        '@font-face { font-family: "Plex"; src: url("./node_modules/@ibm/plex-sans/fonts/Plex.woff2") format("woff2"); }',
        `@font-face { font-family: "codicon"; src: url("./${codicon}") format("truetype"); }`,
        '@font-face { font-family: "Fancy"; src: url("./node_modules/fancy-icons/dist/fancy.woff2") format("woff2"), url("./node_modules/fancy-icons/dist/fancy.svg#fancy") format("svg"); }',
        'body { background: url("./logo.svg"); }',
      ].join("\n"),
      "node_modules/@ibm/plex-sans/fonts/Plex.woff2": "plex",
      [codicon]: "codicon",
      "node_modules/fancy-icons/dist/fancy.woff2": "fancy",
      "node_modules/fancy-icons/dist/fancy.svg":
        '<svg xmlns="http://www.w3.org/2000/svg"><defs><font id="fancy"></font></defs></svg>',
      "logo.svg": '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>',
    };
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
    }
    try {
      await build({
        root,
        configFile: false,
        logLevel: "silent",
        build: { write: false, outDir: join(root, "dist"), assetsInlineLimit: 0 },
        plugins: [fontLicenseGuard()],
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
  });
  afterAll(async () => {
    if (root !== "") await rm(root, { recursive: true, force: true });
  });

  test("fails and names the unknown font files, and only those", () => {
    expect(message).toContain("Every font file the build ships needs a checked license");
    // The stack trace follows; the problem lines are the ones naming an emitted file.
    expect(
      message
        .split("\n")
        .filter((line) => line.startsWith("  assets/"))
        .map((line) => line.trim()),
    ).toEqual([
      expect.stringMatching(
        /^assets\/fancy-[\w-]{8}\.svg \(node_modules\/fancy-icons\/dist\/fancy\.svg\)$/,
      ),
      expect.stringMatching(
        /^assets\/fancy-[\w-]{8}\.woff2 \(node_modules\/fancy-icons\/dist\/fancy\.woff2\)$/,
      ),
    ]);
  });
});
