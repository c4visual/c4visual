import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FolderWorkspace } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import {
  demoFile,
  applyPatch as engineApplyPatch,
  parsePatch as engineParsePatch,
  readManifest,
} from "../../../packages/engine/test/demo-layer.ts";
import { applyPatch, parsePatch, readDemoLayer } from "../src/demo/demo-layer.ts";

// One patch reader for the demo layer: the server's loader (`src/demo/demo-layer.ts`) and
// the engine's demo-layer test (`packages/engine/test/demo-layer.ts`) each read the layer's
// patches, and the engine test cannot import the server. The cheap safe default: this test
// cross-checks the two readers on the layer's patches
// and on broken variants of them, so it fails as soon as they give different results (files or
// error messages), and the engine needs no new dependency.

const DEMO_DIR = fileURLToPath(new URL("../../../examples/demo-company-layer/", import.meta.url));
const manifest = readManifest();
const example = await new FolderWorkspace(resolve(DEMO_DIR, manifest.example)).readFiles();
const patches = manifest.steps.flatMap((step) =>
  step.kind === "commit" && step.patch !== undefined ? [step.patch] : [],
);

/** What a call gives: its value, or the message it throws. */
function outcome<T>(run: () => T): { value: T } | { error: string } {
  try {
    return { value: run() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** Broken and edited variants of a patch, each a different rule of the readers. */
function variants(patch: string): Readonly<Record<string, string>> {
  const firstHunk = /^@@ -(\d+),(\d+) /m;
  return {
    // A blank context line whose leading space an editor dropped: still the same patch.
    "blank context without its space": patch.replace(/^ $/m, ""),
    "a wrong line count": patch.replace(firstHunk, (_, start, count) => {
      return `@@ -${start},${Number(count) + 1} `;
    }),
    "a file without its last newline": `${patch}\\ No newline at end of file\n`,
    "a new file": patch.replace(/^--- a\/.*$/m, "--- /dev/null"),
    "a renamed file": patch.replace(/^\+\+\+ b\//m, "+++ b/renamed/"),
    "a file twice": `${patch}${patch}`,
    "a stray line after a hunk": patch.replace(/^diff /m, "stray\ndiff "),
  };
}

describe("the server's patch reader agrees with the engine test's on the demo layer", () => {
  test("the manifest has patches to compare", () => {
    expect(patches.length).toBeGreaterThan(0);
  });

  test.each(patches)("%s: the same hunks and the same files", (name) => {
    const patch = demoFile(name);
    expect(parsePatch(patch)).toEqual(engineParsePatch(patch));
    const files = applyPatch(example, patch);
    expect(files).not.toEqual(example);
    expect(files).toEqual(engineApplyPatch(example, patch));
  });

  test.each(patches)("%s: the same result or error on broken variants", (name) => {
    const patch = demoFile(name);
    const applied = applyPatch(example, patch);
    const cases: [string, () => unknown, () => unknown][] = [
      // Applied twice: the removed lines are gone, so a hunk no longer matches once.
      ["applied twice", () => applyPatch(applied, patch), () => engineApplyPatch(applied, patch)],
      ["on no files", () => applyPatch(new Map(), patch), () => engineApplyPatch(new Map(), patch)],
      ...Object.entries(variants(patch)).flatMap(
        ([label, variant]): [string, () => unknown, () => unknown][] => [
          [`${label} (parse)`, () => parsePatch(variant), () => engineParsePatch(variant)],
          [
            `${label} (apply)`,
            () => applyPatch(example, variant),
            () => engineApplyPatch(example, variant),
          ],
        ],
      ),
    ];
    for (const [label, server, engine] of cases) {
      expect(outcome(server), label).toEqual(outcome(engine));
    }
    // The variants exercise the refusals, not only the happy path.
    const errors = cases.filter(([, server]) => "error" in outcome(server));
    expect(errors.length).toBeGreaterThanOrEqual(cases.length / 2);
  });

  test("readDemoLayer's commits are the engine test's replay of the manifest", async () => {
    const steps = await readDemoLayer(DEMO_DIR);
    const commits = manifest.steps.filter((step) => step.kind === "commit");
    const loaded = steps.filter((step) => step.kind === "commit");
    expect(loaded.map((step) => step.ref)).toEqual(commits.map((step) => step.ref));
    loaded.forEach((step, index) => {
      const patch = commits[index]?.patch;
      expect(step.files).toEqual(
        patch === undefined ? example : engineApplyPatch(example, demoFile(patch)),
      );
    });
  });
});
