// The helpers of the upgrade test (scripts/upgrade-from.mjs): the previous release from
// CHANGELOG.md, that release's files, and the comparison across two versions. The upgrade itself
// needs Docker: CI job `docker` runs it.

import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import {
  holds,
  previousRelease,
  RELEASE_REPOSITORY,
  releaseFiles,
  releaseImage,
  upgradeVersion,
  withImage,
} from "./upgrade-from.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const changelog = (unreleased, ...versions) =>
  [
    `# Changelog\n\n## Unreleased\n\n${unreleased}`,
    ...versions.map((version) => `## [${version}] - 2026-12-01\n\n### Fixed\n\n- A fix.\n`),
  ].join("\n");

test("between two releases the root version is the previous one: its image is out", () => {
  const entries = "### Added\n\n- Something.\n";
  expect(previousRelease("0.4.5", changelog(entries, "0.4.5", "0.4.4"))).toBe("0.4.5");
});

test("on the commit that releases a version the one before it is, in file order", () => {
  expect(previousRelease("0.5.0", changelog("", "0.5.0", "0.4.10", "0.4.9"))).toBe("0.4.10");
});

test("a release candidate is never the previous release, and may have one", () => {
  expect(previousRelease("0.5.0", changelog("", "0.5.0", "0.5.0-rc.1", "0.4.5"))).toBe("0.4.5");
  expect(previousRelease("0.5.0-rc.1", changelog("- x", "0.5.0-rc.1", "0.4.5"))).toBe("0.4.5");
});

test("a changelog without the root version or without an older release is refused", () => {
  expect(() => previousRelease("0.6.0", changelog("", "0.5.0"))).toThrow(/no \[0\.6\.0\] section/);
  expect(() => previousRelease("0.5.0", changelog("", "0.5.0"))).toThrow(/no release before/);
});

test("--upgrade-from takes a version, or previous for this checkout's changelog", () => {
  expect(upgradeVersion("0.4.5")).toBe("0.4.5");
  expect(upgradeVersion("0.5.0-rc.1")).toBe("0.5.0-rc.1");
  const { version } = JSON.parse(read("package.json"));
  expect(upgradeVersion("previous")).toBe(previousRelease(version, read("CHANGELOG.md")));
  for (const bad of [undefined, "", "v0.4.5", "latest", "--port", "0.4.5 --upload-pack=x"]) {
    expect(() => upgradeVersion(bad), String(bad)).toThrow(/--upgrade-from needs/);
  }
});

test("the release's image and files are the published ones: compose.yaml's image, the tag's files", async () => {
  // The same repository and image an install names.
  expect(read("compose.yaml")).toContain(`:-${releaseImage("")}`);
  expect(`${JSON.parse(read("apps/vscode/package.json")).repository.url}`).toContain(
    RELEASE_REPOSITORY.replace(/\.git$/, ""),
  );
  const calls = [];
  const files = await releaseFiles("0.4.5", "/work/release", async (command, args, options) => {
    calls.push([command, ...args].join(" "));
    // Never a prompt for a password, on CI or here.
    expect(options.env.GIT_TERMINAL_PROMPT).toBe("0");
  });
  expect(calls).toHaveLength(2);
  expect(calls[0]).toContain(" --depth 1 ");
  expect(calls[0]).toMatch(/ --branch v0\.4\.5 https:\S+c4visual\.git \/work\/release$/);
  expect(calls[1]).toBe("git -C /work/release sparse-checkout add examples/muster-fertigung");
  expect(files).toEqual({
    composeFile: path.join("/work/release", "compose.yaml"),
    example: path.join("/work/release", "examples", "muster-fertigung"),
  });
});

test("the upgrade changes C4V_IMAGE in the env file and nothing else", () => {
  const before = "C4V_IMAGE=ghcr.io/c4visual/c4visual:0.4.5\nPOSTGRES_PASSWORD=a$&b\n";
  expect(withImage(before, "c4visual:smoke")).toBe(
    "C4V_IMAGE=c4visual:smoke\nPOSTGRES_PASSWORD=a$&b\n",
  );
  expect(() => withImage("C4V_HTTP_PORT=1\n", "c4visual:smoke")).toThrow(/no C4V_IMAGE/);
});

test("holds: a newer version may add keys, never lose or change what was stored", () => {
  const stored = { id: 1, content: { operations: [{ op: "addRole" }], note: null } };
  expect(holds(structuredClone(stored), stored)).toBe(true);
  expect(
    holds(
      { id: 1, added: 2, content: { operations: [{ op: "addRole", extra: 1 }], note: null } },
      stored,
    ),
  ).toBe(true);
  for (const changed of [
    { id: 1 },
    { id: "1", content: stored.content },
    { id: 1, content: { operations: [], note: null } },
    { id: 1, content: { operations: [{ op: "addRole" }, { op: "addRole" }], note: null } },
    { id: 1, content: { operations: [{ op: "addProcess" }], note: null } },
    { id: 1, content: { operations: [{ op: "addRole" }] } },
    { id: 1, content: { operations: { 0: { op: "addRole" }, length: 1 }, note: null } },
    { id: 1, content: null },
    null,
    undefined,
  ]) {
    expect(holds(changed, stored), JSON.stringify(changed)).toBe(false);
  }
});
