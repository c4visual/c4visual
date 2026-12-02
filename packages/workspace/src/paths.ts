import { WorkspaceError } from "./errors";

// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;
const DRIVE_LETTER = /^[A-Za-z]:/;
/** Code points HFS+ ignores in names (git's `next_hfs_char`, core.protectHFS). */
const HFS_IGNORABLE = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g;
/**
 * `.git` and its NTFS aliases: trailing spaces and dots, the 8.3 short name, and a stream after `:`
 * such as `.git::$INDEX_ALLOCATION` (core.protectNTFS, git's `is_ntfs_dotgit`).
 */
const NTFS_DOT_GIT = /^(?:\.git|git~1)[. ]*(?::.*)?$/i;
/** `.git` in any ASCII letter case. */
const DOT_GIT = /^\.git$/i;

/** A segment git treats as its own directory `.git` on NTFS or HFS+. */
function isGitDirectoryName(segment: string): boolean {
  return NTFS_DOT_GIT.test(segment) || DOT_GIT.test(segment.replace(HFS_IGNORABLE, ""));
}

function invalidPath(path: string, reason: string): WorkspaceError {
  return new WorkspaceError(
    "invalid-path",
    `Invalid workspace path ${JSON.stringify(path)}: ${reason}`,
    {
      path,
      reason,
    },
  );
}

/**
 * A deliberate copy of model's `isSafeWorkspacePath` rules (`..`, `.git`, absolute paths, drive
 * letters, control characters) as a second line of defence, so this package needs no internal
 * dependency (see CLAUDE.md "Rules"). `apps/server/test/path-rules.test.ts` keeps both in
 * step: change a rule in both places.
 *
 * Normalizes a workspace path at the boundary: `\` becomes `/`, empty and `.` segments are dropped.
 * Rejects empty paths, absolute paths (`/x`, `C:\x`, `\\server\share`), `..` segments, `.git`
 * segments (any letter case, and git's NTFS and HFS+ aliases `.git `, `.git.`, `git~1`, `.g\u200cit`,
 * `.git::$INDEX_ALLOCATION`) and control characters. Returns a POSIX path relative to the workspace root.
 */
export function normalizeWorkspacePath(path: string): string {
  if (path.length === 0) throw invalidPath(path, "empty");
  if (CONTROL_CHARACTER.test(path)) throw invalidPath(path, "control-character");
  const slashed = path.replaceAll("\\", "/");
  if (slashed.startsWith("/") || DRIVE_LETTER.test(slashed)) throw invalidPath(path, "absolute");
  const segments: string[] = [];
  for (const segment of slashed.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") throw invalidPath(path, "parent-segment");
    if (isGitDirectoryName(segment)) throw invalidPath(path, "git-segment");
    segments.push(segment);
  }
  if (segments.length === 0) throw invalidPath(path, "empty");
  return segments.join("/");
}

/** True if `path` is already a normalized workspace path (what `normalizeWorkspacePath` returns). */
export function isNormalizedWorkspacePath(path: string): boolean {
  try {
    return normalizeWorkspacePath(path) === path;
  } catch {
    return false;
  }
}
