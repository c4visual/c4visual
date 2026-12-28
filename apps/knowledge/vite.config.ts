import { readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { defineConfig, type Plugin, type UserConfig } from "vite";
import packageJson from "../../package.json" with { type: "json" };
import { bundledPackages, bundleNotices } from "../../scripts/license-notices.mjs";
import { renderSbom } from "../../scripts/sbom.mjs";

/** The container's program (`node knowledge.mjs`). */
export const BUNDLE_FILE = "knowledge.mjs";
/** Its health check (`node health.mjs`), Node built-ins only. */
export const HEALTH_FILE = "health.mjs";
/** The program of the process that reads one file (`src/reading/reader-process.ts`), started by {@link BUNDLE_FILE}. */
export const READER_FILE = "reader.mjs";
/** `vite build --mode reader` adds {@link READER_FILE} to an existing `dist/`, and as the last one the notices of both programs. */
export const READER_MODE = "reader";
/** `vite build --mode health` adds {@link HEALTH_FILE} to an existing `dist/`. */
export const HEALTH_MODE = "health";
export const NOTICES_FILE = "THIRD-PARTY-NOTICES.txt";
/** The list of components the image carries. */
export const SBOM_FILE = "c4visual-knowledge.cdx.json";

const NOTICES_INTRO = [
  "C4visual is licensed under the MIT License (LICENSE). The image of the knowledge container",
  `contains the bundles ${BUNDLE_FILE} and ${READER_FILE}, which include the following npm packages.`,
  "Each entry below reproduces the license and notice files the package ships, and the attribution",
  "of each file in it that is under another license than the package (shown after a semicolon in",
  "the index).",
  "",
  "The image is based on the official Node.js image (Debian). Node.js and the Debian packages it",
  "contains are separate programs under their own licenses: see /usr/share/doc/*/copyright in the",
  "image and https://github.com/nodejs/node/blob/main/LICENSE.",
  "",
];

/** The modules of {@link BUNDLE_FILE}, from its build to that of the reader; not in the finished `dist/`. */
const MODULES_FILE = "modules.json";

/**
 * Notices and list of components of exactly the packages whose modules the two programs contain. Each is a build of its own, so the first one
 * leaves its modules for the last one.
 */
function thirdPartyNotices(isLast: boolean): Plugin {
  let outDir = "";
  return {
    name: "c4visual-knowledge-third-party-notices",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    generateBundle(_options, bundle) {
      const own = Object.values(bundle).flatMap((item) =>
        item.type === "chunk" ? item.moduleIds : [],
      );
      if (!isLast) {
        this.emitFile({ type: "asset", fileName: MODULES_FILE, source: JSON.stringify(own) });
        return;
      }
      const file = join(outDir, MODULES_FILE);
      const modules = [...(JSON.parse(readFileSync(file, "utf8")) as string[]), ...own];
      rmSync(file);
      this.emitFile({
        type: "asset",
        fileName: NOTICES_FILE,
        source: bundleNotices(modules, NOTICES_INTRO),
      });
      this.emitFile({
        type: "asset",
        fileName: SBOM_FILE,
        source: renderSbom(bundledPackages(modules), {
          name: "C4visual knowledge container",
          version: packageJson.version,
        }),
      });
    },
  };
}

function bundle(
  entry: string,
  file: string,
  { first = false, notices }: { readonly first?: boolean; readonly notices?: Plugin } = {},
): UserConfig {
  return {
    // The container reads its settings when it starts; a local .env stays out of builds.
    envDir: false,
    plugins: notices === undefined ? [] : [notices],
    build: {
      ssr: entry,
      target: "node24",
      outDir: "dist",
      emptyOutDir: first,
      minify: false,
      sourcemap: false,
      reportCompressedSize: false,
      rolldownOptions: { output: { entryFileNames: file, codeSplitting: false } },
    },
    ssr: { target: "node", noExternal: true },
  };
}

/** Bundles the container's program for Node 24+ as the server is (ADR-0033): one file each, not minified. */
export default defineConfig(({ mode }) =>
  mode === HEALTH_MODE
    ? bundle("src/health.ts", HEALTH_FILE)
    : mode === READER_MODE
      ? bundle("src/reading/reader-process.ts", READER_FILE, { notices: thirdPartyNotices(true) })
      : bundle("src/main.ts", BUNDLE_FILE, { first: true, notices: thirdPartyNotices(false) }),
);
