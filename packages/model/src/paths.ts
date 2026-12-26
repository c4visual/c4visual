/**
 * The security rules for workspace-relative file paths, in one place: uploads
 * (`api-contract`, `server`), the `FileChanges` check (`api-contract`), the server's authorization
 * (`authorizeChange`) and the MCP tools `validate_dsl`, `get_file` and `propose_change` (`mcp`)
 * check paths with these.
 * `packages/workspace` normalizes paths at its own boundary with a deliberate copy of these rules
 * as a second line of defence; `apps/server/test/path-rules.test.ts` keeps them in step.
 */

/** Longest workspace-relative path accepted (characters). */
export const MAX_PATH_LENGTH = 512;

/**
 * True for a normalized, relative POSIX path that stays inside the directory it is relative to:
 * at most {@link MAX_PATH_LENGTH} characters, no leading `/`, no `\`, no `:` (drive letters,
 * Windows streams), no control characters and no empty, `.` or `..` segments. Zip entries are
 * checked with the same rule (zip-slip protection).
 *
 * It allows `.git` segments, so a path that is only listed (an ignored file of an upload) may sit
 * in a git directory. A path that is written into the repository must pass
 * {@link isSafeWorkspacePath}.
 */
export function isSafeRelativePath(path: string): boolean {
  if (path.length === 0 || path.length > MAX_PATH_LENGTH) return false;
  for (let i = 0; i < path.length; i++) {
    const code = path.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return false;
  }
  if (path.includes("\\") || path.includes(":")) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/**
 * Code points that HFS+ ignores in file names, so `.g\u200cit` names git's directory on macOS: the
 * list of git's `next_hfs_char` (core.protectHFS).
 */
const HFS_IGNORABLE = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g;

/**
 * NTFS drops trailing spaces and dots from a name and gives `.git` the 8.3 short name `git~1`, so
 * `.git `, `.git.` and `GIT~1` name git's directory on Windows: git's `is_ntfs_dotgit`
 * (core.protectNTFS).
 */
const NTFS_DOT_GIT = /^(?:\.git|git~1)[. ]*$/i;

/** `.git` in any ASCII letter case (`i` without `u` folds no other letter to ASCII). */
const DOT_GIT = /^\.git$/i;

/**
 * True for a path segment that git treats as its own directory `.git` on some file system: `.git`
 * in any letter case, its NTFS aliases (trailing spaces and dots, the short name `git~1`) and its
 * HFS+ aliases (ignorable code points such as U+200C anywhere in it). The names git itself refuses
 * with core.protectNTFS and core.protectHFS; look-alikes such as `.github`, `.gitkeep` and
 * `git~2` stay allowed.
 */
function isGitDirectoryName(segment: string): boolean {
  return NTFS_DOT_GIT.test(segment) || DOT_GIT.test(segment.replace(HFS_IGNORABLE, ""));
}

/**
 * True for a path that is safe to write into the workspace repository: {@link isSafeRelativePath}
 * and no segment that names git's own directory on any file system ({@link isGitDirectoryName}:
 * `.git` in any letter case, `.git ` and `.git.`, `git~1`, `.git` with HFS-ignorable code points),
 * because a cloned repository is checked out on Windows and macOS too.
 */
export function isSafeWorkspacePath(path: string): boolean {
  return isSafeRelativePath(path) && !path.split("/").some(isGitDirectoryName);
}

/**
 * A Windows device name at the start of a segment: `con`, `prn`, `aux`, `nul`, `com1`-`com9`,
 * `lpt1`-`lpt9`, `conin$`, `conout$` in any letter case, alone or followed by spaces and then the
 * end or a `.` (`aux`, `AUX.c4v`, `con .txt`). `auxiliary`, `aux-2.bpmn` and `com10` are ordinary
 * names. The names Git for Windows refuses at checkout (`is_valid_win32_path`).
 */
const WINDOWS_DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$) *(?:\.|$)/i;

/** Characters Windows allows in no file name (`:` and `\` are refused by `isSafeRelativePath`). */
const WINDOWS_FORBIDDEN_CHARACTER = /[<>"|?*]/;

/**
 * Longest file or folder name a checkout can create (UTF-8 bytes): ext4, XFS and APFS allow 255
 * bytes per name, NTFS 255 UTF-16 code units, which a name of at most 255 UTF-8 bytes never
 * exceeds. Git stores longer names, but no clone on these file systems can check them out.
 */
export const MAX_PATH_SEGMENT_BYTES = 255;

/** The UTF-8 length of `text` in bytes (a lone surrogate counts as 3, as WTF-8 writes it). */
function utf8Length(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const code = character.codePointAt(0) as number;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/**
 * True for a file or folder name that every checkout can create, Windows included: at most
 * {@link MAX_PATH_SEGMENT_BYTES} UTF-8 bytes, no Windows device name
 * ({@link WINDOWS_DEVICE_NAME}: `con`, `aux.c4v`, `COM1.bpmn`), none of `< > " | ? *`, and no dot
 * or space at its end. A DSL identifier is such a name unless it is a device name (`con`, `aux`,
 * `nul`, `prn`, `com1`, …) or longer than the limit: check an id that becomes a folder
 * (`departments/<id>/`) or a file name with this.
 */
export function isPortablePathSegment(segment: string): boolean {
  return (
    segment.length <= MAX_PATH_SEGMENT_BYTES &&
    utf8Length(segment) <= MAX_PATH_SEGMENT_BYTES &&
    !WINDOWS_DEVICE_NAME.test(segment) &&
    !WINDOWS_FORBIDDEN_CHARACTER.test(segment) &&
    !segment.endsWith(".") &&
    !segment.endsWith(" ")
  );
}

/**
 * True for a path whose every segment is a name Windows can check out
 * ({@link isPortablePathSegment}). Git for Windows refuses the checkout of a tree with any other
 * path (`error: invalid path`), which empties the working tree of every clone on Windows.
 *
 * The rule for a path a change **writes** (an upsert of `checkFileChanges`, a workspace file of an
 * upload, an added or modified path of a push, the editor's new path), beside
 * {@link isSafeWorkspacePath}. It does not judge safety, and reads, deletes and the source of a
 * move are not checked with it, so a file that already has such a path can be read and moved away.
 */
export function isPortableWorkspacePath(path: string): boolean {
  return path.split("/").every(isPortablePathSegment);
}

/**
 * How a case-insensitive file system compares names: the NFC form (macOS also treats composed and
 * decomposed letters as one name), upper-cased and then lower-cased, NFC again. Lower case alone
 * keeps letters apart that share one upper case, which NTFS (comparing upper case) and APFS (case
 * folding) treat as one: `ſ` and `s`, `ı` and `i`, `µ` and `μ`, `ς` and `σ`. Two paths with the
 * same folded form are one file on Windows or macOS; a path derived for a new file compares with
 * it. The capital `ẞ` is lowered to `ß` first, because upper case leaves it as it is while `ß`
 * becomes `SS`: so `Straße`, `STRAẞE` and `STRASSE` fold alike, as APFS's full case folding has
 * them (NTFS keeps `ß` apart from `ss`). Folding a pair that only one file system joins is the
 * safe direction.
 */
export function caseFoldedPath(name: string): string {
  return name.normalize("NFC").replaceAll("ẞ", "ß").toUpperCase().toLowerCase().normalize("NFC");
}

const foldedName = caseFoldedPath;

/** A written path and the path of the tree it collides with on a case-insensitive file system. */
export interface CaseTwin {
  /** The written path. */
  readonly path: string;
  /** Another path of the tree: equal to `path`, or to one of its folders, but for letter case. */
  readonly twin: string;
}

/**
 * The first of `written` (in the order given) that has a case twin in `tree`, with that twin
 * (the first in `tree`'s order), or `undefined`. Two paths are case twins when they, or a
 * folder of each, are the same name on a case-insensitive file system but differ as written:
 * `catalog/Actors.c4v` and `catalog/actors.c4v`, or `departments/Sales/a.c4v` and
 * `departments/sales/b.c4v`. Windows and macOS check out only one file of such a pair, or put the
 * files of both folders into one.
 *
 * `tree` is every path of the tree the change results in (the written paths included; a path is
 * no twin of itself). Paths that are only in `tree` are not judged: twins a repository already
 * has stay until a change writes one of them.
 */
export function findCaseTwin(
  written: Iterable<string>,
  tree: Iterable<string>,
): CaseTwin | undefined {
  /** Folded prefix (a folder, or the whole path) → the spellings the tree has, each with a path. */
  const spellings = new Map<string, Map<string, string>>();
  for (const path of tree) {
    for (const prefix of prefixes(path)) {
      const folded = foldedName(prefix);
      const known = spellings.get(folded);
      if (known === undefined) spellings.set(folded, new Map([[prefix, path]]));
      else if (!known.has(prefix)) known.set(prefix, path);
    }
  }
  for (const path of written) {
    for (const prefix of prefixes(path)) {
      for (const [spelling, twin] of spellings.get(foldedName(prefix)) ?? []) {
        if (spelling !== prefix) return { path, twin };
      }
    }
  }
  return undefined;
}

/**
 * A case collision introduced by combining two heads, including folder spellings.
 * A spelling pair already coexisting in either parent is legacy, not a new merge error.
 * Uses the same folded prefixes (`caseFoldedPath`) as findCaseTwin; no OS-dependent path/safety
 * rule.
 * Four membership classes (neither, ours, theirs, both) keep this linear in path prefixes:
 * two spellings are new together exactly when their parent memberships do not intersect.
 */
export function findMergeCaseTwin(
  merged: Iterable<string>,
  ours: Iterable<string>,
  theirs: Iterable<string>,
): CaseTwin | undefined {
  const known = (paths: Iterable<string>) => {
    const groups = new Map<string, Set<string>>();
    for (const path of paths)
      for (const prefix of prefixes(path)) {
        const folded = foldedName(prefix);
        let group = groups.get(folded);
        if (group === undefined) {
          group = new Set();
          groups.set(folded, group);
        }
        group.add(prefix);
      }
    return groups;
  };
  const left = known(ours);
  const right = known(theirs);
  const seen = new Map<string, Map<number, { prefix: string; path: string }>>();
  for (const path of merged)
    for (const prefix of prefixes(path)) {
      const folded = foldedName(prefix);
      const membership =
        (left.get(folded)?.has(prefix) ? 1 : 0) | (right.get(folded)?.has(prefix) ? 2 : 0);
      let group = seen.get(folded);
      if (group === undefined) {
        group = new Map();
        seen.set(folded, group);
      }
      for (const [other, spelling] of group) {
        if (spelling.prefix !== prefix && (other & membership) === 0)
          return { path, twin: spelling.path };
      }
      if (!group.has(membership)) group.set(membership, { prefix, path });
    }
  return undefined;
}

/**
 * The spellings of every folder and file a set of paths holds: `hasTwin` tells whether a path differs
 * from one of them in letter case only (`findCaseTwin`'s rule), `add` takes a path into the set. For
 * a caller that judges paths one after the other, in one pass.
 */
export function caseSpellings(paths: Iterable<string> = []): {
  add(path: string): void;
  hasTwin(path: string): boolean;
} {
  const spellings = new Map<string, Set<string>>();
  const add = (path: string): void => {
    for (const prefix of prefixes(path)) {
      const folded = foldedName(prefix);
      const known = spellings.get(folded);
      if (known === undefined) spellings.set(folded, new Set([prefix]));
      else known.add(prefix);
    }
  };
  for (const path of paths) add(path);
  const hasTwin = (path: string): boolean =>
    prefixes(path).some((prefix) =>
      [...(spellings.get(foldedName(prefix)) ?? [])].some((spelling) => spelling !== prefix),
    );
  return { add, hasTwin };
}

/** `a`, `a/b`, `a/b/c.c4v` for `a/b/c.c4v`: every folder of a path, then the path. */
function prefixes(path: string): string[] {
  const result: string[] = [];
  for (let index = path.indexOf("/"); index !== -1; index = path.indexOf("/", index + 1)) {
    result.push(path.slice(0, index));
  }
  result.push(path);
  return result;
}
