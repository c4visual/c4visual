// The worker that checks pages from the TypeScript sources (`pnpm dev`, `pnpm start`, tests; the bundle
// starts dist/page-worker.mjs instead): registers the resolve hooks before the check is
// imported, as model/compile-worker-source.ts does for the compiler.

import "../resolve-hooks.ts";

await import("./page-worker.ts");
