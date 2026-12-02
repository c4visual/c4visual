import {
  INTERVIEW_TEXT_MAX_LENGTH,
  isSafeWorkspacePath,
  parseElementKey,
  type WriteDepartmentText,
} from "@c4visual/model";
import { createC4visualServices } from "../../c4visual-module.js";
import { isSyntaxError, RESERVED_WORD_AS_ID } from "../../diagnostic.js";
import type { LinkedWorkspace } from "../../link.js";
import { parseSource } from "../../parse.js";
import { sourceFileArea } from "../../source-files.js";
import { editFailure, type PlanResult } from "../failure.js";
import { SourceText, sourceTextOf } from "../source-text.js";
import { createWorkspaceEdit } from "../text-edit.js";
import type { PlanHints } from "./index.js";

/** Own-department fallback only, with explicit trusted engine context (ADR-0022). */
export function planWriteDepartmentText(
  linked: Pick<LinkedWorkspace, "files">,
  operation: WriteDepartmentText,
  hints: PlanHints,
): PlanResult {
  const { path, mode, text } = operation;
  const context = hints.interview;
  const department = context === undefined ? undefined : parseElementKey(context.department);
  const area = sourceFileArea(path);
  if (
    context === undefined ||
    department?.namespace !== "org" ||
    department.segments.length !== 1 ||
    !path.isWellFormed() ||
    !isSafeWorkspacePath(path) ||
    !path.endsWith(".c4v") ||
    area.area !== "department" ||
    area.department !== department.segments[0]
  ) {
    return editFailure("not_department_owned", { file: path });
  }
  const existing = linked.files.find(({ file }) => file === path);
  if (existing?.diagnostics.some(({ code }) => isSyntaxError(code)))
    return editFailure("file_has_errors", { file: path });
  if (mode !== "create" && mode !== "append")
    return editFailure("invalid_text", {
      file: path,
      field: "mode",
      allowed: ["create", "append"],
    });
  if (
    mode === "create" &&
    (context.basePaths.has(path) || (existing !== undefined && !context.createdPaths.has(path)))
  )
    return editFailure("file_exists", { file: path });
  if (mode === "append" && existing === undefined) return editFailure("not_found", { file: path });
  if (
    !text.isWellFormed() ||
    text.trim() === "" ||
    text.length > INTERVIEW_TEXT_MAX_LENGTH ||
    /(?![\t\r\n])[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)
  )
    return editFailure("invalid_text", { file: path, limit: INTERVIEW_TEXT_MAX_LENGTH });
  const source = existing === undefined ? new SourceText("") : sourceTextOf(existing.ast);
  const addition =
    mode === "append" && source.text !== "" && !/[\r\n]$/.test(source.text)
      ? source.eol + text
      : text;
  const result = mode === "append" ? source.text + addition : text;
  // Syntax only: semantic/link errors remain diagnostics for the normal no-new-errors gate.
  const parsed = parseSource(createC4visualServices().C4visual, path, result);
  const syntax = parsed.diagnostics.find(({ code }) => isSyntaxError(code));
  if (syntax !== undefined)
    return editFailure("invalid_text", {
      file: path,
      // C4V-SYN-004 (a keyword as ID) has no `expected`: an ID was.
      expected: syntax.params.expected ?? (syntax.code === RESERVED_WORD_AS_ID ? "ID" : "DSL"),
      line: syntax.source.range.start.line + 1,
      character: syntax.source.range.start.character + 1,
      // C4V-SYN-003 at an umlaut in an id: the transliterated id (`stueckliste`).
      ...(typeof syntax.params.suggestion === "string"
        ? { suggestion: syntax.params.suggestion }
        : {}),
    });
  if (existing === undefined)
    return createWorkspaceEdit({ creates: [{ file: path, text: result }] });
  const start = mode === "append" ? source.text.length : 0;
  return createWorkspaceEdit({
    files: [
      {
        file: path,
        edits: [
          {
            range: source.rangeOf(start, source.text.length),
            newText: mode === "append" ? addition : text,
          },
        ],
      },
    ],
  });
}
