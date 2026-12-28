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
/** `vite build --mode reader` adds {@link READER_FILE} to an existing `dist/`. */
export const READER_MODE = "reader";
/** `vite build --mode health` adds {@link HEALTH_FILE} to an existing `dist/`. */
export const HEALTH_MODE = "health";
export const NOTICES_FILE = "THIRD-PARTY-NOTICES.txt";
/** The list of components the image carries. */
export const SBOM_FILE = "c4visual-knowledge.cdx.json";

const NOTICES_INTRO = [
  "C4visual is licensed under the MIT License (LICENSE). The image of the knowledge container",
  `contains the bundle ${BUNDLE_FILE}, which includes the following npm packages. Each entry below`,
  "reproduces the license and notice files the package ships, and the attribution of each file in",
  "it that is under another license than the package (shown after a semicolon in the index).",
  "",
  "The image is based on the official Node.js image (Debian). Node.js and the Debian packages it",
  "contains are separate programs under their own licenses: see /usr/share/doc/*/copyright in the",
  "image and https://github.com/nodejs/node/blob/main/LICENSE.",
  "",
];

/** Notices and list of components of exactly the packages whose modules the bundle contains. */
function thirdPartyNotices(): Plugin {
  return {
    name: "c4visual-knowledge-third-party-notices",
    apply: "build",
    generateBundle(_options, bundle) {
      const modules = Object.values(bundle).flatMap((item) =>
        item.type === "chunk" ? item.moduleIds : [],
      );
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

function bundle(entry: string, file: string, first: boolean): UserConfig {
  return {
    // The container reads its settings when it starts; a local .env stays out of builds.
    envDir: false,
    plugins: first ? [thirdPartyNotices()] : [],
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
    ? bundle("src/health.ts", HEALTH_FILE, false)
    : mode === READER_MODE
      ? bundle("src/reading/reader-process.ts", READER_FILE, false)
      : bundle("src/main.ts", BUNDLE_FILE, true),
);
