import {
  type CaseTwin,
  findCaseTwin,
  isPortableWorkspacePath,
  isSafeWorkspacePath,
  type MovedPaths,
  RENAMED_KEY_CHECKS,
} from "@c4visual/model";
import { z } from "zod";
import { DiagnosticSchema } from "./payloads";
import { boundedRecord, ElementKeySchema, isWorkspaceFilePath } from "./primitives";

// The one change shape of every write channel (ADR-0021): uploads, the DSL editor, guided forms,
// the BPMN modeler, proposal review and merge, MCP, git pushes and the interview all change
// the workspace as a `FileChanges` set on a base commit, and name the channel with an origin.

/**
 * Where a change comes from: the `C4visual-Origin` commit trailer, the audit trail and the origin
 * of a proposal. Not the transport (rest, mcp, git, interview), which the server derives from the
 * endpoint and never takes from a client. `ref` names ref management that writes no content
 * (creating a scenario or a snapshot, archiving a scenario; ADR-0004 update 2026-11-11): only
 * the audit trail carries it, never a commit trailer or a proposal. `scenario` names a proposal
 * made from a scenario ("Als Vorschlag für main", ADR-0023 update 2026-11-12): its row, its
 * `created` event and the audit event of its branch; that create writes no commit, so no commit
 * trailer carries it. `import` names a spreadsheet import (ADR-0032): its commit trailer,
 * audit event and proposal. New origins are appended.
 */
export const ORIGINS = [
  "upload",
  "editor",
  "form",
  "bpmn",
  "review",
  "merge",
  "mcp",
  "git",
  "interview",
  "ref",
  "scenario",
  "import",
] as const;

export const Origin = z.enum(ORIGINS);

export type Origin = z.infer<typeof Origin>;

/**
 * The origins a proposal can have: every origin but `ref`, which only the audit trail carries
 * (ADR-0004 update 2026-11-11). A proposal's row, its `committed` events and the
 * proposals filter use this list; the server's `proposals_origin_check` is built from it.
 */
export const PROPOSAL_ORIGINS = ORIGINS.filter(
  (origin): origin is Exclude<Origin, "ref"> => origin !== "ref",
) as [Exclude<Origin, "ref">, ...Exclude<Origin, "ref">[]];

export const ProposalOrigin = z.enum(PROPOSAL_ORIGINS);

export type ProposalOrigin = z.infer<typeof ProposalOrigin>;

/**
 * The origins a client may send in a request body. `merge`, `mcp`, `git`, `interview`, `ref`,
 * `scenario` and `import` are set by the server from the endpoint that took the change.
 */
export const CLIENT_ORIGINS = [
  "editor",
  "form",
  "bpmn",
  "review",
  "upload",
] as const satisfies readonly Origin[];

export const ClientOrigin = z.enum(CLIENT_ORIGINS);

export type ClientOrigin = z.infer<typeof ClientOrigin>;

/**
 * Limits of one change set: the defaults of an upload (`C4V_UPLOAD_MAX_MB`, 20 MiB of UTF-8
 * content, and `C4V_UPLOAD_MAX_FILES`, 2000 entries). The server applies its configured limits
 * with `checkFileChanges(changes, limits)`.
 */
export const FILE_CHANGES_LIMITS = {
  maxBytes: 20 * 1024 * 1024,
  maxFiles: 2000,
} as const satisfies FileChangesLimits;

/**
 * The longest list of files a request names: the highest `C4V_UPLOAD_MAX_FILES` the server can be
 * configured for. Bounds each list of a change set, an upload's files, a refresh's resolutions and
 * the entries of `renamedKeys` and `movedPaths`, so zod refuses a longer one before it reads
 * the items; the configured limit is `checkFileChanges`'s (413). The server answers a longer
 * file list with that 413 too, before the schemas run (`fileListsTooLong`).
 */
export const FILE_CHANGES_MAX = 100_000;

export interface FileChangesLimits {
  /** UTF-8 bytes of all upserted contents together. */
  readonly maxBytes: number;
  /** Entries: upserts plus deletes. */
  readonly maxFiles: number;
}

/** Why a change set is refused: `details.reason` of `invalid_changes` (422). */
export const INVALID_CHANGES_REASONS = [
  /** Nothing to change: no entry, or (server) every upsert equals the base and no delete. */
  "no-changes",
  /** A path occurs twice: in `upsert`, in `delete`, or in both. */
  "duplicate-path",
  /**
   * Not safe to write into the repository (`isSafeWorkspacePath`: also no `.git` segment in any
   * case, nor an NTFS/HFS+ alias of it). Also an upserted path that Windows cannot check out
   * (`isPortableWorkspacePath`: a device name such as `con` or `aux.c4v`, one of `< > " | ? *`, a
   * dot or space at the end of a segment) or that has a case twin (`findCaseTwin`: another upsert,
   * or on the server another path of the resulting tree, that differs only in letter case).
   */
  "unsafe-path",
  /** Safe, but outside the workspace layout (`isWorkspaceFilePath`, spec §3). */
  "not-workspace-file",
  /** Server: a deleted path does not exist at the base commit. */
  "missing-delete",
  /** Server: the base commit is not on the target ref's history. */
  "base-not-on-target",
  /** Server: nothing to bring in, the branch already contains the target (proposal refresh). */
  "up-to-date",
  /**
   * An upserted content is not well-formed Unicode (a lone surrogate, `isWellFormed`): it cannot
   * be stored as UTF-8 without replacing characters. The path is that upsert's.
   */
  "not-unicode",
  /**
   * Server: a pair of the client's `renamedKeys` is no genuine rename of the change
   * (`renamedKeysProblem` of `@c4visual/model`): `details` name `from`, `to` and the failed
   * `check`.
   */
  "invalid-renamed-key",
  /**
   * Server: an entry of the client's `movedPaths` is no move of the change set
   * (`movedPathsProblem`): its `from` is not a deleted path, its `to` not an upsert of a new path,
   * or its `to` is the target of another entry. `details.path` is the entry's `from`.
   */
  "invalid-moved-path",
] as const;

export const InvalidChangesReason = z.enum(INVALID_CHANGES_REASONS);

export type InvalidChangesReason = z.infer<typeof InvalidChangesReason>;

/**
 * `details` of `invalid_changes`: the reason and, for a path reason, the offending path; for
 * `invalid-renamed-key` the refused pair (`from`, `to`) and the check it failed
 * (`RENAMED_KEY_CHECKS` of `@c4visual/model`).
 */
export const InvalidChangesDetails = z.object({
  reason: InvalidChangesReason,
  path: z.string().optional(),
  /** unsafe-path: the other case-twin path when known; absent on older servers. */
  twin: z.string().optional(),
  from: ElementKeySchema.optional(),
  to: ElementKeySchema.optional(),
  check: z.enum(RENAMED_KEY_CHECKS).optional(),
});

export type InvalidChangesDetails = z.infer<typeof InvalidChangesDetails>;

/**
 * `details` of `payload_too_large` from a size check (an upload or a change set): which limit
 * was exceeded, and both limits.
 */
export const PayloadTooLargeDetails = z.object({
  limit: z.enum(["maxBytes", "maxFiles"]),
  maxBytes: z.number().int().positive(),
  maxFiles: z.number().int().positive(),
});

export type PayloadTooLargeDetails = z.infer<typeof PayloadTooLargeDetails>;

/** One file written by a change: workspace path and its full UTF-8 text. */
export const FileUpsert = z.strictObject({
  path: z.string(),
  content: z.string(),
});

export type FileUpsert = z.infer<typeof FileUpsert>;

/**
 * The structure of a change set without its rules. A route takes this as its body and calls
 * `checkFileChanges` in the handler, so a refused set gets `invalid_changes` (422) or
 * `payload_too_large` (413) with the server's configured limits instead of `bad_request`. A list
 * longer than `FILE_CHANGES_MAX` the schema refuses before reading it; the server answers it with
 * the same 413 before the schema runs (`fileListsTooLong`).
 */
export const FileChangesShape = z.strictObject({
  upsert: z.array(FileUpsert).max(FILE_CHANGES_MAX).default([]),
  delete: z.array(z.string()).max(FILE_CHANGES_MAX).default([]),
});

/**
 * A change set on a base commit: files to write (`upsert`, full contents) and paths to remove
 * (`delete`). A rename or move is a delete plus an upsert. Both lists default to empty.
 */
export type FileChanges = z.output<typeof FileChangesShape>;

/**
 * Keys a change renames, old → new (the editor's rename refactoring): the write gate maps the
 * base findings through them, and the commit gets one `C4visual-Renamed-Key` trailer per entry.
 * Sent with `commitChanges`, `createProposal` and `commitToProposal`. The server accepts genuine
 * renames only (`renamedKeysProblem`: the old key gone, the new key new, same kind, injective,
 * parts following their owner); any other pair is `invalid_changes` `invalid-renamed-key`.
 * At most `FILE_CHANGES_MAX` entries.
 */
export const RenamedKeysSchema = boundedRecord(
  z.record(ElementKeySchema, ElementKeySchema),
  FILE_CHANGES_MAX,
  `At most ${FILE_CHANGES_MAX} renamed keys`,
);

/**
 * Files a change moves as the client recorded them, path before → path after (the editor's moves,
 * also of a file whose text changed as well; ADR-0021 update 2026-11-12): the write gate maps
 * the base findings of `from` onto `to`. Sent with `commitChanges`, `createProposal` and
 * `commitToProposal`. The server accepts an entry only when it pairs a deleted path of the change
 * set with an upsert of a path the base lacks (`movedPathsProblem`; else `invalid_changes`
 * `invalid-moved-path`) and merges the entries with the moves it pairs itself
 * (`withMovedPaths` over `movedPathsOf`). Paths are checked there, not by the schema. At most
 * `FILE_CHANGES_MAX` entries.
 */
export const MovedPathsSchema = boundedRecord(
  z.record(z.string(), z.string()),
  FILE_CHANGES_MAX,
  `At most ${FILE_CHANGES_MAX} moved paths`,
);

/** A refused change set: the `ApiError` body to answer with. */
export type FileChangesProblem =
  | {
      readonly code: "invalid_changes";
      readonly message: string;
      readonly details: InvalidChangesDetails;
    }
  | {
      readonly code: "payload_too_large";
      readonly message: string;
      readonly details: PayloadTooLargeDetails;
    };

/**
 * UTF-8 length of a string; a lone surrogate counts as U+FFFD (3 bytes), as encoders write it.
 * `checkFileChanges` refuses lone surrogates (`not-unicode`) before it counts.
 */
function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

function invalidChanges(
  reason: InvalidChangesReason,
  message: string,
  path?: string,
  twin?: string,
): FileChangesProblem {
  return {
    code: "invalid_changes",
    message,
    details: {
      reason,
      ...(path === undefined ? {} : { path }),
      ...(twin === undefined ? {} : { twin }),
    },
  };
}

/** The message of an upserted path Windows cannot check out (`isPortableWorkspacePath`). */
function notPortable(path: string): string {
  return `Windows cannot check out this path (a device name such as con or aux, one of < > " | ? *, or a dot or space at the end of a name): ${path}`;
}

/** The message of an upserted path with a case twin among the upserts (`findCaseTwin`). */
function caseTwinMessage(twin: CaseTwin): string {
  return `Path differs only in letter case from ${twin.twin}: ${twin.path}`;
}

function tooLarge(limits: FileChangesLimits, limit: "maxBytes" | "maxFiles"): FileChangesProblem {
  const what = limit === "maxBytes" ? `${limits.maxBytes} bytes` : `${limits.maxFiles} files`;
  return {
    code: "payload_too_large",
    message: `The change set exceeds ${what}`,
    details: { limit, maxBytes: limits.maxBytes, maxFiles: limits.maxFiles },
  };
}

/** `object[key]` when `object` is an object, else `undefined`. */
function at(object: unknown, key: string): unknown {
  return typeof object === "object" && object !== null ? Reflect.get(object, key) : undefined;
}

/** Length of `value` when it is an array, else 0. */
function lengthOf(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

/**
 * `payload_too_large` (`maxFiles`, with the server's `limits`) when a request body names a file
 * list longer than `FILE_CHANGES_MAX`: `changes` or `extraChanges` (`upsert`, `delete`) or an
 * upload's `files`. Read from the lists' lengths alone, never an entry, before `parseRequest`:
 * the schemas refuse such a list as `bad_request`, and a size limit stays a 413 that clients
 * tell apart from malformed input. Shorter lists go through the schemas and
 * `checkFileChanges` (or the upload's own count) as before.
 */
export function fileListsTooLong(
  body: unknown,
  limits: FileChangesLimits,
): FileChangesProblem | undefined {
  const lengths = [
    lengthOf(at(at(body, "changes"), "upsert")),
    lengthOf(at(at(body, "changes"), "delete")),
    lengthOf(at(at(body, "extraChanges"), "upsert")),
    lengthOf(at(at(body, "extraChanges"), "delete")),
    lengthOf(at(body, "files")),
  ];
  return lengths.some((length) => length > FILE_CHANGES_MAX)
    ? tooLarge(limits, "maxFiles")
    : undefined;
}

/**
 * The rules every write channel applies to a change set, before it touches git: every path safe
 * (`isSafeWorkspacePath`: no `.git` segment in any case, nor an NTFS/HFS+ alias of it) and a
 * workspace file (`isWorkspaceFilePath`: `c4visual.json`, `*.c4v`, `*.bpmn` in the layout of spec
 * §3); every upserted path one Windows can check out (`isPortableWorkspacePath`, `unsafe-path`:
 * no device name, none of `< > " | ? *`, no dot or space at the end of a segment; a deleted path
 * is not checked, so a file with such a name can be moved away); each path once across
 * `upsert` and `delete`; no two upserts that differ only in letter case (`findCaseTwin`,
 * `unsafe-path` at the first of them); at least one entry; at most `limits.maxFiles`
 * entries; every upserted content well-formed Unicode (`isWellFormed`: no lone surrogate, which
 * UTF-8 would store as U+FFFD; `not-unicode` with the path); at most `limits.maxBytes` UTF-8 bytes
 * of content. Returns the first problem in that order, entries in list order (upserts first), or
 * `undefined`. What needs the repository (`missing-delete`, `base-not-on-target`, `up-to-date`,
 * an upsert equal to the base, an upsert with a case twin in the resulting tree) the server checks.
 */
export function checkFileChanges(
  changes: FileChanges,
  limits: FileChangesLimits = FILE_CHANGES_LIMITS,
): FileChangesProblem | undefined {
  const paths = [...changes.upsert.map((file) => file.path), ...changes.delete];
  for (const path of paths) {
    if (!isSafeWorkspacePath(path)) {
      return invalidChanges("unsafe-path", `Unsafe path in the change set: ${path}`, path);
    }
    if (!isWorkspaceFilePath(path)) {
      return invalidChanges(
        "not-workspace-file",
        `Not a workspace file (c4visual.json, catalog/**/*.c4v, departments/<id>/**): ${path}`,
        path,
      );
    }
  }
  const upserted = changes.upsert.map((file) => file.path);
  for (const path of upserted) {
    if (!isPortableWorkspacePath(path))
      return invalidChanges("unsafe-path", notPortable(path), path);
  }
  const seen = new Set<string>();
  for (const path of paths) {
    if (seen.has(path)) {
      return invalidChanges("duplicate-path", `Path occurs twice in the change set: ${path}`, path);
    }
    seen.add(path);
  }
  const twin = findCaseTwin(upserted, upserted);
  if (twin !== undefined)
    return invalidChanges("unsafe-path", caseTwinMessage(twin), twin.path, twin.twin);
  if (paths.length === 0) return invalidChanges("no-changes", "The change set is empty");
  if (paths.length > limits.maxFiles) return tooLarge(limits, "maxFiles");
  for (const file of changes.upsert) {
    if (!file.content.isWellFormed()) {
      return invalidChanges(
        "not-unicode",
        `Not valid Unicode text (a lone surrogate): ${file.path}`,
        file.path,
      );
    }
  }
  let bytes = 0;
  for (const file of changes.upsert) {
    bytes += utf8Length(file.content);
    if (bytes > limits.maxBytes) return tooLarge(limits, "maxBytes");
  }
  return undefined;
}

/**
 * Whether a client's `movedPaths` are moves of `changes` on a base that has the paths of `before`:
 * every entry's `from` a path of `changes.delete`, its `to` a path of `changes.upsert`
 * that `before` lacks (an upsert onto an existing file edits that file, as in `movedPathsOf`), and
 * no `to` named twice. Returns the first refused entry in `from` order as `invalid_changes`
 * `invalid-moved-path` with `details.path` its `from`, or `undefined`. That the deleted paths
 * exist in `before` is the server's `missing-delete`.
 */
export function movedPathsProblem(
  changes: FileChanges,
  movedPaths: MovedPaths,
  before: { has(path: string): boolean },
): FileChangesProblem | undefined {
  const deleted = new Set(changes.delete);
  const created = new Set(
    changes.upsert.filter((file) => !before.has(file.path)).map((file) => file.path),
  );
  const targets = new Set<string>();
  for (const [from, to] of sortedEntries(movedPaths)) {
    if (!deleted.has(from) || !created.has(to) || targets.has(to)) {
      return invalidChanges(
        "invalid-moved-path",
        `No move of this change set: ${from} -> ${to}`,
        from,
      );
    }
    targets.add(to);
  }
  return undefined;
}

/**
 * The moves the write gate maps: the client's `reported` moves (checked with
 * `movedPathsProblem`) and the moves `computed` from the change set (`movedPathsOf`: a delete
 * and a new file of identical content) whose `from` and `to` no reported entry names. Sorted by
 * `from`. The client's save check and the server's gate merge alike.
 */
export function withMovedPaths(reported: MovedPaths, computed: MovedPaths): MovedPaths {
  const merged = new Map(Object.entries(reported));
  const targets = new Set(merged.values());
  for (const [from, to] of Object.entries(computed)) {
    if (!merged.has(from) && !targets.has(to)) merged.set(from, to);
  }
  return Object.fromEntries(sortedEntries(Object.fromEntries(merged)));
}

function sortedEntries(paths: MovedPaths): [string, string][] {
  return Object.entries(paths).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * `FileChangesShape` plus the rules of `checkFileChanges` with the given limits. A refusal is one
 * issue whose `params` hold the `FileChangesProblem` (`code` and `details`), at the offending
 * entry's `path` when it has one.
 */
export function fileChangesSchema(limits: FileChangesLimits = FILE_CHANGES_LIMITS) {
  return FileChangesShape.superRefine((changes, ctx) => {
    const problem = checkFileChanges(changes, limits);
    if (problem === undefined) return;
    ctx.addIssue({
      code: "custom",
      message: problem.message,
      path: issuePath(changes, problem),
      params: { code: problem.code, details: problem.details },
    });
  });
}

function issuePath(changes: FileChanges, problem: FileChangesProblem): (string | number)[] {
  if (problem.code !== "invalid_changes" || problem.details.path === undefined) return [];
  const { path, reason } = problem.details;
  if (reason === "not-unicode") {
    const index = changes.upsert.findIndex((file) => file.path === path);
    return index === -1 ? [] : ["upsert", index, "content"];
  }
  // A duplicate is reported at its second occurrence, any other path problem at its first.
  const upserts = changes.upsert.flatMap((file, index) =>
    file.path === path ? [["upsert", index, "path"]] : [],
  );
  const deletes = changes.delete.flatMap((entry, index) =>
    entry === path ? [["delete", index]] : [],
  );
  const all = [...upserts, ...deletes];
  return (reason === "duplicate-path" ? all[1] : all[0]) ?? [];
}

/** A change set checked with the default limits (`FILE_CHANGES_LIMITS`). */
export const FileChangesSchema = fileChangesSchema();

/** `details` of `compile_errors`: the errors the change introduces (inherited ones don't block). */
export const CompileErrorsDetails = z.object({
  /**
   * Diagnostics of severity `error` that the base does not have (`diagnosticsDelta` of
   * `@c4visual/model`), sorted with `compareDiagnostics`.
   */
  introduced: z.array(DiagnosticSchema),
});

export type CompileErrorsDetails = z.infer<typeof CompileErrorsDetails>;
