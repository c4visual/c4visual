// What `node scripts/docker-smoke.mjs --upgrade-from <version|previous>` needs beside the smoke
// test itself: which release came before this checkout, that release's own files, and the
// comparison of data across two versions. Tests: scripts/upgrade-from.test.mjs.

import { readFileSync } from "node:fs";
import path from "node:path";
import { composeEnv, ROOT, run } from "./compose-stack.mjs";
import { changelogSections } from "./release.mjs";
import { MANIFEST_TYPES } from "./release-publication.mjs";

/** Where the releases are published: their tags and, as ghcr.io/c4visual/c4visual, their images. */
export const RELEASE_REPOSITORY = "https://github.com/c4visual/c4visual.git";

const STABLE = /^\d+\.\d+\.\d+$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** The published image of a release. */
export const releaseImage = (version) => `ghcr.io/c4visual/c4visual:${version}`;

/**
 * The stable releases an install may run before it upgrades to this checkout, newest first, from
 * CHANGELOG.md, so nobody maintains them by hand. While `## Unreleased` has entries, the root
 * `version` is the first: its data is what the next release meets. While it is empty (the commit
 * that prepares or tags a release), this checkout is that version: the releases below it.
 */
export function previousReleases(version, changelog) {
  const sections = changelogSections(changelog);
  const own = sections.findIndex((section) => section.title === `[${version}]`);
  if (own === -1) throw new Error(`CHANGELOG.md has no [${version}] section`);
  const unreleased = sections.find((section) => section.title === "Unreleased");
  const releases = sections
    .slice(unreleased?.notes ? own : own + 1)
    .map((section) => section.title.slice(1, -1))
    .filter((title) => STABLE.test(title));
  if (releases.length === 0) throw new Error(`CHANGELOG.md names no release before ${version}`);
  return releases;
}

/**
 * Whether the registry has the image of release `version`, asked anonymously, as an install's
 * pull does. Only the registry's own "manifest unknown" means no; any other answer throws, so an
 * outage never makes the test quietly take an older release.
 */
export async function isPublished(version, fetcher = fetch) {
  const [registry, ...name] = releaseImage(version).split(":")[0].split("/");
  const repository = name.join("/");
  const get = (url, headers) =>
    fetcher(url, { headers, redirect: "error", signal: AbortSignal.timeout(30_000) });
  const auth = await get(
    `https://${registry}/token?service=${registry}&scope=repository:${repository}:pull`,
    {},
  );
  if (auth.status !== 200) throw new Error(`${registry} gave no pull token (HTTP ${auth.status})`);
  const { token } = await auth.json();
  const manifest = await get(`https://${registry}/v2/${repository}/manifests/${version}`, {
    accept: MANIFEST_TYPES,
    authorization: `Bearer ${token}`,
  });
  if (manifest.status === 200) return true;
  if (manifest.status === 404) {
    const { errors } = await manifest.json();
    if (errors?.[0]?.code === "MANIFEST_UNKNOWN") return false;
  }
  throw new Error(`Whether release ${version} is published is unknown (HTTP ${manifest.status})`);
}

/** Checks the value of `--upgrade-from`: a release, or `previous`. */
export function upgradeVersion(value) {
  if (value !== "previous" && (typeof value !== "string" || !VERSION.test(value))) {
    throw new Error("--upgrade-from needs a released version such as 0.4.5, or previous");
  }
  return value;
}

/**
 * The release to upgrade from: the one named, or for `previous` the newest of
 * {@link previousReleases} that is published. The root version is not yet, from the merge of the
 * release commit to the end of its publication, when another change merges in between.
 */
export async function resolveUpgradeVersion(
  value,
  { published = isPublished, read = (file) => readFileSync(path.join(ROOT, file), "utf8") } = {},
) {
  if (value !== "previous") return value;
  const { version } = JSON.parse(read("package.json"));
  for (const release of previousReleases(version, read("CHANGELOG.md"))) {
    if (await published(release)) return release;
    console.log(`Release ${release} is not published yet; trying the one before it.`);
  }
  throw new Error(`No release before ${version} is published`);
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
