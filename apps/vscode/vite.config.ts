import { defineConfig } from "vite";
import { DIST_DIR, writeVsix } from "./packaging/build";
import { bundleConfig } from "./packaging/bundles";

/**
 * `pnpm build` (`vite build --configLoader runner`): the extension host's entry point, the
 * language server and the preview into `dist/` (packaging/bundles.ts), then the `.vsix` next to
 * them (packaging/build.ts). The module runner loads this config, so the packaging can import the
 * workspace packages' TypeScript sources (`@c4visual/i18n` for the nls files).
 */
export default defineConfig(
  bundleConfig({
    outDir: DIST_DIR,
    afterBuild: (modules) => {
      console.info(`Wrote ${writeVsix(DIST_DIR, modules)}`);
    },
  }),
);
