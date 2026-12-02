import { defineConfig } from "vitest/config";

// Separate from vite.config.ts, whose SSR bundle settings (everything inlined) are for `pnpm build`
// only. `test/bundle.setup.ts` builds the bundle once into a temporary folder for the smoke test.
export default defineConfig({
  test: {
    globalSetup: ["./test/bundle.setup.ts"],
    // Compiling the example and spawning the bundle take a few seconds on a busy machine.
    testTimeout: 30_000,
  },
});
