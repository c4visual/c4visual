// The helpers of the upgrade test (scripts/upgrade-from.mjs): the previous release from
// CHANGELOG.md and the registry, that release's files, and the comparison across two versions. The upgrade itself
// needs Docker: CI job `docker` runs it.

import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import {
  holds,
  isPublished,
  previousReleases,
  RELEASE_REPOSITORY,
  releaseFiles,
  releaseImage,
  resolveUpgradeVersion,
  upgradeVersion,
  withImage,
} from "./upgrade-from.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const changelog = (unreleased, ...versions) =>
  [
    `# Changelog\n\n## Unreleased\n\n${unreleased}`,
    ...versions.map((version) => `## [${version}] - 2026-12-01\n\n### Fixed\n\n- A fix.\n`),
  ].join("\n");

const entries = "### Added\n\n- Something.\n";

test("between two releases the root version is the previous one", () => {
  expect(previousReleases("0.4.5", changelog(entries, "0.4.5", "0.4.4"))).toEqual([
    "0.4.5",
    "0.4.4",
  ]);
});

test("on the commit that releases a version the one before it is, in file order", () => {
  expect(previousReleases("0.5.0", changelog("", "0.5.0", "0.4.10", "0.4.9"))[0]).toBe("0.4.10");
});

test("a release candidate is never the previous release, and may have one", () => {
  expect(previousReleases("0.5.0", changelog("", "0.5.0", "0.5.0-rc.1", "0.4.5"))).toEqual([
    "0.4.5",
  ]);
  expect(previousReleases("0.5.0-rc.1", changelog("- x", "0.5.0-rc.1", "0.4.5"))).toEqual([
    "0.4.5",
  ]);
});

test("a changelog without the root version or without an older release is refused", () => {
  expect(() => previousReleases("0.6.0", changelog("", "0.5.0"))).toThrow(/no \[0\.6\.0\] section/);
  expect(() => previousReleases("0.5.0", changelog("", "0.5.0"))).toThrow(/no release before/);
});

test("previous is the newest published release: a root version still being released is passed over", async () => {
  const files = {
    "package.json": JSON.stringify({ version: "0.5.0" }),
    "CHANGELOG.md": changelog(entries, "0.5.0", "0.4.5", "0.4.4"),
  };
  const resolve = (out, value = "previous") =>
    resolveUpgradeVersion(value, {
      read: (file) => files[file],
      published: async (version) => out.includes(version),
    });
  expect(await resolve(["0.5.0", "0.4.5", "0.4.4"])).toBe("0.5.0");
  expect(await resolve(["0.4.5", "0.4.4"])).toBe("0.4.5");
  await expect(resolve([])).rejects.toThrow(/No release before 0\.5\.0 is published/);
  // A version named by hand is taken as it is.
  expect(await resolve([], "0.4.4")).toBe("0.4.4");
  // An unclear answer of the registry stops the test instead of taking an older release.
  const unclear = async () => {
    throw new Error("unknown");
  };
  await expect(
    resolveUpgradeVersion("previous", { read: (file) => files[file], published: unclear }),
  ).rejects.toThrow("unknown");
});

test("a release is published when the registry has its image, and only MANIFEST_UNKNOWN says no", async () => {
  const registry = (status, body, token = 200) => {
    const urls = [];
    const fetcher = async (url) => {
      urls.push(url);
      return url.includes("/token?")
        ? Response.json({ token: "t" }, { status: token })
        : Response.json(body, { status });
    };
    return { urls, fetcher };
  };
  const out = registry(200, {});
  expect(await isPublished("0.4.5", out.fetcher)).toBe(true);
  expect(out.urls).toEqual([
    "https://ghcr.io/token?service=ghcr.io&scope=repository:c4visual/c4visual:pull",
    "https://ghcr.io/v2/c4visual/c4visual/manifests/0.4.5",
  ]);
  const unknown = { errors: [{ code: "MANIFEST_UNKNOWN", message: "manifest unknown" }] };
  expect(await isPublished("0.5.0", registry(404, unknown).fetcher)).toBe(false);
  const other = { errors: [{ code: "NAME_UNKNOWN", message: "repository name not known" }] };
  for (const { fetcher } of [
    registry(404, other),
    registry(404, {}),
    registry(401, unknown),
    registry(503, {}),
    registry(200, {}, 403),
  ]) {
    await expect(isPublished("0.5.0", fetcher)).rejects.toThrow(/HTTP \d+/);
  }
});

test("--upgrade-from takes a version or previous", () => {
  expect(upgradeVersion("0.4.5")).toBe("0.4.5");
  expect(upgradeVersion("0.5.0-rc.1")).toBe("0.5.0-rc.1");
  expect(upgradeVersion("previous")).toBe("previous");
  // This checkout's own changelog names one.
  const { version } = JSON.parse(read("package.json"));
  expect(previousReleases(version, read("CHANGELOG.md"))[0]).toMatch(/^\d+\.\d+\.\d+$/);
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
