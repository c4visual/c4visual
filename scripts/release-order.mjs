// A release is published first, and its pull request is merged afterwards (docs/process/release.md):
// `main` never names a version that nobody can download yet. This check holds that order (#818).
//
//   node scripts/release-order.mjs     on the checkout of a pull request or of `main` (ci.yml, job `verify`)
//
// It compares HEAD with its first parent, the state of `main` before the change. A change that keeps the
// root version is an ordinary one and passes without a question to anybody. One that sets a version needs
// both images of that version on ghcr.io, and exactly the files of the version's tag.

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASE_IMAGES } from "./release.mjs";
import { isPublished } from "./upgrade-from.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const NAMES = { server: "the server's image", knowledge: "the knowledge container's image" };
/** At most this many file names in a message. */
const FILES = 10;

/**
 * What git knows of the change: both versions, whether the version has its tag, the files that differ from it, and
 * whether `main` is no longer the one that GitHub merged the pull request with for this run.
 */
export function releaseChange(cwd = ROOT) {
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const versionAt = (commit) => JSON.parse(git("show", `${commit}:package.json`)).version;
  const [before, version] = [versionAt("HEAD^1"), versionAt("HEAD")];
  if (before === version) return { before, version };
  const known = (commit) => {
    try {
      return git("rev-parse", "--verify", "--quiet", `${commit}^{tree}`).trim();
    } catch {
      return null;
    }
  };
  // Only a pull request's checkout has a second parent.
  const today = known("HEAD^2") === null ? null : known("refs/remotes/origin/main");
  const outdated = today !== null && today !== known("HEAD^1");
  const tag = `v${version}`;
  if (git("tag", "--list", tag).trim() === "") return { before, version, outdated, tagged: false };
  const differing = git("diff", "--name-only", "--no-renames", `refs/tags/${tag}`, "HEAD", "--");
  return {
    before,
    version,
    outdated,
    tagged: true,
    differing: differing.split("\n").filter(Boolean),
  };
}

/** What a change of the version has to wait for, in one sentence a person understands; `null`: nothing. */
export async function releaseProblem(
  { before, version, outdated, tagged, differing },
  published = isPublished,
) {
  if (before === version) return null;
  const missing = [];
  for (const { id, suffix } of RELEASE_IMAGES)
    try {
      // The image tag of a version with build metadata (docs/process/release.md, step 2).
      if (!(await published(version.replaceAll("+", "_"), { suffix }))) missing.push(NAMES[id]);
    } catch (error) {
      return `Nobody knows right now whether ${NAMES[id]} of version ${version} is published, because ghcr.io gave no clear answer (${error.message}). That does not mean that it is missing: run this check again in a few minutes.`;
    }
  if (missing.length > 0)
    return `Version ${version} is not published yet: ${missing.join(" and ")} cannot be downloaded. Merged now, main would send new installs to a version that does not exist. Set this pull request back to draft, publish the version, then run this check again.`;
  if (outdated)
    return "main has changed since GitHub put this pull request together for this run, so the result says nothing about today's main. Bring main into the branch (gh pr update-branch): that starts the checks again.";
  if (!tagged)
    return `Version ${version} is published, but its tag v${version} is not in this checkout, so nobody can compare the files. Run this check again; if it stays red, look whether the tag is on GitHub.`;
  if (differing.length > 0) {
    const more = differing.length > FILES ? ` and ${differing.length - FILES} more` : "";
    return `The files are not those of the published version ${version}. Different from the tag v${version}: ${differing.slice(0, FILES).join(", ")}${more}. Either this pull request got another commit after the tag, or something else was merged into main meanwhile; what to do then is in docs/process/release.md, "Between the publication and the merge".`;
  }
  return null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const change = releaseChange();
  const problem = await releaseProblem(change);
  if (problem === null)
    console.log(
      change.before === change.version
        ? `The version stays ${change.version}: no release, nothing to wait for.`
        : `Version ${change.version} is published, and these are its files.`,
    );
  else {
    // GitHub shows the line of a `::error` on the pull request itself.
    console.log(`::error title=Release order::${problem}`);
    process.exitCode = 1;
  }
}
