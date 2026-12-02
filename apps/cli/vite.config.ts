import { defineConfig, type Plugin } from "vite";
import packageJson from "../../package.json" with { type: "json" };
import { bundledPackages, bundleNotices } from "../../scripts/license-notices.mjs";
import { renderSbom } from "../../scripts/sbom.mjs";

/** The file name of the executable in `dist/` (package.json `bin`). */
export const BUNDLE_FILE = "c4visual.mjs";

/** The third-party notices beside the executable in `dist/`. */
export const NOTICES_FILE = "THIRD-PARTY-NOTICES.txt";

/** Machine-readable inventory accompanying the release executable. */
export const SBOM_FILE = "c4visual-cli.cdx.json";

/** The intro of the CLI's notices (scripts/license-notices.mjs `renderNotices`). */
const NOTICES_INTRO = [
  "C4visual is licensed under the MIT License (the LICENSE file of the C4visual repository).",
  `The command line ${BUNDLE_FILE} is one bundle that includes the following npm packages. Each`,
  "entry below reproduces the license and notice files the package ships, and the attribution of",
  "each file in it that is under another license than the package (shown after a semicolon in",
  "the index). Pass this file on with the bundle.",
  "",
];

/**
 * Writes {@link NOTICES_FILE} next to the bundle: the npm packages whose modules the bundle's
 * chunks contain (Rolldown's `moduleIds`), with their license and notice files
 * (`bundleNotices`, shared with the Docker image and the VS Code extension). The workspace's own
 * packages are C4visual's code under its LICENSE and are not listed.
 */
function thirdPartyNotices(): Plugin {
  return {
    name: "c4visual-cli-third-party-notices",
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
          name: "C4visual CLI",
          version: packageJson.version,
        }),
      });
    },
  };
}

/**
 * Bundles the CLI into one executable ES module for Node 24+ (`pnpm build` → dist/c4visual.mjs):
 * Vite's SSR build (Rolldown) with every dependency inlined, the workspace packages' TypeScript
 * sources and JSON resources included, Node built-ins left as imports, no code splitting and a
 * shebang. Not minified, so stack traces stay readable; license comments are kept. Beside it,
 * dist/THIRD-PARTY-NOTICES.txt lists the inlined npm packages with their licenses.
 */
export default defineConfig({
  plugins: [thirdPartyNotices()],
  build: {
    ssr: "src/main.ts",
    target: "node24",
    outDir: "dist",
    emptyOutDir: true,
    minify: false,
    sourcemap: false,
    reportCompressedSize: false,
    rolldownOptions: {
      output: {
        entryFileNames: BUNDLE_FILE,
        codeSplitting: false,
        banner: "#!/usr/bin/env node",
      },
    },
  },
  ssr: { target: "node", noExternal: true },
});
