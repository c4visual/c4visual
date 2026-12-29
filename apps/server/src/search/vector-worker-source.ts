// The worker that compares vectors from the TypeScript sources (`pnpm dev`, `pnpm start`, tests; the bundle
// starts dist/vector-worker.mjs instead): registers the resolve hooks before anything else is imported.

import "../resolve-hooks.ts";

await import("./vector-worker.ts");
