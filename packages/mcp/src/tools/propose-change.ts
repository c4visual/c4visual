import {
  CommitId,
  checkFileChanges,
  type FileChanges,
  type FileChangesLimits,
  type FileChangesProblem,
  isWorkspaceFilePath,
  ProposalDescription,
  ProposalNumber,
  ProposalTitle,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  type Diagnostic,
  diagnosticsDelta,
  isSafeWorkspacePath,
  MAX_DOCUMENT_BYTES,
  MAX_PATH_LENGTH,
  movedPathsOf,
} from "@c4visual/model";
import { z } from "zod";
import { changeProblemText } from "../change-problems";
import type { McpCompiled, McpContext, McpFile, McpProposeRequest } from "../context";
import { type McpErrorCode, McpToolError } from "../errors";
import { type DiagnosticOutput, diagnosticOutput } from "../format/diagnostics";
import { readProposal } from "./get-proposal";
import * as out from "./output";
import {
  DOCUMENT_TEXT_NOTE,
  defineTool,
  FILE_TEXT_PROBLEM,
  fitsFileText,
  MAX_FILE_TEXT,
  refArgument,
  unknownRef,
} from "./tool";

/** At most this many entries in `changes`. */
const MAX_CHANGES = 50;
/** At most this many edits per file. */
const MAX_EDITS = 100;
/** Largest `find` text, in characters. */
const MAX_FIND = 100_000;
/** All `content`, `find` and `replace` texts of one call together, in characters. */
const MAX_TOTAL_CHARACTERS = 5_000_000;
/** The change set the host gets: at most 50 files and 5,000,000 UTF-8 bytes of content. */
export const PROPOSE_LIMITS: FileChangesLimits = { maxBytes: 5_000_000, maxFiles: MAX_CHANGES };
/** At most this many diagnostics are listed in an answer or a `compile_errors` error. */
const MAX_LISTED = 100;

const path = z
  .string()
  .min(1)
  .max(MAX_PATH_LENGTH)
  .describe("Workspace-relative path with '/', e.g. 'departments/einkauf/einkauf.c4v'.");

const change = z.union([
  z
    .strictObject({
      path,
      content: z
        .string()
        .max(MAX_DOCUMENT_BYTES)
        .describe("The complete new file content (UTF-8, LF): creates the file or replaces it."),
    })
    .refine(fitsFileText, FILE_TEXT_PROBLEM),
  z.strictObject({
    path,
    edits: z
      .array(
        z.strictObject({
          find: z
            .string()
            .min(1)
            .max(MAX_FIND)
            .describe("Text of the current file that occurs exactly once (copy it from get_file)."),
          replace: z.string().max(MAX_FILE_TEXT).describe("The text that takes its place."),
        }),
      )
      .min(1)
      .max(MAX_EDITS)
      .describe("Targeted edits of an existing file; everything else stays byte for byte."),
  }),
  z.strictObject({
    path,
    delete: z.literal(true).describe("Removes the existing file."),
  }),
]);

type Change = z.infer<typeof change>;

export const proposeChangeTool = defineTool({
  name: "propose_change",
  title: "Propose change",
  description: [
    "Submits a change of workspace files as a change proposal on which a person decides in the app: a new proposal branch, never a write to the ref itself. Read the files first (get_file), then pass per file either `content` (create or replace the whole file), `edits` (each `find` must occur exactly once in the current file; nothing outside the edits changes) or `delete: true`.",
    "Pass `base` = the `commit` get_file (or list_files) answered when you read the files. If a file in `changes` changed on the ref since `base` (a colleague's edit), nothing is created and the error ref_changed names the files: read them again, redo your change on the new text and pass the new commit. Replacing an existing file with `content`, or deleting one, without `base` answers base_required; `edits` and new files may leave it out.",
    "The change is compiled against `ref` first (main or a scenario: the branch the proposal will merge into). If it introduces errors, nothing is created and the error compile_errors lists them in `diagnostics`; check drafts with validate_dsl. A change that leaves every file as it is answers no_changes; an edit that cannot be placed answers edit_failed.",
    `The .md text of a document (below catalog/ or departments/<id>/, at most 1 MB) can be proposed like any file; a \`document\` in a .c4v file of the same area names it. One that cannot be read (not UTF-8, too large) can only be replaced with \`content\` or deleted. ${DOCUMENT_TEXT_NOTE}`,
    "To answer review comments on an open proposal (get_proposal), pass `proposal` = its number: the change is read and compiled on the proposal's branch and added to it as one commit (title = the commit message) instead of opening a new proposal. Read its files with get_file and `ref` = the proposal's ref first, and pass that answer's `commit` as `base`: if the proposal got another commit since, the answer is ref_changed. A merged, declined or withdrawn proposal answers proposal_closed.",
    "Returns { ref, commit, proposal: { number, ref, url? }, appended?, files: [{ path, change }], counts: { error, warning, info }, resolved, warnings? }: commit = the proposal's commit; proposal.ref is readable by every tool; appended = the change was added to the given proposal; files = what changes (created, updated, deleted); counts = findings of the whole workspace with the change; resolved = findings of the ref that no longer occur; warnings = the warnings the change introduces (messages localized, at most 100).",
    'Example: propose_change {"title":"Einkauf nutzt das Lieferantenportal","base":"4f2a9c1e4f2a9c1e4f2a9c1e4f2a9c1e4f2a9c1e","changes":[{"path":"departments/einkauf/einkauf.c4v","edits":[{"find":"uses erp","replace":"uses erp\\n  uses lieferantenportal"}]}]} -> {"ref":"main","commit":"7d3e…","proposal":{"number":42,"ref":"proposal/42","url":"https://c4visual.example.com/r/main/review/proposals/42"},"files":[{"path":"departments/einkauf/einkauf.c4v","change":"updated"}],"counts":{"error":0,"warning":6,"info":3},"resolved":0}',
  ].join("\n"),
  input: {
    ref: refArgument.describe(
      "Branch the proposal targets, 'main' or 'scenario/<slug>' (see list_refs). Default: the workspace's default ref. With `proposal`, leave it out (or pass the proposal's ref or target).",
    ),
    proposal: ProposalNumber.optional().describe(
      "Add the change to this open proposal (its number, see list_proposals) instead of opening a new one, e.g. to answer a reviewer's comments.",
    ),
    base: CommitId.optional().describe(
      "The `commit` get_file or list_files answered when you read the files (with `proposal`: read on the proposal's ref). A file in `changes` that changed since then is refused with ref_changed instead of undoing someone else's change. Required to replace an existing file with `content` or to delete one.",
    ),
    title: ProposalTitle.describe(
      "What the change does, one line of at most 120 characters, e.g. 'Einkauf nutzt das Lieferantenportal'. With `proposal`: the commit message; the proposal keeps its title.",
    ),
    description: ProposalDescription.optional().describe(
      "Why, for the reviewer: plain text of at most 4000 characters.",
    ),
    changes: z
      .array(change)
      .min(1)
      .max(MAX_CHANGES)
      .describe("The files to change, each path once."),
  },
  output: z.strictObject({
    ref: z.string().describe("The branch the proposal merges into."),
    commit: z.string().describe("The proposal's commit holding the change."),
    proposal: z.strictObject({
      number: out.count.describe("The proposal number, #<n> in the web app."),
      ref: z.string().describe("The proposal branch, e.g. 'proposal/42': pass it as `ref`."),
      url: z.string().optional().describe("Where a person reviews it in the web app."),
    }),
    appended: out.flag.describe("The change was added to the existing `proposal` as a commit."),
    files: z.array(out.changedFile).describe("The files the proposal changes, in the order given."),
    counts: out.counts.describe("Findings per severity in the whole workspace with the change."),
    resolved: out.count.describe("How many findings of the ref no longer occur."),
    warnings: out.diagnostics.describe(
      `The warnings the change introduces (at most ${MAX_LISTED}); absent when there are none.`,
    ),
    truncated: out.flag.describe(`More than ${MAX_LISTED} warnings; the rest is cut off.`),
  }),
  permission: "propose",
  readsRef: true,
  paths: (args) => args.changes.map((entry) => entry.path),
  proposal: (args) => args.proposal,
  async run(args, call) {
    const { ctx } = call;
    const propose = ctx.propose;
    // Registered only for hosts with `propose` (server.ts); kept for the type.
    if (propose === undefined) throw new Error("propose_change without ctx.propose");
    checkChanges(args.changes);
    // With `proposal`, the change is read, compiled and gated on the proposal's branch.
    const appendTo =
      args.proposal === undefined ? undefined : await openProposal(ctx, args.proposal, args.ref);
    const ref = appendTo?.ref ?? call.ref;
    const fetched = await Promise.all(args.changes.map((entry) => ctx.readFile(ref, entry.path)));
    if (!fetched.every(isDefined)) throw unknownRef(ref);
    const reads: readonly McpFile[] = fetched;
    // The head the reads saw; the compiles below must see the same one.
    const head = sameCommit(reads);
    if (args.base !== undefined && args.base !== head) {
      await checkBase(ctx, args.base, args.changes, reads, appendTo);
    }
    const files: { path: string; change: "created" | "updated" | "deleted" }[] = [];
    const changes: { upsert: { path: string; content: string }[]; delete: string[] } = {
      upsert: [],
      delete: [],
    };
    // Replacements and deletes of existing files: they need `base`.
    const replaced: string[] = [];
    args.changes.forEach((entry, index) => {
      const read = reads[index] as McpFile;
      const before = read.content;
      const exists = isThere(read);
      if ("delete" in entry) {
        if (!exists) throw missing(read.ref, entry.path, "delete");
        changes.delete.push(entry.path);
        files.push({ path: entry.path, change: "deleted" });
        replaced.push(entry.path);
        return;
      }
      let content: string;
      if ("edits" in entry) {
        if (!exists) throw missing(read.ref, entry.path, "edit");
        if (before === null) throw unreadableEdit(entry.path);
        content = applyEdits(entry.path, before, entry.edits);
      } else content = entry.content;
      if (content === before) return;
      changes.upsert.push({ path: entry.path, content });
      files.push({ path: entry.path, change: exists ? "updated" : "created" });
      if (exists && "content" in entry) replaced.push(entry.path);
    });
    // A folder host has no commits to name: nothing to pass, nothing to check against.
    if (args.base === undefined && head !== undefined && replaced.length > 0) {
      throw baseRequired(replaced);
    }
    if (files.length === 0) {
      throw new McpToolError("no_changes", { key: "noChanges" });
    }
    const problem = checkFileChanges(changes, PROPOSE_LIMITS);
    if (problem !== undefined) throw changesProblem(problem);

    const overlay = new Map(changes.upsert.map((file) => [file.path, file.content]));
    const [base, result] = await Promise.all([
      ctx.compiled(ref),
      ctx.compileOverlay(ref, overlay, changes.delete),
    ]);
    if (base === undefined || result === undefined) throw unknownRef(ref);
    // A deleted file the reads saw and the compile no longer had: the ref moved on between them.
    if ("refused" in result) throw missing(ref, result.path, "delete");
    const baseCommit = sameCommit([base, result, ...reads]);
    const { model, diagnostics, stats } = result.result;
    // As the server's gate: findings of a moved file (delete + identical new file) stay the same.
    // An unreadable text gets a mark no file has as its text: it is there, and never moved.
    const before = new Map(
      reads.flatMap((read, index) => {
        const path = args.changes[index]?.path ?? "";
        return isThere(read) ? [[path, read.content ?? `\0${path}`] as const] : [];
      }),
    );
    const delta = diagnosticsDelta(base.result.diagnostics, diagnostics, {
      movedPaths: movedPathsOf(changes, before),
    });
    const errors = delta.introduced.filter((diagnostic) => diagnostic.severity === "error");
    if (errors.length > 0) throw compileErrors(errors, model, ctx);

    const request: McpProposeRequest = {
      ref: appendTo?.target ?? ref,
      ...(baseCommit === undefined ? {} : { baseCommit }),
      ...(args.base === undefined ? {} : { base: args.base }),
      title: args.title,
      ...(args.description === undefined || args.description === ""
        ? {}
        : { description: args.description }),
      changes: changes satisfies FileChanges,
      ...(appendTo === undefined ? {} : { proposal: appendTo.number }),
    };
    const outcome = await propose.call(ctx, request);
    if (outcome.status === "refused") {
      throw new McpToolError(
        outcome.code,
        outcome.text,
        undefined,
        outcome.introduced === undefined ? undefined : listed(outcome.introduced, model, ctx),
      );
    }
    const warnings = delta.introduced.filter((diagnostic) => diagnostic.severity === "warning");
    const { number, ref: proposalRef, url } = outcome.proposal;
    return {
      ref: outcome.ref,
      commit: outcome.commit,
      proposal: { number, ref: proposalRef, ...(url === undefined ? {} : { url }) },
      ...(outcome.status === "appended" ? { appended: true as const } : {}),
      files,
      counts: stats.diagnostics,
      resolved: delta.resolved.length,
      ...(warnings.length === 0 ? {} : { warnings: listed(warnings, model, ctx) }),
      ...(warnings.length > MAX_LISTED ? { truncated: true as const } : {}),
    };
  },
});

/**
 * The open proposal `propose_change` adds to: its number, branch and target. A given `ref` must be
 * its branch or its target.
 *
 * @throws McpToolError `not_found`, `proposal_closed`, `unknown_ref` (another `ref`)
 */
async function openProposal(
  ctx: McpContext,
  number: number,
  given: string | undefined,
): Promise<{ readonly number: number; readonly ref: string; readonly target: string }> {
  const { proposal } = await readProposal(ctx, number);
  if (proposal.status !== "open") {
    throw new McpToolError("proposal_closed", {
      key: `proposalClosed.${proposal.status}`,
      params: { number },
    });
  }
  if (given !== undefined && given !== proposal.ref && given !== proposal.target) {
    throw new McpToolError("unknown_ref", {
      key: "proposalOtherRef",
      params: { number, ref: proposal.ref, target: proposal.target },
    });
  }
  return { number, ref: proposal.ref, target: proposal.target };
}

/**
 * The precondition of `base` (ADR-0021: a write is checked against the version the client
 * loaded, never moved onto a newer head by itself), for a `base` that is not the head the reads
 * saw. On a proposal any other commit is refused (the append's compare-and-swap); on a target the
 * paths of `changes` must read the same at `base` as on the head, so only changes to other files
 * may have happened since. A file that was created, changed or deleted since counts as changed, and
 * so does one whose text cannot be read on either side: nobody can tell whether it is the same.
 *
 * @throws McpToolError `ref_changed` naming the proposal or every changed path, `unknown_ref` for
 *   a `base` the host does not know
 */
async function checkBase(
  ctx: McpContext,
  base: string,
  entries: readonly Change[],
  reads: readonly McpFile[],
  appendTo: { readonly number: number; readonly ref: string } | undefined,
): Promise<void> {
  if (appendTo !== undefined) {
    throw new McpToolError("ref_changed", {
      key: "proposalMovedSinceBase",
      params: {
        number: appendTo.number,
        base,
        paths: entries.map((entry) => entry.path),
        ref: appendTo.ref,
      },
    });
  }
  const before = await Promise.all(entries.map((entry) => ctx.readFile(base, entry.path)));
  if (!before.every(isDefined)) {
    throw new McpToolError("unknown_ref", { key: "unknownBase", params: { base } });
  }
  const changed = entries
    .filter((_entry, index) => {
      const [then, now] = [before[index], reads[index]];
      return (
        then?.content !== now?.content ||
        then?.unreadable !== undefined ||
        now?.unreadable !== undefined
      );
    })
    .map((entry) => entry.path);
  if (changed.length > 0) {
    const ref = reads[0]?.ref ?? "";
    throw new McpToolError("ref_changed", {
      key: "changedSinceBase",
      count: changed.length,
      params: { ref, base, paths: changed },
    });
  }
}

function baseRequired(paths: readonly string[]): McpToolError {
  return new McpToolError("base_required", {
    key: "baseRequired",
    count: paths.length,
    params: { paths },
  });
}

/** Paths (safe workspace files, each once) and sizes, before anything is read. */
function checkChanges(changes: readonly Change[]): void {
  const seen = new Set<string>();
  let characters = 0;
  for (const entry of changes) {
    const { path } = entry;
    if (!isSafeWorkspacePath(path)) {
      throw new McpToolError("invalid_path", { key: "invalidPath", params: { path } });
    }
    if (!isWorkspaceFilePath(path)) {
      throw new McpToolError("invalid_path", { key: "notWorkspaceFile", params: { path } });
    }
    if (seen.has(path)) {
      throw new McpToolError("invalid_path", { key: "listedTwice", params: { path } });
    }
    seen.add(path);
    if ("content" in entry) characters += entry.content.length;
    if ("edits" in entry) {
      for (const edit of entry.edits) characters += edit.find.length + edit.replace.length;
    }
  }
  if (characters > MAX_TOTAL_CHARACTERS) {
    throw new McpToolError("too_large", {
      key: "changesTooLarge",
      params: { max: MAX_TOTAL_CHARACTERS },
    });
  }
}

/**
 * Applies `edits` to `text`: every `find` must occur exactly once in `text` (the file as it is,
 * not as earlier edits left it) and no two may overlap. Text outside the found ranges is kept
 * byte for byte.
 */
export function applyEdits(
  path: string,
  text: string,
  edits: readonly { readonly find: string; readonly replace: string }[],
): string {
  const placed = edits.map((edit, index) => {
    const start = text.indexOf(edit.find);
    if (start === -1) {
      throw new McpToolError("edit_failed", {
        key: "editNotFound",
        params: { edit: index + 1, path },
      });
    }
    const occurrences = countOccurrences(text, edit.find, start);
    if (occurrences > 1) {
      throw new McpToolError("edit_failed", {
        key: "editAmbiguous",
        params: { edit: index + 1, path, occurrences },
      });
    }
    return { index, start, end: start + edit.find.length, replace: edit.replace };
  });
  placed.sort((a, b) => a.start - b.start);
  let result = "";
  let position = 0;
  let previous: (typeof placed)[number] | undefined;
  for (const edit of placed) {
    if (previous !== undefined && edit.start < previous.end) {
      const [first, second] = [previous.index, edit.index].sort((a, b) => a - b);
      throw new McpToolError("edit_failed", {
        key: "editsOverlap",
        params: { first: (first ?? 0) + 1, second: (second ?? 0) + 1, path },
      });
    }
    result += text.slice(position, edit.start) + edit.replace;
    position = edit.end;
    previous = edit;
  }
  return result + text.slice(position);
}

/** How often `find` occurs in `text`, overlapping ones included, from the first at `first`. */
function countOccurrences(text: string, find: string, first: number): number {
  let count = 0;
  for (let at = first; at !== -1; at = text.indexOf(find, at + 1)) count++;
  return count;
}

/** Whether the ref has the file, readable or not. */
function isThere(read: McpFile): boolean {
  return read.content !== null || read.unreadable !== undefined;
}

/** `edits` on the text of a document that cannot be read: there is no text to find anything in. */
function unreadableEdit(path: string): McpToolError {
  return new McpToolError("edit_failed", { key: "editUnreadable", params: { path } });
}

function missing(ref: string, path: string, action: "edit" | "delete"): McpToolError {
  return new McpToolError("not_found", {
    key: `missingFile.${action}`,
    params: { ref, path },
  });
}

/**
 * The error of a change set `checkFileChanges` refused: too large, a text that is not valid
 * Unicode (`invalid_content`), or a path problem. Every reason `checkFileChanges` returns
 * has a text; the fallback only keeps the type total.
 */
function changesProblem(problem: FileChangesProblem): McpToolError {
  return new McpToolError(
    changesProblemCode(problem),
    changeProblemText(problem) ?? { key: "change.unsafePath", params: { path: "" } },
  );
}

function changesProblemCode(problem: FileChangesProblem): McpErrorCode {
  if (problem.code === "payload_too_large") return "too_large";
  if (problem.details.reason === "document-too-large") return "too_large";
  return problem.details.reason === "not-unicode" ? "invalid_content" : "invalid_path";
}

/**
 * The one commit the reads and compiles saw (absent for a folder). Several mean the ref moved
 * between them: the change was not checked against one version.
 */
function sameCommit(versions: readonly (McpCompiled | McpFile)[]): string | undefined {
  const commits = new Set(versions.flatMap((version) => version.commit ?? []));
  if (commits.size > 1) {
    throw new McpToolError("ref_changed", { key: "refMoved" });
  }
  return [...commits][0];
}

function compileErrors(
  errors: readonly Diagnostic[],
  model: CompanyModel,
  ctx: McpContext,
): McpToolError {
  return new McpToolError(
    "compile_errors",
    { key: "compileErrors", count: errors.length },
    undefined,
    listed(errors, model, ctx),
  );
}

function listed(
  diagnostics: readonly Diagnostic[],
  model: CompanyModel,
  ctx: McpContext,
): DiagnosticOutput[] {
  return diagnostics
    .slice(0, MAX_LISTED)
    .map((diagnostic) => diagnosticOutput(diagnostic, model, ctx.locale));
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}
