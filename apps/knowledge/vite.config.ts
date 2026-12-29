import { readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { defineConfig, type Plugin, type UserConfig } from "vite";
import packageJson from "../../package.json" with { type: "json" };
import { bundledPackages, bundleNotices } from "../../scripts/license-notices.mjs";
import { renderSbom } from "../../scripts/sbom.mjs";
import onnxRuntime from "./licences/onnxruntime/parts.json" with { type: "json" };

/** The container's program (`node knowledge.mjs`). */
export const BUNDLE_FILE = "knowledge.mjs";
/** Its health check (`node health.mjs`), Node built-ins only. */
export const HEALTH_FILE = "health.mjs";
/** The program of the process that reads one file (`src/reading/reader-process.ts`), started by {@link BUNDLE_FILE}. */
export const READER_FILE = "reader.mjs";
/** `vite build --mode reader` adds {@link READER_FILE} to an existing `dist/`. */
export const READER_MODE = "reader";
/** The program of the process with the search model (`src/meaning/model-process.ts`), started by {@link BUNDLE_FILE}. */
export const MODEL_FILE = "model.mjs";
/** `vite build --mode model` adds {@link MODEL_FILE} to an existing `dist/`, and as the last one the notices of all programs. */
export const MODEL_MODE = "model";
/** `vite build --mode health` adds {@link HEALTH_FILE} to an existing `dist/`. */
export const HEALTH_MODE = "health";
export const NOTICES_FILE = "THIRD-PARTY-NOTICES.txt";
/** The list of components the image carries. */
export const SBOM_FILE = "c4visual-knowledge.cdx.json";

const NOTICES_INTRO = [
  "C4visual is licensed under the MIT License (LICENSE). The image of the knowledge container",
  `contains the bundles ${BUNDLE_FILE}, ${READER_FILE} and ${MODEL_FILE}, which include the following npm`,
  "packages; onnxruntime-node and onnxruntime-common lie unmodified in node_modules/, for Linux only.",
  "Each entry below reproduces the license and notice files the package ships, and the attribution",
  "of each file in it that is under another license than the package (shown after a semicolon in",
  "the index).",
  "",
  "licences/onnxruntime/ has the license of ONNX Runtime and its maker's notices for the parts its native",
  "library may contain. licences/search-model/ has the license and the origin of the search model in model/,",
  "Snowflake/snowflake-arctic-embed-m-v2.0 (Apache-2.0).",
  "",
  "The image is based on the official Node.js image (Debian). Node.js and the Debian packages it",
  "contains are separate programs under their own licenses: see /usr/share/doc/*/copyright in the",
  "image and https://github.com/nodejs/node/blob/main/LICENSE.",
  "",
];

/** Native, so not bundled: the image has it beside {@link MODEL_FILE}. */
const NATIVE = "onnxruntime-node";
const require = createRequire(import.meta.url);
const nativeFile = require.resolve(`${NATIVE}/package.json`);
const NATIVE_PACKAGES = [nativeFile, createRequire(nativeFile).resolve("onnxruntime-common")];

/** What is in the image and no npm package. The model's checksum stands in the Dockerfile. */
const OTHER_COMPONENTS = [
  {
    type: "machine-learning-model",
    "bom-ref":
      "pkg:huggingface/Snowflake/snowflake-arctic-embed-m-v2.0@95c2741480856aa9666782eb4afe11959938017f",
    name: "Snowflake/snowflake-arctic-embed-m-v2.0",
    version: "95c2741480856aa9666782eb4afe11959938017f",
    purl: "pkg:huggingface/Snowflake/snowflake-arctic-embed-m-v2.0@95c2741480856aa9666782eb4afe11959938017f",
    licenses: [{ license: { id: "Apache-2.0" } }],
  },
  ...onnxRuntime.parts.map(({ name, version, license, source }) => {
    const reference = `onnxruntime-${onnxRuntime.version}/${name}`;
    return {
      type: "library",
      "bom-ref": reference,
      name,
      ...(version === undefined ? {} : { version }),
      licenses: [{ license: { name: license } }],
      externalReferences: [{ type: "vcs", url: source }],
    };
  }),
];

/** The modules of the programs built so far; not in the finished `dist/`. */
const MODULES_FILE = "modules.json";

/**
 * Notices and list of components of exactly the packages whose modules the programs contain, and the native ones. Each is a build of its own, so
 * every one leaves its modules for the next.
 */
function thirdPartyNotices(place: "first" | "between" | "last"): Plugin {
  let outDir = "";
  return {
    name: "c4visual-knowledge-third-party-notices",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    generateBundle(_options, bundle) {
      const file = join(outDir, MODULES_FILE);
      const modules = [
        ...(place === "first" ? [] : (JSON.parse(readFileSync(file, "utf8")) as string[])),
        ...Object.values(bundle).flatMap((item) => (item.type === "chunk" ? item.moduleIds : [])),
      ];
      if (place !== "last") {
        this.emitFile({ type: "asset", fileName: MODULES_FILE, source: JSON.stringify(modules) });
        return;
      }
      rmSync(file);
      modules.push(...NATIVE_PACKAGES);
      this.emitFile({
        type: "asset",
        fileName: NOTICES_FILE,
        source: bundleNotices(modules, NOTICES_INTRO),
      });
      const artifact = { name: "C4visual knowledge container", version: packageJson.version };
      this.emitFile({
        type: "asset",
        fileName: SBOM_FILE,
        source: renderSbom(bundledPackages(modules), artifact, OTHER_COMPONENTS),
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
      rolldownOptions: {
        external: [NATIVE],
        output: { entryFileNames: file, codeSplitting: false },
      },
    },
    ssr: { target: "node", noExternal: true, external: [NATIVE] },
  };
}

/** Bundles the container's program for Node 24+ as the server is (ADR-0033): one file each, not minified. */
export default defineConfig(({ mode }) => {
  switch (mode) {
    case HEALTH_MODE:
      return bundle("src/health.ts", HEALTH_FILE);
    case READER_MODE:
      return bundle("src/reading/reader-process.ts", READER_FILE, {
        notices: thirdPartyNotices("between"),
      });
    case MODEL_MODE:
      return bundle("src/meaning/model-process.ts", MODEL_FILE, {
        notices: thirdPartyNotices("last"),
      });
    default:
      return bundle("src/main.ts", BUNDLE_FILE, {
        first: true,
        notices: thirdPartyNotices("first"),
      });
  }
});
