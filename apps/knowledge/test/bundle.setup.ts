import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import type { TestProject } from "vitest/node";
import { HEALTH_MODE, MODEL_MODE, READER_MODE } from "../vite.config";

declare module "vitest" {
  export interface ProvidedContext {
    /** The folder with the bundles as `pnpm build` makes them, built once per test run. */
    dist: string;
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const outDir = await mkdtemp(join(tmpdir(), "c4visual-knowledge-bundle-"));
  for (const mode of ["production", HEALTH_MODE, READER_MODE, MODEL_MODE]) {
    await build({
      root: fileURLToPath(new URL("..", import.meta.url)),
      configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
      logLevel: "warn",
      mode,
      build: { outDir, emptyOutDir: false },
    });
  }
  // A reader that misbehaves, built the same way; only the tests have it.
  await build({
    configFile: false,
    logLevel: "warn",
    build: {
      ssr: fileURLToPath(new URL("./fixtures/prober.ts", import.meta.url)),
      target: "node24",
      outDir,
      emptyOutDir: false,
      rolldownOptions: { output: { entryFileNames: "prober.mjs", codeSplitting: false } },
    },
    ssr: { target: "node", noExternal: true },
  });
  project.provide("dist", outDir);
  return () => rm(outDir, { recursive: true, force: true });
}
