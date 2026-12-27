import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import {
  IGNORED_SHEET_REASONS,
  IMPORT_LIMITS,
  type ImportCsvDetection,
  type ImportFieldChange,
  type ImportInfo,
  type ImportIssue,
  type ImportRowPreview,
  type ImportSheetSummary,
} from "@c4visual/api-contract";
import { dslPath } from "@c4visual/diagnostic-text";
import { type AppliedOperations, applyOperations, compile } from "@c4visual/engine";
import type { Locale, ResourceKey } from "@c4visual/i18n";
import {
  DEFAULT_IMPORT_READ_LIMITS,
  ImportError,
  type ImportWorkbook,
  planImport,
  readImportFile,
} from "@c4visual/import";
import {
  EDIT_FAILURE_REASONS,
  type EditFailureReason,
  type EditParams,
  isElementKey,
} from "@c4visual/model";
import type { FileSet } from "@c4visual/workspace";
import type { CommandOptions } from "../args";
import type { Command, CommandContext } from "../context";
import { CliError, EXIT_CODES } from "../errors";
import {
  changeSetOf,
  changeSetProblem,
  type PathProblem,
  treeCaseTwin,
  writePlannedFiles,
} from "../import-write";
import { writeJson, writeLines } from "../io";
import { type Messages, messagesFor } from "../messages";
import { resolveArgument, workspaceFilePath } from "../paths";
import { type DiagnosticJson, diagnosticJson, diagnosticLine } from "../report";
import { ioErrorParams, readWorkspace } from "../workspace";

// `c4visual import <file> [folder]`: the server's spreadsheet import (ADR-0032) on a local
// workspace folder. The same reader, rows and planning loop (`@c4visual/import`), the engine's
// `applyOperations` in process, and the submit's checks in the server's order: the operation limit,
// something to change, the change set's path rules, the "no new errors" gate (ADR-0021), no case
// twin in the resulting tree. A preview by default; `--apply` writes the planned files into the
// folder, all or nothing, and only onto files as they were when planned.

/** What the import comes to; `written` only with `--apply`. */
export type ImportStatus =
  "ready" | "written" | "nothing" | "introducedErrors" | "tooManyOperations" | "unsafePath";

/** A file the import writes (`added`, `modified`) or deletes. */
export interface ImportFileJson {
  /** Workspace-relative POSIX path. */
  readonly path: string;
  readonly change: "added" | "modified" | "deleted";
}

/**
 * The `--json` document of `import`: the server preview's rows, sheets and notes
 * (`ImportPreview`), the planned files and findings, and what happened.
 */
export interface ImportJson {
  /** Absolute OS path of the workspace folder; `files` and diagnostic `file`s are relative to it. */
  readonly workspace: string;
  /** Absolute OS path of the spreadsheet. */
  readonly file: string;
  readonly locale: Locale;
  readonly format: "xlsx" | "xls" | "ods" | "csv";
  /** Only for a CSV file. */
  readonly csv?: ImportCsvDetection;
  readonly sheets: readonly ImportSheetSummary[];
  readonly rows: readonly ImportRowPreview[];
  readonly infos: readonly ImportInfo[];
  readonly operations: number;
  readonly maxOperations: number;
  /** The plan's hash, as the server's preview has it; absent without a plan. */
  readonly planHash?: string;
  readonly files: readonly ImportFileJson[];
  /** Findings the import adds; an error among them refuses it. */
  readonly introduced: readonly DiagnosticJson[];
  /** Findings of the folder the import removes. */
  readonly resolved: readonly DiagnosticJson[];
  /**
   * With `unsafePath`: the path the server would refuse (its `invalid_changes` details: `reason`
   * `unsafe-path` for a path Windows cannot check out, or for a case twin with `twin`).
   */
  readonly pathProblem?: PathProblem;
  readonly status: ImportStatus;
}

/** The import of one file on one folder, planned. */
interface ImportRun {
  readonly root: string;
  readonly file: string;
  readonly locale: Locale;
  readonly messages: Messages;
  /** The folder's files the plan was made on. */
  readonly snapshot: FileSet;
  readonly workbook: ImportWorkbook;
  readonly rows: readonly ImportRowPreview[];
  readonly sheets: readonly ImportSheetSummary[];
  readonly infos: readonly ImportInfo[];
  readonly operations: number;
  readonly applied: AppliedOperations | undefined;
  readonly files: readonly ImportFileJson[];
  readonly pathProblem: PathProblem | undefined;
  readonly status: ImportStatus;
}

/**
 * `c4visual import <file> [folder] [--content <kind>] [--apply] [--json] [--lang de|en]`: reads
 * the spreadsheet, matches its rows against the folder's model and plans them as the server's
 * import does; prints each row's action and the planned files and findings. With `--apply` it
 * writes the files. Exit code 1 when the import is refused (new errors, more than
 * `IMPORT_LIMITS.maxOperations` operations, a path the server refuses), 2 when it cannot run.
 */
export const importCommand: Command = async (dir, options, context) => {
  const planned = await planFolderImport(dir, options, context);
  let run = planned;
  if (options.apply === true && planned.status === "ready" && planned.applied !== undefined) {
    await writePlannedFiles(planned.root, planned.snapshot, planned.applied, context.show);
    run = { ...planned, status: "written" };
  }
  if (options.json) {
    await writeJson(context.io.stdout, importJson(run));
  } else {
    await writeLines(context.io.stdout, humanReport(run, context));
  }
  return run.status === "introducedErrors" ||
    run.status === "tooManyOperations" ||
    run.status === "unsafePath"
    ? EXIT_CODES.errors
    : EXIT_CODES.ok;
};

async function planFolderImport(
  dir: string | undefined,
  options: CommandOptions,
  context: CommandContext,
): Promise<ImportRun> {
  const root = resolveArgument(context.io.cwd, dir);
  const workspace = await readWorkspace(root, context.show);
  const locale = options.lang ?? workspace.defaultLocale ?? context.fallbackLocale;
  context.locale = locale;
  const messages = messagesFor(locale);

  const file = resolveArgument(context.io.cwd, options.file);
  let data: Uint8Array;
  try {
    data = await readFile(file);
  } catch (error) {
    throw new CliError("cli.error.read", ioErrorParams(error, file, context.show), {
      cause: error,
    });
  }
  const refused = (error: unknown) =>
    error instanceof ImportError
      ? new CliError(
          "cli.error.import",
          { path: context.show(file), reason: importErrorText(error, messages) },
          { cause: error },
        )
      : error;

  let workbook: ImportWorkbook;
  try {
    workbook = readImportFile({ name: basename(file), data }, DEFAULT_IMPORT_READ_LIMITS);
  } catch (error) {
    throw refused(error);
  }
  const { files, documents } = workspace;
  const base = await compile(files, documents);
  const { rows, applied } = await planImport({
    model: base.model,
    workbook,
    content: options.content,
    apply: (operations) => applyOperations(files, operations, { base, documents }),
  }).catch((error: unknown) => {
    throw refused(error);
  });

  const changed: ImportFileJson[] =
    applied === undefined
      ? []
      : [
          ...[...applied.files.keys()].map((path) => ({
            path,
            change: files.has(path) ? ("modified" as const) : ("added" as const),
          })),
          ...applied.deleted.map((path) => ({ path, change: "deleted" as const })),
        ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const operations = rows.operations.length;
  // The server's submit checks, in its order: `requireSubmittable` (the operation limit,
  // something to change, `checkFileChanges`' path rules), the gate, then the case twin in the
  // resulting tree that `commitFiles` refuses (`caseTwinOf`).
  const changes = applied === undefined ? undefined : changeSetOf(applied);
  const listProblem = changes === undefined ? undefined : changeSetProblem(changes);
  const twin = changes === undefined ? undefined : treeCaseTwin(changes, files.keys());
  const status: ImportStatus =
    operations > IMPORT_LIMITS.maxOperations
      ? "tooManyOperations"
      : applied === undefined || changed.length === 0
        ? "nothing"
        : listProblem !== undefined
          ? "unsafePath"
          : applied.introduced.some((finding) => finding.severity === "error")
            ? "introducedErrors"
            : twin !== undefined
              ? "unsafePath"
              : "ready";
  const pathProblem: PathProblem | undefined =
    status !== "unsafePath"
      ? undefined
      : (listProblem ??
        (twin === undefined
          ? undefined
          : { reason: "unsafe-path", path: twin.path, twin: twin.twin }));
  return {
    root,
    file,
    locale,
    messages,
    snapshot: files,
    workbook,
    rows: rows.rows,
    sheets: rows.sheets,
    infos: rows.infos,
    operations,
    applied,
    files: changed,
    pathProblem,
    status,
  };
}

function importJson(run: ImportRun): ImportJson {
  const { workbook, applied, locale } = run;
  return {
    workspace: run.root,
    file: run.file,
    locale,
    format: workbook.format,
    ...(workbook.format === "csv"
      ? { csv: { delimiter: workbook.delimiter, encoding: workbook.encoding } }
      : {}),
    sheets: run.sheets,
    rows: run.rows,
    infos: run.infos,
    operations: run.operations,
    maxOperations: IMPORT_LIMITS.maxOperations,
    ...(applied === undefined ? {} : { planHash: applied.planHash }),
    files: run.files,
    introduced: (applied?.introduced ?? []).map((finding) => diagnosticJson(finding, locale)),
    resolved: (applied?.resolved ?? []).map((finding) => diagnosticJson(finding, locale)),
    ...(run.pathProblem === undefined ? {} : { pathProblem: run.pathProblem }),
    status: run.status,
  };
}

const FILE_MARKERS: Readonly<Record<ImportFileJson["change"], string>> = {
  added: "+",
  modified: "~",
  deleted: "-",
};

/** The human report: the file read, each content sheet's rows, the plan and the outcome. */
function humanReport(run: ImportRun, context: CommandContext): string[] {
  const { messages, workbook, applied } = run;
  const t = messages.text;
  const where = (file: string | undefined) =>
    context.show(file === undefined ? run.root : workspaceFilePath(run.root, file));
  const format =
    workbook.format === "csv"
      ? t("cli.import.format.csv", {
          delimiter: workbook.delimiter === "	" ? t("cli.import.tab") : workbook.delimiter,
          encoding: workbook.encoding.toUpperCase(),
        })
      : t(`cli.import.format.${workbook.format}`);
  const lines = [
    t("cli.import.read", { file: context.show(run.file), format, path: context.show(run.root) }),
  ];

  const actions = Object.fromEntries(
    (["new", "changed", "unchanged", "skipped"] as const).map((action) => [
      action,
      messages.ui(`import.dialog.action.${action}`),
    ]),
  ) as Record<ImportRowPreview["action"], string>;
  const width = Math.max(...Object.values(actions).map((label) => label.length));
  const rowLabel = messages.ui("import.dialog.table.row");
  for (const sheet of run.sheets) {
    // The content kind after the sheet's name, unless the name says it (the template's sheets).
    const kind = messages.ui(`import.sheet.${sheet.kind}`);
    const name =
      sheet.name.toLowerCase() === kind.toLowerCase()
        ? sheet.name
        : t("cli.import.sheetKind", { sheet: sheet.name, kind });
    lines.push(
      "",
      t(sheet.rows === 1 ? "cli.import.sheet_one" : "cli.import.sheet_other", {
        sheet: name,
        count: sheet.rows,
      }),
    );
    for (const row of run.rows.filter((candidate) => candidate.sheet === sheet.name)) {
      const subject = [
        row.element === undefined ? undefined : dslPath(row.element),
        row.name === undefined ? undefined : t("cli.import.quoted", { text: row.name }),
      ].filter((part) => part !== undefined);
      lines.push(
        `  ${rowLabel} ${row.row}  ${actions[row.action].padEnd(width)}  ${subject.join(" ")}`.trimEnd(),
      );
      for (const change of row.changes) lines.push(`      ${changeText(change, messages)}`);
      for (const issue of row.issues) lines.push(`      ${issueText(issue, run, context)}`);
      for (const info of row.infos) lines.push(`      ${infoText(info, messages)}`);
    }
  }
  if (run.infos.length > 0) {
    lines.push("", ...run.infos.map((info) => infoText(info, messages)));
  }

  const count = (action: ImportRowPreview["action"]) =>
    run.rows.filter((row) => row.action === action).length;
  lines.push(
    "",
    t("cli.import.summary", {
      new: count("new"),
      changed: count("changed"),
      unchanged: count("unchanged"),
      skipped: count("skipped"),
      operations: run.operations,
    }),
  );
  if (run.files.length > 0) {
    lines.push(
      "",
      `${t("cli.import.files")}:`,
      ...run.files.map((file) => `  ${FILE_MARKERS[file.change]} ${where(file.path)}`),
    );
  }
  const introduced = applied?.introduced ?? [];
  if (introduced.length > 0) {
    lines.push(
      "",
      `${t("cli.import.introduced")}:`,
      ...introduced.map((finding) => `  ${diagnosticLine(finding, messages, where)}`),
    );
  }
  const resolved = applied?.resolved.length ?? 0;
  if (resolved > 0) lines.push("", messages.count("cli.import.resolved", resolved));

  lines.push("", outcomeText(run, context, where));
  return lines;
}

function outcomeText(
  run: ImportRun,
  context: CommandContext,
  where: (file: string | undefined) => string,
): string {
  const { messages } = run;
  switch (run.status) {
    case "unsafePath": {
      // As the web dialog reads the server's `unsafe-path` (`import.errors.*`).
      const { path, twin } = run.pathProblem ?? {};
      const reason =
        path === undefined
          ? messages.ui("import.errors.failed")
          : twin === undefined
            ? messages.ui("import.errors.unsafePath", { path: where(path) })
            : messages.ui("import.errors.caseTwin", { path: where(path), twin: where(twin) });
      return messages.text("cli.import.unsafePath", { reason });
    }
    case "tooManyOperations":
      return messages.text("cli.import.tooMany", {
        count: run.operations,
        max: IMPORT_LIMITS.maxOperations,
      });
    case "nothing":
      return messages.text("cli.import.nothing");
    case "introducedErrors": {
      const errors = (run.applied?.introduced ?? []).filter(
        (finding) => finding.severity === "error",
      ).length;
      return messages.count("cli.import.introducedErrors", errors);
    }
    case "written":
      return messages.text(
        run.files.length === 1 ? "cli.import.wrote_one" : "cli.import.wrote_other",
        {
          count: run.files.length,
          path: context.show(run.root),
        },
      );
    case "ready":
      return messages.text("cli.import.preview");
  }
}

/** A text that may name element keys (`element:erp`, or several joined by ", "), as DSL paths. */
function keyText(text: string): string {
  if (isElementKey(text)) return dslPath(text);
  if (!text.includes(", ")) return text;
  return text
    .split(", ")
    .map((part) => (isElementKey(part) ? dslPath(part) : part))
    .join(", ");
}

function paramText(value: EditParams[string]): string | number {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return String(value);
  if (typeof value === "string") return keyText(value);
  return value.map(keyText).join(", ");
}

/** A row issue's or note's interpolation values: its params, its sheet and its column. */
function messageParams(
  message: Pick<ImportIssue, "params" | "sheet"> & { readonly column?: string | undefined },
): Record<string, string | number> {
  const params: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(message.params)) params[name] = paramText(value);
  params.sheet = message.sheet;
  if (message.column !== undefined) params.column = message.column;
  return params;
}

/** `Vendor: old → new`, or `Vendor: new` for a value the element did not have. */
function changeText(change: ImportFieldChange, messages: Messages): string {
  const value = (text: ImportFieldChange["new"]) =>
    typeof text === "string" ? keyText(text) : text.map(keyText).join(", ");
  return change.old === undefined
    ? messages.ui("import.dialog.table.changeNew", {
        column: change.column,
        value: value(change.new),
      })
    : messages.ui("import.dialog.table.change", {
        column: change.column,
        old: value(change.old),
        value: value(change.new),
      });
}

/** A row issue (`import.issue.<code>`); `planner_failed` with the planner's refusal as its reason. */
function issueText(issue: ImportIssue, run: ImportRun, context: CommandContext): string {
  const { messages } = run;
  const params = messageParams(issue);
  if (issue.code === "planner_failed") {
    params.reason = refusalText(issue.params, context.show(run.root), messages);
  }
  // As the web app's `issueKey`: an unknown department or site by its kind, a top-level parent.
  if (issue.code === "unknown_reference") {
    const kind = (["department", "site", "noCompany"] as const).find(
      (known) => known === issue.params.kind,
    );
    if (kind !== undefined) return messages.ui(`import.issue.unknown_reference_${kind}`, params);
  }
  if (issue.code === "parent_changed" && issue.params.current === "") {
    return messages.ui("import.issue.parent_changed_top", params);
  }
  return messages.ui(`import.issue.${issue.code}`, params);
}

/** A note (`import.info.<code>`), an ignored sheet by its reason. */
function infoText(info: ImportInfo, messages: Messages): string {
  const reason = info.params.reason;
  const key: ResourceKey<"ui"> =
    info.code === "ignored_sheet" &&
    typeof reason === "string" &&
    (IGNORED_SHEET_REASONS as readonly string[]).includes(reason)
      ? `import.info.ignored_sheet_${reason as (typeof IGNORED_SHEET_REASONS)[number]}`
      : `import.info.${info.code}`;
  return messages.ui(key, messageParams(info));
}

/** An `edit.errors.invalid.*` text key. */
export type RefusalKey = Extract<ResourceKey<"ui">, `edit.errors.invalid.${string}`>;

/**
 * The text key and params of a `planner_failed` row's refusal, exactly as the web app's import
 * dialog picks them (apps/web `issueParams` → `invalidProblem` in Expert mode, no operations):
 * the reason's key with the variant its params ask for, file paths and DSL paths, `ref` the
 * workspace folder; an unknown reason reads as `unsupported_operation`.
 */
export function refusalMessage(
  issueParams: EditParams,
  ref: string,
): { readonly key: RefusalKey; readonly params: EditParams } {
  const { reason, op: _op, ...refusal } = issueParams;
  const known =
    typeof reason === "string" && (EDIT_FAILURE_REASONS as readonly string[]).includes(reason);
  const params: EditParams = known ? refusal : {};
  switch (known ? (reason as EditFailureReason) : "unsupported_operation") {
    case "not_found":
      if (typeof params.step === "number") {
        return {
          key: "edit.errors.invalid.not_found_stepName",
          params: { number: params.step + 1 },
        };
      }
      if (typeof params.step === "string")
        return { key: "edit.errors.invalid.not_found_step", params };
      if (params.target !== undefined && params.element !== undefined) {
        return { key: "edit.errors.invalid.not_found_usage", params };
      }
      if (typeof params.file === "string" && params.element === undefined) {
        return { key: "edit.errors.invalid.not_found_path", params: { file: params.file, ref } };
      }
      return { key: "edit.errors.invalid.not_found", params: { ...params, ref } };
    case "wrong_kind": {
      if (params.element !== undefined) return { key: "edit.errors.invalid.wrong_kind", params };
      const value = Object.values(params).find((item) => typeof item === "string") ?? "";
      return { key: "edit.errors.invalid.wrong_kind_value", params: { value } };
    }
    case "id_taken":
      return typeof params.suggestion === "string"
        ? { key: "edit.errors.invalid.id_taken_suggestion", params }
        : { key: "edit.errors.invalid.id_taken", params };
    case "invalid_text":
      return { key: "edit.errors.invalid.invalid_text", params };
    case "file_exists":
      return { key: "edit.errors.invalid.file_exists", params };
    case "invalid_id":
      return typeof params.suggestion === "string"
        ? { key: "edit.errors.invalid.invalid_id_suggestion", params }
        : { key: "edit.errors.invalid.invalid_id", params };
    case "name_required":
      return typeof params.step === "number"
        ? { key: "edit.errors.invalid.name_required_step", params: { number: params.step + 1 } }
        : { key: "edit.errors.invalid.name_required", params: {} };
    case "file_has_errors":
      return {
        key: "edit.errors.invalid.file_has_errors_path",
        params: { file: typeof params.file === "string" ? params.file : "" },
      };
    case "not_department_owned":
      return { key: "edit.errors.invalid.not_department_owned", params };
    case "depends_on_local":
      return { key: "edit.errors.invalid.depends_on_local", params };
    case "part_references":
      return { key: "edit.errors.invalid.part_references", params };
    case "duplicate_declaration":
      return { key: "edit.errors.invalid.duplicate_declaration", params };
    case "shadowed_reference":
      return { key: "edit.errors.invalid.shadowed_reference", params };
    case "archived_process":
      return { key: "edit.errors.invalid.archived_process", params };
    case "own_review_scale":
      return { key: "edit.errors.invalid.own_review_scale", params: {} };
    case "documents_unanswered":
      return { key: "edit.errors.invalid.documents_unanswered", params };
    case "unsupported_operation":
      return { key: "edit.errors.invalid.unsupported_operation", params: {} };
  }
}

/** A `planner_failed` row's refusal in the locale (`refusalMessage`), element keys as DSL paths. */
export function refusalText(issueParams: EditParams, ref: string, messages: Messages): string {
  const { key, params } = refusalMessage(issueParams, ref);
  const values: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(params)) values[name] = paramText(value);
  return messages.ui(key, values);
}

/** An `ImportError` as the web app's refusal reads it (`import.errors.*`). */
function importErrorText(error: ImportError, messages: Messages): string {
  const { details } = error;
  if (error.code === "payload_too_large") {
    return messages.ui("import.errors.tooLargeBytes", {
      max: Math.floor(DEFAULT_IMPORT_READ_LIMITS.maxBytes / (1024 * 1024)),
    });
  }
  if (!("reason" in details)) return error.message;
  if (details.reason === "no_known_headers" && details.sheet !== undefined) {
    return messages.ui("import.errors.no_known_headers_sheet", { sheet: details.sheet });
  }
  return messages.ui(`import.errors.${details.reason}`, {
    ...(details.sheet === undefined ? {} : { sheet: details.sheet }),
    ...(details.maxRows === undefined ? {} : { maxRows: details.maxRows }),
  });
}
