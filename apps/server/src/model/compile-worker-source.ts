// The compile worker from the TypeScript sources (`pnpm dev`, `pnpm start`, tests; the bundle
// starts dist/compile-worker.mjs instead). A worker thread inherits `--import` flags, but Vitest's
// processes have no resolve hooks, so this registers them before the engine is imported: static
// imports are resolved before any module runs, hence the dynamic import.

import "../resolve-hooks.ts";

await import("./compile-worker.ts");
