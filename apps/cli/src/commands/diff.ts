import { diffChangeCount } from "@c4visual/api-contract";
import { dslPath } from "@c4visual/diagnostic-text";
import { compile } from "@c4visual/engine";
import {
  type ChangedElement,
  type CompanyModel,
  compareElementKeys,
  composeRenames,
  type DiffEntry,
  type DiffValue,
  diff,
  type FieldChange,
  type ModelDiff,
  type PropertyScaleChange,
  RENAMED_KEY_TRAILER,
  type RenamedKeys,
  renamedKeysOf,
  type WorkspaceSettingChange,
} from "@c4visual/model";
import { WORKSPACE_CONFIG_FILE, WorkspaceError } from "@c4visual/workspace";
import type { Command } from "../context";
import { EXIT_CODES } from "../errors";
import { writeJson, writeLines } from "../io";
import { workspaceLocale } from "../locale";
import { type Messages, messagesFor } from "../messages";
import { resolveArgument } from "../paths";
import {
  type OpenedRepository,
  openRepository,
  readCommitContent,
  readCommitFiles,
} from "../workspace";

/** One side of `diff`: the revision as given and the commit it resolved to. */
export interface DiffSideJson {
  readonly ref: string;
  /** The full commit id. */
  readonly commit: string;
}

/** The `--json` document of `diff`. */
export interface DiffJson {
  /** Absolute OS path of the folder argument: the git repository or a folder inside a clone. */
  readonly workspace: string;
  /** In a folder inside a clone: its path in the commits' trees. Absent otherwise. */
  readonly folder?: string;
  readonly base: DiffSideJson;
  readonly head: DiffSideJson;
  /** The merge base of the two commits; `null` for unrelated histories. */
  readonly mergeBase: string | null;
  /**
   * Added, removed and changed elements together, plus the value scales that differ
   * (`diffChangeCount`).
   */
  readonly changeCount: number;
  /** `diff(base model, head model, { renamedKeys })` of `@c4visual/model`. */
  readonly diff: ModelDiff;
}

/**
 * `c4visual diff <base> <head> [folder] [--json] [--lang de|en]`: the semantic diff of two
 * revisions of a git repository, as the server's compare in `direct` mode: `base` → `head`
 * as given, both compiled, diffed with `diff` of `@c4visual/model`, a renamed element one changed
 * element. The folder is opened as `--ref` opens it (`openRepository`), each revision is read as
 * `--ref` reads it (`readCommitFiles`). Exit code 0, or 2 when it cannot run.
 */
export const diffCommand: Command = async (dir, options, context) => {
  const revisions = options.revisions;
  if (revisions === undefined) throw new Error("diff without its two revisions");
  const [baseRef, headRef] = revisions;
  const root = resolveArgument(context.io.cwd, dir);
  const repository = await openRepository(root, context.show);
  const base = await readCommitFiles(repository, baseRef, context.show);
  const head = await readCommitFiles(repository, headRef, context.show);
  const locale =
    options.lang ??
    workspaceLocale(head.files.get(WORKSPACE_CONFIG_FILE)) ??
    workspaceLocale(base.files.get(WORKSPACE_CONFIG_FILE)) ??
    context.fallbackLocale;
  context.locale = locale;

  const before = (await compile(base.files, base.documents)).model;
  const after = (await compile(head.files, head.documents)).model;
  const mergeBase = await repository.workspace.mergeBase(base.commit, head.commit);
  const renamedKeys = await renamesBetween(repository, {
    mergeBase,
    base: base.commit,
    head: head.commit,
    before,
    after,
  });
  const modelDiff = diff(before, after, { renamedKeys });

  if (options.json) {
    const document: DiffJson = {
      workspace: root,
      ...(repository.folder === "" ? {} : { folder: repository.folder }),
      base: { ref: baseRef, commit: base.commit },
      head: { ref: headRef, commit: head.commit },
      mergeBase,
      changeCount: diffChangeCount(modelDiff),
      diff: modelDiff,
    };
    await writeJson(context.io.stdout, document);
    return EXIT_CODES.ok;
  }

  const messages = messagesFor(locale);
  const sides = {
    base: baseRef,
    baseCommit: base.commit,
    head: headRef,
    headCommit: head.commit,
  };
  const compared =
    repository.folder === ""
      ? messages.text("cli.diff.compared", { ...sides, path: context.show(repository.path) })
      : messages.text("cli.diff.comparedFolder", {
          ...sides,
          folder: repository.folder,
          path: context.show(repository.path),
        });
  await writeLines(context.io.stdout, [compared, "", ...diffLines(modelDiff, messages)]);
  return EXIT_CODES.ok;
};

/** Where the two compared commits sit in the history, and their models. */
interface ComparedCommits {
  readonly mergeBase: string | null;
  readonly base: string;
  readonly head: string;
  readonly before: CompanyModel;
  readonly after: CompanyModel;
}

/**
 * The keys renamed from `base` to `head`, by the rule of the server's compare in `direct` mode
 * (`comparedRenames`): the `C4visual-Renamed-Key` trailers of `mergeBase..head` when `base`
 * is the merge base; otherwise those of `mergeBase..base` undone and those of `mergeBase..head`
 * applied (`composeRenames`). None for unrelated histories or one commit.
 *
 * A local repository has no audit log, so every commit's trailers count, and each composed pair
 * only when `renamedKeysProblem` accepts it (`planned: false`, the rule for renamed keys a client
 * named): the old key gone, the new key new, one kind, the map injective, a part following its
 * owner. A rename counts once, as in compare's direct mode: the server counts only the trailers
 * of the commits the app wrote, which a clone cannot tell apart, and the check keeps a trailer
 * from turning anything but a genuine rename into one.
 */
async function renamesBetween(
  repository: OpenedRepository,
  { mergeBase, base, head, before, after }: ComparedCommits,
): Promise<RenamedKeys> {
  if (mergeBase === null || base === head) return {};
  const { workspace } = repository;
  const trailers = async (end: string) =>
    mergeBase === end
      ? []
      : (await workspace.trailersBetween(mergeBase, end, RENAMED_KEY_TRAILER)).map(
          ({ values }) => ({ values, planned: false }),
        );
  const towardHead = await trailers(head);
  const towardBase = await trailers(base);
  if (towardHead.length === 0 && towardBase.length === 0) return {};
  if (mergeBase === base) return renamedKeysOf(towardHead, before, after);
  const atMergeBase = mergeBase === head ? after : await modelAt(repository, mergeBase);
  const forward = renamedKeysOf(towardHead, atMergeBase, after);
  const backward = renamedKeysOf(towardBase, atMergeBase, before);
  return composeRenames(backward, forward, before, after, atMergeBase);
}

/** The compiled model of the folder at `commit`; empty when the commit lacks the folder. */
async function modelAt(repository: OpenedRepository, commit: string): Promise<CompanyModel> {
  try {
    const { workspace, folder } = repository;
    const { files, documents } = await readCommitContent(workspace, commit, folder);
    return (await compile(files, documents)).model;
  } catch (error) {
    if (error instanceof WorkspaceError && error.code === "not-found") return { elements: {} };
    throw error;
  }
}

/**
 * The human report: one line per element, sorted by key (`+` added, `-` removed, `~` changed,
 * with its kind and DSL path), each changed element's field changes indented below it, then the
 * value scales that differ (`propertyScale <property>`, by property, a changed one with
 * its `values` below it), then the summary line, which counts the scales with the elements.
 */
function diffLines(modelDiff: ModelDiff, messages: Messages): string[] {
  const rows: { readonly entry: DiffEntry; readonly lines: string[] }[] = [
    ...modelDiff.added.map((entry) => ({ entry, lines: [elementLine("+", entry)] })),
    ...modelDiff.removed.map((entry) => ({ entry, lines: [elementLine("-", entry)] })),
    ...modelDiff.changed.map((entry) => ({ entry, lines: changedLines(entry, messages) })),
  ];
  rows.sort((a, b) => compareElementKeys(a.entry.key, b.entry.key));
  const scales = modelDiff.propertyScales ?? [];
  const settings = modelDiff.workspaceSettings ?? [];
  if (rows.length === 0 && scales.length === 0 && settings.length === 0)
    return [messages.text("cli.diff.none")];
  const scalesWith = (change: PropertyScaleChange["change"]) =>
    scales.filter((scale) => scale.change === change).length;
  return [
    ...rows.flatMap((row) => row.lines),
    ...scales.flatMap(scaleLines),
    ...settings.map(
      (change) =>
        `~ c4visual.json.${settingPath(change)}: ${JSON.stringify(change.before)} → ${JSON.stringify(change.after)}`,
    ),
    "",
    messages.text("cli.diff.summary", {
      added: modelDiff.added.length + scalesWith("added"),
      removed: modelDiff.removed.length + scalesWith("removed"),
      changed: modelDiff.changed.length + scalesWith("changed") + settings.length,
    }),
  ];
}

/** Where a workspace setting stands in `c4visual.json`; a department's `null` is "as the company". */
function settingPath(change: WorkspaceSettingChange): string {
  if (change.setting !== "workInstructionWarnings") return change.setting;
  return change.department === undefined
    ? "workInstructionWarnings.company"
    : `workInstructionWarnings.departments.${change.department.slice("org:".length)}`;
}

const DSL_ID = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * A value scale that differs, as the DSL declares it: `+ propertyScale criticality` (added),
 * `- propertyScale criticality` (removed), or `~ propertyScale criticality` with
 * `values: before → after` below it (the values as JSON, lowest first). A property key that is no
 * identifier is quoted, as in the DSL.
 */
function scaleLines(scale: PropertyScaleChange): string[] {
  const marker = scale.change === "added" ? "+" : scale.change === "removed" ? "-" : "~";
  const property = DSL_ID.test(scale.property) ? scale.property : JSON.stringify(scale.property);
  const line = `${marker} propertyScale ${property}`;
  if (scale.change !== "changed") return [line];
  return [line, `    values: ${JSON.stringify(scale.before)} → ${JSON.stringify(scale.after)}`];
}

function elementLine(marker: "+" | "-" | "~", entry: DiffEntry): string {
  return `${marker} ${entry.kind} ${dslPath(entry.key)}`;
}

function changedLines(entry: ChangedElement, messages: Messages): string[] {
  return [
    elementLine("~", entry),
    ...entry.fields.map((field) => `    ${fieldLine(field, messages)}`),
  ];
}

/**
 * A field change: `path: before → after`, `+ path: after` (set), `- path: before` (removed),
 * `path: + item, - item` (a list's items), `path (order): a, b → b, a` (a written order that is a
 * fact: `steps` by step id, a process's `stages` by stage key). Values as JSON, an order's ids
 * and keys as they are; the path's segments joined with `.`.
 */
function fieldLine(change: FieldChange, messages: Messages): string {
  const path = change.path.join(".");
  switch (change.type) {
    case "value":
      if (change.before === undefined) return `+ ${path}: ${json(change.after)}`;
      if (change.after === undefined) return `- ${path}: ${json(change.before)}`;
      return `${path}: ${json(change.before)} → ${json(change.after)}`;
    case "items":
      return `${path}: ${[
        ...change.added.map((item) => `+ ${json(item)}`),
        ...change.removed.map((item) => `- ${json(item)}`),
      ].join(", ")}`;
    case "order":
      return `${path} (${messages.text("cli.diff.order")}): ${change.before.join(", ")} → ${change.after.join(", ")}`;
  }
}

function json(value: DiffValue | undefined): string {
  return JSON.stringify(value);
}
