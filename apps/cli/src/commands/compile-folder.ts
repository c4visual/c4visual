import { type CompileResult, compile } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import type { CommandOptions } from "../args";
import type { CommandContext } from "../context";
import { type Messages, messagesFor } from "../messages";
import { resolveArgument, workspaceFilePath } from "../paths";
import {
  type DiagnosticCounts,
  type DiagnosticJson,
  diagnosticJson,
  type Outcome,
  outcomeOf,
  reportLines,
} from "../report";
import { type LoadedWorkspace, readGitWorkspace, readWorkspace, treePath } from "../workspace";

/**
 * A workspace folder (or with `--ref` a commit of a git repository), compiled, with the output
 * language and the exit code it leads to.
 */
export interface CompiledFolder {
  readonly workspace: LoadedWorkspace;
  /** `--lang`, else `defaultLocale` of `c4visual.json`, else the environment. */
  readonly locale: Locale;
  readonly messages: Messages;
  readonly result: CompileResult;
  readonly outcome: Outcome;
}

/** The `--json` document of `validate` (and of `build --out`, which adds `out`). */
export interface ValidationJson {
  /**
   * Absolute OS path of the workspace folder; diagnostic `file`s are relative to it. With `--ref`:
   * the git repository or the folder in it, as given, and `file`s are paths in the commit's tree
   * (relative to `folder`, when there is one).
   */
  readonly workspace: string;
  /** `--ref` as given. Absent for a folder. */
  readonly ref?: string;
  /** The full id of the commit `ref` resolved to. Absent for a folder. */
  readonly commit?: string;
  /**
   * With `--ref` on a folder inside a clone: its path in the commit's tree
   * (`examples/muster-fertigung`), which the `file`s are relative to. Absent otherwise.
   */
  readonly folder?: string;
  /** Language of the messages. */
  readonly locale: Locale;
  /** No errors. */
  readonly valid: boolean;
  readonly counts: DiagnosticCounts;
  readonly maxWarnings?: number;
  /** Present (`true`) when `--max-warnings` was exceeded. */
  readonly tooManyWarnings?: true;
  /** Sorted like the engine sorts them (file, range, code). */
  readonly diagnostics: readonly DiagnosticJson[];
  /**
   * `validate` only: the reference date (`--today`, default the current date) of the
   * date-relative findings among `diagnostics` (C4V-VAL-008, C4V-VAL-009). `build` prints the
   * compile's findings alone and has no `today`.
   */
  readonly today?: string;
}

export async function compileFolder(
  dir: string | undefined,
  options: CommandOptions,
  context: CommandContext,
): Promise<CompiledFolder> {
  const root = resolveArgument(context.io.cwd, dir);
  const workspace =
    options.ref === undefined
      ? await readWorkspace(root, context.show)
      : await readGitWorkspace(root, options.ref, context.show);
  const locale = options.lang ?? workspace.defaultLocale ?? context.fallbackLocale;
  context.locale = locale;
  const result = await compile(workspace.files, workspace.documents);
  return {
    workspace,
    locale,
    messages: messagesFor(locale),
    result,
    outcome: outcomeOf(result.diagnostics, options.maxWarnings),
  };
}

export function validationJson(compiled: CompiledFolder, maxWarnings?: number): ValidationJson {
  const { outcome } = compiled;
  const { git } = compiled.workspace;
  return {
    workspace: compiled.workspace.root,
    ...(git === undefined ? {} : { ref: git.ref, commit: git.commit }),
    ...(git === undefined || git.folder === "" ? {} : { folder: git.folder }),
    locale: compiled.locale,
    valid: outcome.valid,
    counts: outcome.counts,
    ...(maxWarnings === undefined ? {} : { maxWarnings }),
    ...(outcome.tooManyWarnings ? { tooManyWarnings: true } : {}),
    diagnostics: compiled.result.diagnostics.map((diagnostic) =>
      diagnosticJson(diagnostic, compiled.locale),
    ),
  };
}

/**
 * The diagnostics and the summary, with paths as printed. With `--ref`, a first line names the
 * commit (and the folder of its tree), and files are printed as their paths in the
 * commit's tree: they have no OS path.
 */
export function humanReport(
  compiled: CompiledFolder,
  context: CommandContext,
  maxWarnings?: number,
): string[] {
  const { root, git } = compiled.workspace;
  const where = (file: string | undefined) =>
    file === undefined
      ? context.show(root)
      : git === undefined
        ? context.show(workspaceFilePath(root, file))
        : treePath(git.folder, file);
  const lines = reportLines(
    compiled.result.diagnostics,
    compiled.outcome,
    compiled.messages,
    where,
    maxWarnings,
  );
  const read = refLines(compiled, context);
  return read.length === 0 ? lines : [...read, ...lines];
}

/**
 * With `--ref`, the line that names the commit (and the folder of its tree) and a blank line;
 * nothing for a folder.
 */
export function refLines(compiled: CompiledFolder, context: CommandContext): string[] {
  const { root, git } = compiled.workspace;
  if (git === undefined) return [];
  const read =
    git.folder === ""
      ? compiled.messages.text("cli.ref.read", {
          ref: git.ref,
          commit: git.commit,
          path: context.show(root),
        })
      : compiled.messages.text("cli.ref.readFolder", {
          ref: git.ref,
          commit: git.commit,
          folder: git.folder,
          path: context.show(git.repository),
        });
  return [read, ""];
}
