import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getResources, locales } from "@c4visual/i18n";
import tailwindcss from "@tailwindcss/vite";
import {
  type EnvironmentOptions,
  normalizePath,
  type Plugin,
  type Rolldown,
  type UserConfig,
} from "vite";
import { BUNDLE_PATHS } from "../src/index";

/** The extension's folder (`apps/vscode`). */
export const APP_DIR = fileURLToPath(new URL("..", import.meta.url));

/** The bundles, by Vite environment name, in build order. */
export const BUNDLES = ["extension", "server", "webview"] as const;
export type BundleName = (typeof BUNDLES)[number];

/** The modules each bundle contains (Rolldown's `moduleIds`, sorted), by bundle name. */
export type BundleModules = Readonly<Record<BundleName, readonly string[]>>;

/**
 * The host needs only the two preview titles. Large JSON imports become opaque JSON.parse
 * blobs, so the leaf module's ordinary source would retain every web UI text. Project exactly
 * that module at build time; server/webview and the normal runtime source stay unchanged.
 */
function previewTitleData(): Plugin {
  const source = normalizePath(
    resolve(APP_DIR, "../../packages/i18n/src/editor-preview-titles.ts"),
  );
  return {
    name: "c4visual-preview-title-data",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "extension",
    enforce: "pre",
    transform(_code, id) {
      if (normalizePath(id) !== source) return;
      const titles = Object.fromEntries(
        locales.map((locale) => [locale, getResources(locale, "ui").editor.preview.title]),
      );
      return { code: `export const editorPreviewTitles = ${JSON.stringify(titles)};\n`, map: null };
    },
  };
}

/**
 * A bundle for Node (the extension host or the language server's process): Vite's SSR build
 * (Rolldown) as CommonJS (`.cjs`, which the extension host loads with `require`), every
 * dependency inlined, the workspace packages' TypeScript sources and JSON resources included,
 * Node built-ins and `vscode` (the extension host's API, which exists only at runtime) left as
 * `require` calls, no code splitting. Not minified, so stack traces stay readable; license
 * comments are kept. Node 20 is what VS Code 1.91 (`engines.vscode`) runs extensions on.
 */
function nodeBundle(
  entry: string,
  file: string,
  outDir: string,
  first: boolean,
): EnvironmentOptions {
  return {
    consumer: "server",
    resolve: { noExternal: true, external: ["vscode"] },
    build: {
      ssr: true,
      target: "node20",
      outDir,
      emptyOutDir: first,
      minify: false,
      sourcemap: false,
      reportCompressedSize: false,
      rolldownOptions: {
        input: join(APP_DIR, entry),
        external: ["vscode"],
        output: { format: "cjs", entryFileNames: basename(file), codeSplitting: false },
      },
    },
  };
}

/**
 * The preview's browser bundle: one ES module and one style sheet under fixed names, which the
 * extension links from the page it writes (`src/preview-html.ts`), and IBM Plex's font files
 * under their own names beside them (the style sheet's `url()`s are relative: the config's `base`
 * is `./`). Minified; no HTML (the extension writes the page with its CSP nonce), no module
 * preload polyfill, no asset inlined as a `data:` URL (the CSP's `font-src` takes the extension's
 * files only).
 */
function webviewBundle(outDir: string): EnvironmentOptions {
  return {
    consumer: "client",
    build: {
      outDir: join(outDir, relative("dist", BUNDLE_PATHS.webview)),
      emptyOutDir: true,
      target: "es2022",
      sourcemap: false,
      reportCompressedSize: false,
      modulePreload: false,
      cssCodeSplit: false,
      assetsInlineLimit: 0,
      copyPublicDir: false,
      // One script on purpose (the page links one file): no warning for its size (kB).
      chunkSizeWarningLimit: 2048,
      rolldownOptions: {
        input: join(APP_DIR, "src", "webview", "main.tsx"),
        // React Flow's `"use client"` means nothing outside React Server Components.
        onLog(level, log, handler) {
          if (log.code !== "MODULE_LEVEL_DIRECTIVE") handler(level, log);
        },
        output: {
          entryFileNames: basename(BUNDLE_PATHS.webviewScript),
          assetFileNames: (asset) =>
            asset.names.some((name) => name.endsWith(".css"))
              ? basename(BUNDLE_PATHS.webviewStyle)
              : "[name][extname]",
          codeSplitting: false,
        },
      },
    },
  };
}

/**
 * The modules of a build's chunks and the source files of its assets (the font files of
 * `@ibm/plex-*`, whose licence the notices must carry too), absolute and sorted.
 */
function moduleIdsOf(
  output: Rolldown.RolldownOutput | Rolldown.RolldownOutput[] | Rolldown.RolldownWatcher,
): string[] {
  if (!Array.isArray(output) && !("output" in output)) throw new Error("no watch builds");
  const items = (Array.isArray(output) ? output : [output]).flatMap((result) => result.output);
  const ids = items.flatMap((item) =>
    item.type === "chunk"
      ? item.moduleIds
      : item.originalFileNames.map((name) => resolve(APP_DIR, name)),
  );
  return [...new Set(ids)].sort();
}

/** What {@link bundleConfig} needs. */
export interface BundleConfigOptions {
  /** Stands for `dist/` (`BUNDLE_PATHS`). */
  readonly outDir: string;
  /** Runs after the three builds, with the modules of each bundle: writes the `.vsix`. */
  readonly afterBuild: (modules: BundleModules) => Promise<void> | void;
  readonly logLevel?: UserConfig["logLevel"];
}

/**
 * The Vite config of `pnpm build`: three environments, built in order by the builder's
 * `buildApp`: the extension host's entry point (it empties `outDir`), the language server and the
 * preview, then `afterBuild`.
 */
export function bundleConfig(options: BundleConfigOptions): UserConfig {
  const { outDir } = options;
  return {
    root: APP_DIR,
    // The extension reads no environment at build time; a local .env stays out of the bundles.
    envDir: false,
    publicDir: false,
    // The preview's style sheet links its fonts relatively (the webview serves them beside it).
    base: "./",
    // The preview's Tailwind CSS 4 (`src/webview/main.css`); the Node bundles import no CSS.
    plugins: [tailwindcss(), previewTitleData()],
    logLevel: options.logLevel ?? "info",
    environments: {
      extension: nodeBundle("src/extension.ts", BUNDLE_PATHS.extension, outDir, true),
      server: nodeBundle("src/server.ts", BUNDLE_PATHS.server, outDir, false),
      webview: webviewBundle(outDir),
    },
    builder: {
      async buildApp(builder) {
        const modules: Partial<Record<BundleName, readonly string[]>> = {};
        for (const name of BUNDLES) {
          const environment = builder.environments[name];
          if (!environment) throw new Error(`no environment ${name}`);
          modules[name] = moduleIdsOf(await builder.build(environment));
        }
        await options.afterBuild(modules as BundleModules);
      },
    },
  };
}
