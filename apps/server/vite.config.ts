import { copyFileSync, cpSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin, type UserConfig } from "vite";

/** The server in `dist/` (`node dist/server.mjs`), the Docker image's entry point. */
export const BUNDLE_FILE = "server.mjs";
/** `node dist/hash-password.mjs`: a hash for `C4V_ADMIN_PASSWORD_HASH` (src/cli/hash-password.ts). */
export const HASH_PASSWORD_FILE = "hash-password.mjs";
/** `node dist/support.mjs`: the support file without a running server (src/cli/support.ts, ADR-0056). */
export const SUPPORT_FILE = "support.mjs";
/** `vite build --mode support` adds {@link SUPPORT_FILE} to an existing `dist/`. */
export const SUPPORT_MODE = "support";
/** The drizzle-kit migrations next to the bundle (`src/db/migrate.ts` looks there first). */
export const MIGRATIONS_DIR = "drizzle";
/** `vite build --mode hash-password` adds {@link HASH_PASSWORD_FILE} to an existing `dist/`. */
export const HASH_PASSWORD_MODE = "hash-password";
/**
 * The compiler in a worker thread (src/model/compile-worker.ts), next to the server, which starts
 * it (`COMPILE_WORKER_BUNDLE` of src/model/compile-pool.ts) and hashes it as the engine version.
 */
export const COMPILE_WORKER_FILE = "compile-worker.mjs";
/** `vite build --mode compile-worker` adds {@link COMPILE_WORKER_FILE} to an existing `dist/`. */
export const COMPILE_WORKER_MODE = "compile-worker";
/**
 * The spreadsheet reader in a worker thread (src/write/import-worker.ts), next to the server,
 * which starts it (`IMPORT_WORKER_BUNDLE` of src/write/import-reader.ts).
 */
export const IMPORT_WORKER_FILE = "import-worker.mjs";
/** `vite build --mode import-worker` adds {@link IMPORT_WORKER_FILE} to an existing `dist/`. */
export const IMPORT_WORKER_MODE = "import-worker";
/** The worker that checks pages from outside (src/knowledge/page-worker.ts), next to the server, which starts it. */
export const PAGE_WORKER_FILE = "page-worker.mjs";
/** `vite build --mode page-worker` adds {@link PAGE_WORKER_FILE} to an existing `dist/`. */
export const PAGE_WORKER_MODE = "page-worker";
/** The worker that compares vectors (src/search/vector-worker.ts), next to the server, which starts it. */
export const VECTOR_WORKER_FILE = "vector-worker.mjs";
/** `vite build --mode vector-worker` adds {@link VECTOR_WORKER_FILE} to an existing `dist/`. */
export const VECTOR_WORKER_MODE = "vector-worker";
/**
 * The git hooks' script (src/git/git-hook.mjs, Node built-ins only), copied unchanged next to the
 * bundle, where `defaultGitHooks()` (src/git/receive.ts, `HOOK_SCRIPT_FILE`) looks for it. The
 * sh wrappers in `git-hooks/` run it; the Dockerfile copies them beside it.
 */
export const GIT_HOOK_SCRIPT_FILE = "git-hook.mjs";

const SERVER_DIR = fileURLToPath(new URL(".", import.meta.url));

/**
 * Copies `drizzle/` (the SQL migrations the server applies at startup) and the git hooks' script
 * ({@link GIT_HOOK_SCRIPT_FILE}) next to the bundle.
 */
function copyRuntimeFiles(): Plugin {
  let outDir = "dist";
  return {
    name: "c4visual:copy-runtime-files",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      cpSync(join(SERVER_DIR, MIGRATIONS_DIR), join(outDir, MIGRATIONS_DIR), { recursive: true });
      copyFileSync(
        join(SERVER_DIR, "src", "git", GIT_HOOK_SCRIPT_FILE),
        join(outDir, GIT_HOOK_SCRIPT_FILE),
      );
    },
  };
}

function bundle(entry: string, file: string, first: boolean): UserConfig {
  return {
    // The server reads its configuration at runtime; a local apps/server/.env stays out of builds.
    envDir: false,
    plugins: first ? [copyRuntimeFiles()] : [],
    build: {
      ssr: entry,
      target: "node24",
      outDir: "dist",
      emptyOutDir: first,
      minify: false,
      sourcemap: false,
      reportCompressedSize: false,
      rolldownOptions: { output: { entryFileNames: file, codeSplitting: false } },
    },
    ssr: { target: "node", noExternal: true },
  };
}

/**
 * Bundles the server for Node 24+ (`pnpm build`): `dist/server.mjs` with `dist/drizzle/` and
 * `dist/git-hook.mjs`, then `dist/hash-password.mjs` (`--mode hash-password`), `dist/support.mjs` (`--mode support`),
 * `dist/compile-worker.mjs` (`--mode compile-worker`) and `dist/import-worker.mjs`
 * (`--mode import-worker`). Vite's SSR build (Rolldown), as for the
 * CLI: every dependency inlined, the workspace packages' TypeScript sources and JSON resources
 * included, Node built-ins left as imports and no code splitting, so the engine version
 * (`src/model/engine-version.ts`) hashes the whole compiler with the compile worker's file. Not
 * minified, so stack traces stay readable; license comments are kept. The Docker image runs these
 * bundles; `pnpm dev` and `pnpm start` keep running the sources.
 */
export default defineConfig(({ mode }) => {
  if (mode === HASH_PASSWORD_MODE) {
    return bundle("src/cli/hash-password.ts", HASH_PASSWORD_FILE, false);
  }
  if (mode === SUPPORT_MODE) return bundle("src/cli/support.ts", SUPPORT_FILE, false);
  if (mode === COMPILE_WORKER_MODE) {
    return bundle("src/model/compile-worker.ts", COMPILE_WORKER_FILE, false);
  }
  if (mode === IMPORT_WORKER_MODE) {
    return bundle("src/write/import-worker.ts", IMPORT_WORKER_FILE, false);
  }
  if (mode === PAGE_WORKER_MODE) {
    return bundle("src/knowledge/page-worker.ts", PAGE_WORKER_FILE, false);
  }
  if (mode === VECTOR_WORKER_MODE) {
    return bundle("src/search/vector-worker.ts", VECTOR_WORKER_FILE, false);
  }
  return bundle("src/main.ts", BUNDLE_FILE, true);
});
