import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Rolldown } from "vite";
import type { TestProject } from "vitest/node";
import { BUNDLE_FILE } from "../vite.config";

declare module "vitest" {
  export interface ProvidedContext {
    /** Absolute path of the bundled executable, built once per test run. */
    bundle: string;
    /** The modules the bundle contains (Rolldown's `moduleIds`), sorted. */
    modules: string[];
  }
}

/** The modules of a build's chunks, sorted. */
function moduleIdsOf(
  output: Rolldown.RolldownOutput | Rolldown.RolldownOutput[] | Rolldown.RolldownWatcher,
): string[] {
  if (!Array.isArray(output) && !("output" in output)) throw new Error("no watch builds");
  const items = (Array.isArray(output) ? output : [output]).flatMap((result) => result.output);
  return [
    ...new Set(items.flatMap((item) => (item.type === "chunk" ? item.moduleIds : []))),
  ].sort();
}

/**
 * Builds the bundle with the real vite.config.ts into a temporary folder (not dist/, which
 * `pnpm build` may write at the same time), so the smoke test runs what `pnpm build` ships.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const outDir = await mkdtemp(join(tmpdir(), "c4visual-cli-bundle-"));
  const output = await build({
    root: fileURLToPath(new URL("..", import.meta.url)),
    configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
    logLevel: "warn",
    build: { outDir, emptyOutDir: true },
  });
  project.provide("bundle", join(outDir, BUNDLE_FILE));
  project.provide("modules", moduleIdsOf(output));
  return () => rm(outDir, { recursive: true, force: true });
}
