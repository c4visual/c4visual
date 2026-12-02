/**
 * `zod` for the web build: `vite.config.ts` resolves every `import … from "zod"` of the app and
 * its packages to this module, which turns zod's JIT off and re-exports zod.
 *
 * Zod decides when an object schema is built whether it may compile its parser with
 * `new Function`, probing with a caught `new Function("")`. The server's Content-Security-Policy
 * allows no `'unsafe-eval'`, so the probe fails and the browser reports a
 * `securitypolicyviolation` on every load. `jitless` skips the probe; under that policy zod could
 * not compile anyway, so parsing is exactly as fast as before.
 *
 * Setting it from the entry (`main.tsx`) would be too late: the bundler evaluates the shared chunk
 * with `@c4visual/api-contract`'s schemas before the entry's own code. A module runs before every
 * module that imports it, so here it runs before the first schema is built. The `zod/v4` imports
 * are not aliased (the alias matches the bare `zod` only) and are the same modules as `zod`.
 */
import { config } from "zod/v4/core";

config({ jitless: true });

export * from "zod/v4";
export { default } from "zod/v4";
