import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

// Separate from vite.config.ts, whose SSR bundle settings (everything inlined) are for `pnpm build`
// only. `test/global.setup.ts` runs `test/bundle.setup.ts` (the bundles, built once into a
// temporary folder for test/bundle.test.ts) and `test/database.setup.ts` (the migrated PGlite
// database every test database boots from).
export default defineConfig({
  test: {
    globalSetup: ["./test/global.setup.ts"],
    // Every test file runs in its own process, which loads the whole server and boots PGlite.
    // Vitest's default of one process per core minus one starts all files at once on a big machine,
    // next to the other packages' tests in `pnpm test`. Eight finish as early, since the longest
    // file (test/uploads.test.ts) sets the run time, with a fraction of the memory and a lower peak
    // load (on 32 cores: about 75 % of the machine instead of 95 % for the suite alone).
    maxWorkers: Math.max(1, Math.min(8, availableParallelism() - 1)),
    // PGlite is PostgreSQL compiled to WebAssembly (9 MB). Without TurboFan, V8 does not optimize its
    // hot functions again on background threads in every process: about a tenth less CPU and no
    // slower, since the tests' queries are tiny.
    execArgv: ["--liftoff-only"],
  },
});
