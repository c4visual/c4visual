// Lets plain Node (type stripping) run the TypeScript sources of the workspace packages, which
// import each other without an extension (`./compile`) or with `.js` (Langium style:
// `./c4visual-module.js`). `pnpm dev` and `pnpm start` register it with
// `node --import ./src/resolve-hooks.ts`; a bundled build does not need it.
//
// Only relative imports from `.ts` files are touched, and only when the specifier as written
// names no file: then `<specifier>.ts`, `<specifier>/index.ts` (or `.js` → `.ts`) is tried.

import { statSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

function isFile(url: URL): boolean {
  try {
    return statSync(fileURLToPath(url)).isFile();
  } catch {
    return false;
  }
}

function candidates(specifier: string): string[] {
  if (specifier.endsWith(".js")) return [`${specifier.slice(0, -".js".length)}.ts`];
  if (specifier.endsWith(".ts")) return [];
  return [`${specifier}.ts`, `${specifier}/index.ts`];
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL;
    if (
      parent?.startsWith("file:") &&
      parent.endsWith(".ts") &&
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !isFile(new URL(specifier, parent))
    ) {
      for (const candidate of candidates(specifier)) {
        const url = new URL(candidate, parent);
        if (isFile(url)) return nextResolve(url.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});
