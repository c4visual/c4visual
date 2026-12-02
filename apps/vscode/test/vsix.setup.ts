import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";
import { buildVsix } from "../packaging/build";
import type { BundleModules } from "../packaging/bundles";

declare module "vitest" {
  export interface ProvidedContext {
    /** The folder the build wrote, as `pnpm build` writes `dist/`. */
    dist: string;
    /** Absolute path of the `.vsix`, built once per test run. */
    vsix: string;
    /** The modules each bundle contains. */
    modules: BundleModules;
  }
}

/**
 * Builds the bundles and the `.vsix` with the config of `pnpm build` into a temporary folder (not
 * dist/, which `pnpm build` may write at the same time), so the tests check what ships.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const dist = await mkdtemp(join(tmpdir(), "c4visual-vscode-dist-"));
  const { vsix, modules } = await buildVsix(dist);
  project.provide("dist", dist);
  project.provide("vsix", vsix);
  project.provide("modules", modules);
  return () => rm(dist, { recursive: true, force: true });
}
