// The import worker from the TypeScript sources (`pnpm dev`, `pnpm start`, tests; the bundle
// starts dist/import-worker.mjs instead): registers the resolve hooks before the reader is
// imported, as model/compile-worker-source.ts does for the compiler.

import "../resolve-hooks.ts";

await import("./import-worker.ts");
