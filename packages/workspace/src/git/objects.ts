import { isUtf8 } from "node:buffer";
import { WorkspaceError } from "../errors";
import { comparePaths, toLf } from "../file-set";
import type { ChangedEntry, ChangedPath, CommitInfo, RecordedSignature, Signature } from "./types";

/** One entry of `git ls-tree -z` output. */
export interface ListedEntry {
  readonly mode: string;
  readonly type: string;
  readonly oid: string;
  /** The path decoded as UTF-8; bytes that are no UTF-8 show as U+FFFD (see `rawPath`). */
  readonly path: string;
  /**
   * The path's bytes as git stores them, only for a path that is not valid UTF-8: `path` is then
   * a lossy decoding (two such paths may decode to the same text) and names no file. A tree edit
   * keys and writes such an entry by these bytes, so no commit renames or drops it.
   */
  readonly rawPath?: Buffer;
}

/**
 * The NUL-separated records of a `-z` listing as `[head, path, rawPath]`: the text before the
 * first tab, the path after it, and the path's bytes when they are not valid UTF-8. A listing
 * that is valid UTF-8 as a whole (every one but a tree with a non-UTF-8 name) is split as text.
 */
function listingRecords(output: Buffer): [head: string, path: string, rawPath?: Buffer][] {
  const records: [string, string, Buffer?][] = [];
  if (isUtf8(output)) {
    for (const record of output.toString("utf8").split("\0")) {
      if (record === "") continue;
      const tab = record.indexOf("\t");
      records.push([record.slice(0, tab), record.slice(tab + 1)]);
    }
    return records;
  }
  for (let start = 0; start < output.length; ) {
    const nul = output.indexOf(0, start);
    const end = nul === -1 ? output.length : nul;
    if (end > start) {
      const record = output.subarray(start, end);
      const tab = record.indexOf(0x09);
      const head = record.toString("utf8", 0, Math.max(tab, 0));
      const bytes = record.subarray(tab + 1);
      const path = bytes.toString("utf8");
      // A copy: the listing's buffer may be large, and the entry outlives it.
      if (isUtf8(bytes)) records.push([head, path]);
      else records.push([head, path, Buffer.from(bytes)]);
    }
    start = end + 1;
  }
  return records;
}

/** Parses `git ls-tree -z [-r] [-t]` output: `<mode> <type> <oid>\t<path>\0`. */
export function parseTreeListing(output: Buffer): ListedEntry[] {
  const entries: ListedEntry[] = [];
  for (const [head, path, rawPath] of listingRecords(output)) {
    const [mode = "", type = "", oid = ""] = head.split(" ");
    entries.push({ mode, type, oid, path, ...(rawPath === undefined ? {} : { rawPath }) });
  }
  return entries;
}

/** One entry of `git ls-tree -l -z` output: a {@link ListedEntry} with the object's size. */
export interface SizedEntry extends ListedEntry {
  /** The blob's size in bytes; `null` for an entry without one (a tree, a submodule). */
  readonly size: number | null;
}

/**
 * Parses `git ls-tree -l -z [-r]` output: `<mode> <type> <oid> <size>\t<path>\0`, the size padded
 * with spaces on the left, `-` for an entry that is no blob.
 */
export function parseSizedTreeListing(output: Buffer): SizedEntry[] {
  const entries: SizedEntry[] = [];
  for (const [head, path, rawPath] of listingRecords(output)) {
    const [mode = "", type = "", oid = "", size = "-"] = head.split(/ +/);
    entries.push({
      mode,
      type,
      oid,
      size: /^\d+$/.test(size) ? Number(size) : null,
      path,
      ...(rawPath === undefined ? {} : { rawPath }),
    });
  }
  return entries;
}

export interface GitObject {
  readonly type: string;
  readonly content: Buffer;
}

/**
 * Parses `git cat-file --batch` output: `<oid> <type> <size>\n<content>\n` per object, or
 * `<input> missing\n`. Missing objects are absent from the result.
 */
export function parseCatFileBatch(output: Buffer): Map<string, GitObject> {
  const objects = new Map<string, GitObject>();
  let position = 0;
  while (position < output.length) {
    const newline = output.indexOf(0x0a, position);
    if (newline === -1) break;
    const [oid = "", type = "", size] = output.toString("utf8", position, newline).split(" ");
    position = newline + 1;
    if (type === "missing" || size === undefined) continue;
    const end = position + Number(size);
    objects.set(oid, { type, content: output.subarray(position, end) });
    position = end + 1;
  }
  return objects;
}

const IDENT = /^(.*) <(.*)> (-?\d+) ([+-]\d{4})$/;

function parseIdent(value: string): RecordedSignature {
  const match = IDENT.exec(value);
  if (!match) return { name: value, email: "", date: dateOfSeconds("0"), timezone: "+0000" };
  const [, name = "", email = "", seconds = "0", timezone = "+0000"] = match;
  return { name, email, date: dateOfSeconds(seconds), timezone };
}

/** Parses a raw commit object (`git cat-file commit`). */
export function parseCommit(id: string, raw: Buffer): CommitInfo {
  const text = raw.toString("utf8");
  const end = text.indexOf("\n\n");
  const header = end === -1 ? text : text.slice(0, end);
  const message = end === -1 ? "" : text.slice(end + 2);
  let tree = "";
  const parents: string[] = [];
  let author = parseIdent("");
  let committer = parseIdent("");
  for (const line of header.split("\n")) {
    // Lines starting with a space continue a multi-line header (e.g. `gpgsig`).
    if (line.startsWith(" ")) continue;
    const space = line.indexOf(" ");
    const key = line.slice(0, space);
    const value = line.slice(space + 1);
    if (key === "tree") tree = value;
    else if (key === "parent") parents.push(value);
    else if (key === "author") author = parseIdent(value);
    else if (key === "committer") committer = parseIdent(value);
  }
  return { id, tree, parents, author, committer, message };
}

/** The tagger and message of a raw annotated tag object (`git cat-file tag`). */
export interface ParsedTag {
  /** The tagger; `null` for a tag object without a `tagger` header (old git allowed it). */
  readonly tagger: RecordedSignature | null;
  /** Everything after the header, a signature block included, as written. */
  readonly message: string;
}

/** Parses a raw annotated tag object (`git cat-file tag`): its tagger and message. */
export function parseTag(raw: Buffer): ParsedTag {
  const text = raw.toString("utf8");
  const end = text.indexOf("\n\n");
  const header = end === -1 ? text : text.slice(0, end);
  const message = end === -1 ? "" : text.slice(end + 2);
  let tagger: RecordedSignature | null = null;
  for (const line of header.split("\n")) {
    if (line.startsWith("tagger ")) tagger = parseIdent(line.slice("tagger ".length));
  }
  return { tagger, message };
}

/** One line of `git for-each-ref` output with `REF_FORMAT`. */
export interface RefRecord {
  readonly ref: string;
  /** The object the ref points to (a commit, or a tag object for annotated tags). */
  readonly object: string;
  readonly type: string;
  /** The commit after peeling one annotated tag; `null` if the ref doesn't lead to a commit. */
  readonly commit: string | null;
}

export const REF_FORMAT =
  "--format=%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)";

/** Parses `git for-each-ref` output in `REF_FORMAT`. Ref names never contain newlines or NUL. */
export function parseRefs(output: Buffer): RefRecord[] {
  const records: RefRecord[] = [];
  for (const line of output.toString("utf8").split("\n")) {
    if (line === "") continue;
    const [ref = "", object = "", type = "", peeled = "", peeledType = ""] = line.split("\0");
    let commit: string | null = null;
    if (type === "commit") commit = object;
    else if (type === "tag" && peeledType === "commit") commit = peeled;
    records.push({ ref, object, type, commit });
  }
  return records;
}

/** One line of `git for-each-ref` output with `REF_HEAD_FORMAT`: a ref and its commit's head. */
export interface RefHeadRecord extends RefRecord {
  /** The commit's committer date, ISO 8601 in UTC; `null` without a commit. */
  readonly committedAt: string | null;
  /** The commit's author name; `null` without a commit. */
  readonly author: string | null;
}

/**
 * `REF_FORMAT` with the committer date and the author name of the object and of the object one
 * annotated tag peels to: the ref list's dates without a `cat-file` per ref.
 */
export const REF_HEAD_FORMAT = `${REF_FORMAT}%00%(committerdate:unix)%00%(authorname)%00%(*committerdate:unix)%00%(*authorname)`;

/** Parses `git for-each-ref` output in `REF_HEAD_FORMAT`. Names never contain newlines or NUL. */
export function parseRefHeads(output: Buffer): RefHeadRecord[] {
  const records: RefHeadRecord[] = [];
  for (const line of output.toString("utf8").split("\n")) {
    if (line === "") continue;
    const fields = line.split("\0");
    const [ref = "", object = "", type = "", peeled = "", peeledType = ""] = fields;
    let head: { commit: string; seconds: string; author: string } | null = null;
    if (type === "commit") {
      head = { commit: object, seconds: fields[5] ?? "", author: fields[6] ?? "" };
    } else if (type === "tag" && peeledType === "commit") {
      head = { commit: peeled, seconds: fields[7] ?? "", author: fields[8] ?? "" };
    }
    records.push({
      ref,
      object,
      type,
      commit: head?.commit ?? null,
      committedAt: head === null ? null : dateOfSeconds(head.seconds),
      author: head?.author ?? null,
    });
  }
  return records;
}

/** 0000-01-01T00:00:00Z and 9999-12-31T23:59:59Z in seconds: the dates with a four-digit year. */
const FIRST_SECOND = -62_167_219_200;
const LAST_SECOND = 253_402_300_799;

/**
 * A date in seconds since the epoch as ISO 8601 in UTC (`YYYY-MM-DDTHH:mm:ss.sssZ`), as
 * {@link parseIdent} gives it. Git stores any 64-bit timestamp; one outside the four-digit years
 * (a tool that wrote milliseconds as seconds) is unknown and gives the epoch, never an
 * extended-year string or a `RangeError`.
 */
function dateOfSeconds(seconds: string): string {
  const value = /^-?\d+$/.test(seconds) ? Number(seconds) : 0;
  const known = value >= FIRST_SECOND && value <= LAST_SECOND;
  return new Date(known ? value * 1000 : 0).toISOString();
}

/** A validated signature with the date in git's raw format (`@<seconds> +0000`). */
export interface GitIdent {
  readonly name: string;
  readonly email: string;
  readonly seconds: number;
}

const FORBIDDEN_IN_IDENT = /[<>\n\r\0]/;

/** Trims and validates a caller-supplied signature; the date defaults to now. */
export function toGitIdent(signature: Signature, role: string): GitIdent {
  const name = signature.name.trim();
  const email = signature.email.trim();
  const fail = (reason: string): WorkspaceError =>
    new WorkspaceError("invalid-identity", `Invalid ${role}: ${reason}`, { role, reason });
  if (name === "") throw fail("empty-name");
  if (email === "") throw fail("empty-email");
  if (FORBIDDEN_IN_IDENT.test(name) || FORBIDDEN_IN_IDENT.test(email)) {
    throw fail("forbidden-character");
  }
  const millis = (signature.date ?? new Date()).getTime();
  if (Number.isNaN(millis)) throw fail("invalid-date");
  return { name, email, seconds: Math.floor(millis / 1000) };
}

/** `Name <email> <seconds> +0000`, as in commit and tag headers. */
export function formatIdent(ident: GitIdent): string {
  return `${ident.name} <${ident.email}> ${ident.seconds} +0000`;
}

/** Environment variables naming one identity for `git commit-tree`. */
export function identEnv(prefix: "AUTHOR" | "COMMITTER", ident: GitIdent): Record<string, string> {
  return {
    [`GIT_${prefix}_NAME`]: ident.name,
    [`GIT_${prefix}_EMAIL`]: ident.email,
    [`GIT_${prefix}_DATE`]: `@${ident.seconds} +0000`,
  };
}

/** Validates a commit or tag message and normalizes it to LF with a final newline. */
export function toGitMessage(message: string): string {
  if (message.trim() === "") {
    throw new WorkspaceError("invalid-message", "Message is empty", { reason: "empty" });
  }
  if (message.includes("\0")) {
    throw new WorkspaceError("invalid-message", "Message contains NUL", { reason: "nul" });
  }
  const text = toLf(message);
  return text.endsWith("\n") ? text : `${text}\n`;
}

/** One record of `git diff-tree -r -z --no-renames`: a path with its version before and after. */
export type DiffTreeEntry = ChangedEntry;

const ABSENT_MODE = "000000";

/**
 * Parses `git diff-tree -r -z --no-renames <a> <b>` output into paths with A/M/D and both versions,
 * sorted by path. Each record is `:<mode> <mode> <oid> <oid> <status>\0<path>\0`; a type change
 * (`T`, e.g. a file replaced by a symlink) counts as modified.
 */
export function parseDiffTreeEntries(output: Buffer): DiffTreeEntry[] {
  const fields = output.toString("utf8").split("\0");
  const changes: DiffTreeEntry[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const meta = fields[index] as string;
    const path = fields[index + 1] as string;
    const [fromMode = "", toMode = "", fromOid = "", toOid = "", letters = ""] = meta
      .slice(1)
      .split(" ");
    if (!meta.startsWith(":") || letters === "") {
      throw new WorkspaceError(
        "git-failed",
        `Unexpected diff-tree record ${JSON.stringify(meta)}`,
        {
          command: "diff-tree",
        },
      );
    }
    const letter = letters.slice(0, 1);
    const status = letter === "A" || letter === "D" ? letter : "M";
    changes.push({
      path,
      status,
      ...(fromMode === ABSENT_MODE ? {} : { from: { mode: fromMode, oid: fromOid } }),
      ...(toMode === ABSENT_MODE ? {} : { to: { mode: toMode, oid: toOid } }),
    });
  }
  return changes.sort((a, b) => comparePaths(a.path, b.path));
}

/** Like `parseDiffTreeEntries`, with only each path and its A/M/D status. */
export function parseDiffTree(output: Buffer): ChangedPath[] {
  return parseDiffTreeEntries(output).map(({ path, status }) => ({ path, status }));
}
