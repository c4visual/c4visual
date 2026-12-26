import type { McpMessage } from "./errors";

/** The path reasons of `invalid_changes` with a text of their own (`ui:mcp.errors.change.*`). */
const PATH_REASONS = {
  "unsafe-path": "change.unsafePath",
  "not-workspace-file": "change.notWorkspaceFile",
  "duplicate-path": "change.duplicatePath",
  "missing-delete": "change.missingDelete",
  "not-unicode": "change.notUnicode",
  "document-too-large": "change.documentTooLarge",
} as const;

/**
 * The text of a change set the one write path refused (ADR-0021): a `FileChangesProblem` of
 * `checkFileChanges` (`@c4visual/api-contract`) or the server's `invalid_changes` and
 * `payload_too_large` problems, by their `details` (never their English `message`). `undefined`
 * for an `invalid_changes` reason without a text here (the caller treats it as unexpected).
 */
export function changeProblemText(problem: {
  readonly code: string;
  readonly details?: unknown;
}): McpMessage | undefined {
  const details = (problem.details ?? {}) as Readonly<Record<string, unknown>>;
  if (problem.code === "payload_too_large") {
    if (details.limit === "maxBytes" && typeof details.maxBytes === "number") {
      return { key: "changeTooLarge.maxBytes", params: { maxBytes: details.maxBytes } };
    }
    if (details.limit === "maxFiles" && typeof details.maxFiles === "number") {
      return { key: "changeTooLarge.maxFiles", params: { maxFiles: details.maxFiles } };
    }
    return { key: "changeTooLarge.other" };
  }
  if (problem.code !== "invalid_changes") return undefined;
  const reason = details.reason;
  if (reason === "no-changes") return { key: "noChanges" };
  if (reason === "base-not-on-target") return { key: "refMoved" };
  if (typeof reason === "string" && Object.hasOwn(PATH_REASONS, reason)) {
    const path = typeof details.path === "string" ? details.path : "";
    return { key: PATH_REASONS[reason as keyof typeof PATH_REASONS], params: { path } };
  }
  return undefined;
}
