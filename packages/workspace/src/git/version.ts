import { WorkspaceError } from "../errors";
import type { GitVersion } from "./types";

const VERSION = /^git version (\d+)\.(\d+)(?:\.(\d+))?/;

/** Parses the output of `git version`, e.g. `git version 2.46.2.windows.1` or `… (Apple Git-146)`. */
export function parseGitVersion(output: string): GitVersion {
  const text = output.trim();
  const match = VERSION.exec(text);
  if (!match) {
    throw new WorkspaceError("git-failed", `Unrecognized git version: ${JSON.stringify(text)}`, {
      command: "version",
    });
  }
  const [, major = "0", minor = "0", patch = "0"] = match;
  return { major: Number(major), minor: Number(minor), patch: Number(patch), text };
}

/** `git merge-tree --write-tree`, which merges without a working tree, needs git ≥ 2.38. */
export function supportsMergeTree(version: GitVersion): boolean {
  return version.major > 2 || (version.major === 2 && version.minor >= 38);
}
