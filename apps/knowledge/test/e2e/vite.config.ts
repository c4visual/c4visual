import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/** Bundles `start.ts` for `pnpm e2e` (scripts/e2e.mjs) into the folder given with `--outDir`. */
export default defineConfig({
  envDir: false,
  build: {
    ssr: fileURLToPath(new URL("./start.ts", import.meta.url)),
    target: "node24",
    emptyOutDir: false,
    rolldownOptions: { output: { entryFileNames: "start.mjs", codeSplitting: false } },
  },
  ssr: { target: "node", noExternal: true },
});
