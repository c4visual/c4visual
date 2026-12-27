import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { createBuilder, type LogLevel } from "vite";
import { bundledPackages, bundleNotices } from "../../../scripts/license-notices.mjs";
import { renderSbom } from "../../../scripts/sbom.mjs";
import { BUNDLE_PATHS } from "../src/index";
import { APP_DIR, type BundleModules, bundleConfig } from "./bundles";
import { extensionChangelog } from "./changelog";
import { extensionGrammar, type TextMateGrammar } from "./grammar";
import { manifestNls, NLS_FILES } from "./nls";
import {
  CHANGELOG_FILE,
  type ExtensionFile,
  type ExtensionManifest,
  LICENSE_FILE,
  NOTICES_FILE,
  packVsix,
  README_FILE,
  shippedManifest,
} from "./vsix";

/** The repository's root folder: its LICENSE is the extension's. */
const REPO_ROOT = join(APP_DIR, "..", "..");

/** `dist/` of `pnpm build`. */
export const DIST_DIR = join(APP_DIR, "dist");

/** Machine-readable inventory inside and beside the release extension. */
export const SBOM_FILE = "c4visual-vscode.cdx.json";

/**
 * The most the `.vsix` may weigh (test/vsix.test.ts): a story that bundles more raises it in the
 * same change and says why, so no dependency slips in unnoticed. 1 MiB held the skeleton and the
 * language server (about 0.6 MB). The preview brings it to about 1.8 MB: ELK in the
 * server (elkjs' bundled build, 2.6 MB unminified), the preview's script (React, React Flow, the
 * canvas and both languages' texts, 0.8 MB minified) and IBM Plex (ten font files, 0.18 MB).
 * 2.75 MiB since #568: the server and the preview each hold all of the app's texts in both languages (about
 * 0.44 MB packed together), so each story of the web app adds some; no new dependency is in it.
 */
export const VSIX_BUDGET_BYTES = 2.75 * 1024 * 1024;

/** The `.vsix` file name for a manifest: `<name>-<version>.vsix`, as `vsce package` names it. */
export function vsixFileName(manifest: ExtensionManifest): string {
  return `${manifest.name}-${manifest.version}.vsix`;
}

/** The intro of the extension's notices (scripts/license-notices.mjs `renderNotices`). */
const NOTICES_INTRO = [
  "C4visual is licensed under the MIT License (LICENSE.txt). The C4visual extension for VS Code",
  "contains the bundles dist/extension.cjs, dist/server.cjs and dist/webview/, which include the",
  "following npm packages. Each entry below reproduces the license and notice files the package",
  "ships, and the attribution of each file in it that is under another license than the package",
  "(shown after a semicolon in the index).",
  "",
];

/** The generated grammar of `@c4visual/dsl/textmate`, as Langium writes it. */
export function generatedGrammar(): TextMateGrammar {
  const path = createRequire(join(APP_DIR, "package.json")).resolve("@c4visual/dsl/textmate");
  return JSON.parse(readFileSync(path, "utf8")) as TextMateGrammar;
}

/** The grammar the `.vsix` ships: {@link extensionGrammar} of the generated one. */
export function shippedGrammar(): TextMateGrammar {
  return extensionGrammar(generatedGrammar());
}

/** The source manifest, `apps/vscode/package.json`. */
export function sourceManifest(): ExtensionManifest {
  return JSON.parse(readFileSync(join(APP_DIR, "package.json"), "utf8")) as ExtensionManifest;
}

/**
 * Writes the `.vsix` into `outDir` (which stands for `dist/` and holds the bundles) and returns
 * its path: the {@link shippedManifest}, `package.nls.json` and `package.nls.de.json` from
 * `packages/i18n`, the language configuration, the TextMate grammar of `@c4visual/dsl/textmate`
 * with the patterns of {@link extensionGrammar} (also written into `outDir`), the
 * bundles, the repository's LICENSE, `THIRD-PARTY-NOTICES.txt` of the npm packages in `modules`,
 * `apps/vscode/README.md`, the details page, the release sections of the repository's
 * `CHANGELOG.md` (`extensionChangelog`) and the listing's icon (`media/icon.png`).
 */
export function writeVsix(outDir: string, modules: BundleModules): string {
  const encoder = new TextEncoder();
  const json = (value: unknown) => encoder.encode(`${JSON.stringify(value, null, 2)}\n`);
  writeFileSync(join(outDir, relative("dist", BUNDLE_PATHS.grammar)), json(shippedGrammar()));

  const manifest = shippedManifest(sourceManifest());
  const built = (path: string): ExtensionFile => ({
    path,
    data: readFileSync(join(outDir, relative("dist", path))),
  });
  const moduleIds = Object.values(modules).flat();
  const notices = bundleNotices(moduleIds, NOTICES_INTRO);
  const sbom = renderSbom(bundledPackages(moduleIds), {
    name: "C4visual VS Code",
    version: manifest.version,
  });
  writeFileSync(join(outDir, SBOM_FILE), sbom);
  // The preview's folder: its script, its style sheet and the font files the style sheet links.
  const webview = readdirSync(join(outDir, relative("dist", BUNDLE_PATHS.webview)))
    .sort()
    .map((name) => built(`${BUNDLE_PATHS.webview}/${name}`));
  const files: ExtensionFile[] = [
    { path: "package.json", data: json(manifest) },
    { path: NLS_FILES.en, data: json(manifestNls("en")) },
    { path: NLS_FILES.de, data: json(manifestNls("de")) },
    {
      path: "language-configuration.json",
      data: readFileSync(join(APP_DIR, "language-configuration.json")),
    },
    { path: LICENSE_FILE, data: readFileSync(join(REPO_ROOT, "LICENSE")) },
    { path: NOTICES_FILE, data: encoder.encode(notices) },
    { path: SBOM_FILE, data: encoder.encode(sbom) },
    { path: README_FILE, data: readFileSync(join(APP_DIR, README_FILE)) },
    {
      path: CHANGELOG_FILE,
      data: encoder.encode(
        extensionChangelog(readFileSync(join(REPO_ROOT, "CHANGELOG.md"), "utf8")),
      ),
    },
    ...(manifest.icon
      ? [{ path: manifest.icon, data: readFileSync(join(APP_DIR, manifest.icon)) }]
      : []),
    built(BUNDLE_PATHS.extension),
    built(BUNDLE_PATHS.server),
    ...webview,
    built(BUNDLE_PATHS.grammar),
  ];
  const vsix = join(outDir, vsixFileName(manifest));
  writeFileSync(vsix, packVsix(manifest, manifestNls("en"), files));
  return vsix;
}

/** What {@link buildVsix} built. */
export interface VsixBuild {
  /** The absolute path of the `.vsix`. */
  readonly vsix: string;
  readonly modules: BundleModules;
}

/**
 * Builds the bundles and the `.vsix` into `outDir` as `pnpm build` does into `dist/`
 * (vite.config.ts), with the same config: for tests, which build into a temporary folder.
 */
export async function buildVsix(outDir: string, logLevel: LogLevel = "warn"): Promise<VsixBuild> {
  // Vitest sets NODE_ENV to "test", with which Vite bundles React's development build: 68 KB more
  // than what ships, and other code.
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    return await build(outDir, logLevel);
  } finally {
    if (before === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = before;
  }
}

async function build(outDir: string, logLevel: LogLevel): Promise<VsixBuild> {
  let result: VsixBuild | undefined;
  const builder = await createBuilder({
    configFile: false,
    ...bundleConfig({
      outDir,
      logLevel,
      afterBuild: (modules) => {
        result = { vsix: writeVsix(outDir, modules), modules };
      },
    }),
  });
  await builder.buildApp();
  if (!result) throw new Error("the build wrote no .vsix");
  return result;
}
