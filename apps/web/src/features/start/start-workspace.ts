/**
 * "Eigenes Unternehmen anlegen": the rules of
 * the empty landscape's second action, without React. The action commits the scaffold of
 * `packages/engine` (`scaffoldFiles`, what `c4visual init` writes) as the first commit of `main`
 * through the editor's save route (`commitChanges`, `expectedParent: null`, origin `editor`,
 * ADR-0021): no new route and no new origin. The server decides (invariant 8): Experts and
 * admins, and a `main` that has a commit meanwhile is `ref_changed`.
 */
import {
  EDIT_LIMITS,
  type RefInfo,
  ROUTES,
  roleAllows,
  type UserRole,
} from "@c4visual/api-contract";
import { ApiRequestError } from "../../lib/api";
import { DEFAULT_REF } from "../../lib/refs";

/**
 * True when the empty landscape offers "Eigenes Unternehmen anlegen": an Expert or admin (the
 * role of `commitChanges`) while the ref list is known and holds no `main` (a `main` without a
 * commit is no ref). In every mode, as the demo load beside it. Only hides the action; the
 * server enforces the role and refuses a `main` that has a commit (`ref_changed`).
 */
export function offersOwnStart(
  role: UserRole | null | undefined,
  refs: readonly RefInfo[] | undefined,
): boolean {
  return (
    roleAllows(ROUTES.commitChanges.role, role) &&
    refs !== undefined &&
    !refs.some((ref) => ref.name === DEFAULT_REF)
  );
}

/** Why the typed company name cannot be used yet, as the name field says it. */
export type CompanyNameProblem = "empty" | "tooLong";

// biome-ignore lint/suspicious/noControlCharactersInRegex: line breaks and tabs become spaces
const WHITESPACE = /[\s\u0000-\u001f\u007f]+/gu;

/** The name as the scaffold writes it: one line, spaces collapsed, trimmed. */
export function companyName(typed: string): string {
  return typed.replace(WHITESPACE, " ").trim();
}

/** The name field's error: nothing typed, or longer than a display name may be. */
export function companyNameProblem(typed: string): CompanyNameProblem | undefined {
  const name = companyName(typed);
  if (name === "") return "empty";
  if (name.length > EDIT_LIMITS.name) return "tooLong";
  return undefined;
}

/** The i18n key of the dialog's error note for a failed start. */
export type StartProblemKey =
  | "explore.start.errors.started"
  | "explore.start.errors.forbidden"
  | "explore.start.errors.unknown"
  | "explore.start.errors.failed";

/**
 * The error note of a failed start: `main` got a commit meanwhile (`ref_changed`: someone loaded
 * the demo, imported or saved first), a missing role, or else `failed` (nothing was written: the
 * commit is one compare-and-swap).
 */
export function startProblem(error: unknown): StartProblemKey {
  if (!(error instanceof ApiRequestError)) return "explore.start.errors.failed";
  if (error.code === "ref_changed") return "explore.start.errors.started";
  if (error.code === "forbidden") return "explore.start.errors.forbidden";
  if (error.code === "outcome_unknown") return "explore.start.errors.unknown";
  return "explore.start.errors.failed";
}
