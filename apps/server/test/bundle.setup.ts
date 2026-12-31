import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import type { TestProject } from "vitest/node";
import {
  COMPILE_WORKER_MODE,
  HASH_PASSWORD_MODE,
  IMPORT_WORKER_MODE,
  PAGE_WORKER_MODE,
  SUPPORT_MODE,
  VECTOR_WORKER_MODE,
} from "../vite.config.ts";

declare module "vitest" {
  export interface ProvidedContext {
    /** Absolute path of the folder with the bundles (`pnpm build`'s dist/), built once per run. */
    bundleDir: string;
  }
}

/**
 * Builds the bundles with the real vite.config.ts into a temporary folder (not dist/, which
 * `pnpm build` may write at the same time), so test/bundle.test.ts runs what `pnpm build` ships.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const outDir = await mkdtemp(join(tmpdir(), "c4visual-server-bundle-"));
  const root = fileURLToPath(new URL("..", import.meta.url));
  const configFile = fileURLToPath(new URL("../vite.config.ts", import.meta.url));
  for (const mode of [
    "production",
    HASH_PASSWORD_MODE,
    COMPILE_WORKER_MODE,
    IMPORT_WORKER_MODE,
    PAGE_WORKER_MODE,
    SUPPORT_MODE,
    VECTOR_WORKER_MODE,
  ]) {
    await build({
      root,
      configFile,
      mode,
      logLevel: "warn",
      build: { outDir, emptyOutDir: mode === "production" },
    });
  }
  project.provide("bundleDir", outDir);
  return () => rm(outDir, { recursive: true, force: true });
}
