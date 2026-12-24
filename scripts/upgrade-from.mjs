// What `node scripts/docker-smoke.mjs --upgrade-from <version|previous>` needs beside the smoke
// test itself: which release came before this checkout, that release's own files, and the
// comparison of data across two versions. Tests: scripts/upgrade-from.test.mjs.

import { readFileSync } from "node:fs";
import path from "node:path";
import { composeEnv, ROOT, run } from "./compose-stack.mjs";
import { changelogSections } from "./release.mjs";

/** Where the releases are published: their tags and, as ghcr.io/c4visual/c4visual, their images. */
export const RELEASE_REPOSITORY = "https://github.com/c4visual/c4visual.git";

const STABLE = /^\d+\.\d+\.\d+$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** The published image of a release. */
export const releaseImage = (version) => `ghcr.io/c4visual/c4visual:${version}`;

/**
 * The release an install runs before it upgrades to this checkout, from CHANGELOG.md, so nobody
 * maintains it by hand. While `## Unreleased` has entries, the root `version` is out and its data
 * is what the next release meets. While it is empty (the commit that prepares or tags a release),
 * the root version's image may not exist yet: the newest stable release below it.
 */
export function previousRelease(version, changelog) {
  const sections = changelogSections(changelog);
  const own = sections.findIndex((section) => section.title === `[${version}]`);
  if (own === -1) throw new Error(`CHANGELOG.md has no [${version}] section`);
  const unreleased = sections.find((section) => section.title === "Unreleased");
  const older = sections
    .slice(unreleased?.notes ? own : own + 1)
    .map((section) => section.title.slice(1, -1))
    .find((title) => STABLE.test(title));
  if (older === undefined) throw new Error(`CHANGELOG.md names no release before ${version}`);
  return older;
}

/** The version `--upgrade-from` names: a release, or `previous` for {@link previousRelease}. */
export function upgradeVersion(value) {
  if (value === "previous") {
    const { version } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
    return previousRelease(version, readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8"));
  }
  if (typeof value !== "string" || !VERSION.test(value)) {
    throw new Error("--upgrade-from needs a released version such as 0.4.5, or previous");
  }
  return value;
}

/**
 * The files of release `version` an install of it has, below `dir`: its compose.yaml (with its
 * PostgreSQL digest) and its example workspace, which its engine compiles with its README's
 * diagnostics. From the public repository, since CI's checkout holds no tags; only the root files
 * and the example are downloaded.
 */
export async function releaseFiles(version, dir, runner = run) {
  const env = { ...composeEnv(), GIT_TERMINAL_PROMPT: "0" };
  await runner(
    "git",
    [
      ...["-c", "core.autocrlf=false", "-c", "advice.detachedHead=false"],
      ...["clone", "--quiet", "--depth", "1", "--filter=blob:none", "--sparse"],
      ...["--config", "core.autocrlf=false", "--branch", `v${version}`],
      ...[RELEASE_REPOSITORY, dir],
    ],
    { env },
  );
  await runner("git", ["-C", dir, "sparse-checkout", "add", "examples/muster-fertigung"], { env });
  return {
    composeFile: path.join(dir, "compose.yaml"),
    example: path.join(dir, "examples", "muster-fertigung"),
  };
}

/** An env file as the upgrade guide changes it: only `C4V_IMAGE` names another image. */
export function withImage(envFile, image) {
  if (!/^C4V_IMAGE=.*$/m.test(envFile)) throw new Error("The env file names no C4V_IMAGE");
  return envFile.replace(/^C4V_IMAGE=.*$/m, () => `C4V_IMAGE=${image}`);
}

/**
 * Whether `actual` still holds everything of `expected`: every key with an equal value, every list
 * with the same length and order. A newer version may add keys (a migration's new column); it may
 * not lose or change one.
 */
export function holds(actual, expected) {
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((value, index) => holds(actual[index], value))
    );
  }
  if (expected !== null && typeof expected === "object") {
    return (
      actual !== null &&
      typeof actual === "object" &&
      !Array.isArray(actual) &&
      Object.entries(expected).every(
        ([key, value]) => Object.hasOwn(actual, key) && holds(actual[key], value),
      )
    );
  }
  return Object.is(actual, expected);
}
