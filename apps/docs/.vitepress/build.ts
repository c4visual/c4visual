import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import type { Plugin } from "vitepress";
import { publicFile } from "../../server/src/web/help.ts";

/**
 * The manifest the server reads (apps/server/src/web/help.ts): every file of the built site, and
 * the hashes of the inline scripts its pages carry (VitePress's theme check and platform class),
 * which the server's Content-Security-Policy allows for the help, never `'unsafe-inline'`.
 */
export const MANIFEST = "manifest.json";

/** The files below `dir`, relative, with `/`, sorted. */
function filesBelow(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
}

/** The `'sha256-…'` sources of the inline scripts in `html`, as a CSP names them. */
export function inlineScriptHashes(html: string): string[] {
  return [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map(
      ([, script]) =>
        `'sha256-${createHash("sha256")
          .update(script ?? "")
          .digest("base64")}'`,
    )
    .filter((hash, index, all) => all.indexOf(hash) === index);
}

/** Writes {@link MANIFEST} into the built site `outDir`. */
export function writeManifest(outDir: string): void {
  const files = filesBelow(outDir).filter((file) => file !== MANIFEST);
  // The server serves exactly what its rule accepts and disables the whole help on any other name.
  const refused = files.filter((file) => !publicFile(file));
  if (refused.length > 0)
    throw new Error(`The server (apps/server/src/web/help.ts) would refuse: ${refused.join(", ")}`);
  const hashes = new Set<string>();
  for (const file of files.filter((name) => name.endsWith(".html")))
    for (const hash of inlineScriptHashes(readFileSync(join(outDir, file), "utf8")))
      hashes.add(hash);
  const manifest = { version: 2, files, scriptHashes: [...hashes].sort() };
  writeFileSync(join(outDir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
}

/**
 * The site's own files in the build:
 * - the app's favicon (`apps/web/public/favicon.svg`) as the site's, so the help and the app
 *   share one icon;
 * - `modules` (beside the site): the modules of the browser bundle (Rollup's `moduleIds`, repo
 *   relative), from which `pnpm third-party-notices --modules` lists the npm packages the help
 *   ships in the image. The server-side render bundle (`.vitepress/.temp`) ships nothing.
 */
export function siteFiles(options: { favicon: string; modules: string; root: string }): Plugin {
  return {
    name: "c4visual-docs:site-files",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!request.url?.split("?")[0]?.endsWith("/favicon.svg")) return next();
        response.setHeader("Content-Type", "image/svg+xml");
        response.end(readFileSync(options.favicon));
      });
    },
    generateBundle(output, bundle) {
      if ((output.dir ?? "").split(sep).join("/").endsWith("/.temp")) return;
      this.emitFile({
        type: "asset",
        fileName: "favicon.svg",
        source: readFileSync(options.favicon),
      });
      const modules = new Set<string>();
      for (const item of Object.values(bundle))
        if (item.type === "chunk")
          for (const id of item.moduleIds) {
            // Virtual modules (`\0…`, VitePress's `/@siteData`) lie outside the repository.
            const path = relative(options.root, id).split(sep).join("/");
            if (!id.startsWith("\0") && !path.startsWith("../")) modules.add(path);
          }
      mkdirSync(dirname(options.modules), { recursive: true });
      writeFileSync(options.modules, `${JSON.stringify([...modules].sort(), null, 2)}\n`);
    },
  };
}
