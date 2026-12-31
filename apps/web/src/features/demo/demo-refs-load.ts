/**
 * "Beispielunternehmen daneben laden" (ADR-0035): the rules of the ref switcher's action
 * that loads the demo company beside real data, without React. The server decides
 * (`POST /api/v1/admin/demo-refs`): admins only, refused once a demo ref exists.
 */
import {
  DemoRefsRefusedDetails,
  type RefInfo,
  ROUTES,
  roleAllows,
  type UserRole,
} from "@c4visual/api-contract";
import { ApiRequestError, isOutcomeUnknown } from "../../lib/api";

/**
 * True when the ref switcher offers the demo beside real data: an admin (`loadDemoRefs`' route
 * role) while the ref list is known, not empty (an empty install has "Beispielunternehmen laden"
 * in its empty landscape) and holds no demo ref. Only hides the action; the server enforces the
 * role and refuses a second load (invariant 8).
 */
export function offersDemoRefs(
  role: UserRole | null | undefined,
  refs: readonly RefInfo[] | undefined,
): boolean {
  return (
    roleAllows(ROUTES.loadDemoRefs.role, role) &&
    refs !== undefined &&
    refs.length > 0 &&
    !refs.some((ref) => ref.kind === "demo")
  );
}

/** The i18n key of the dialog's error note for a failed load. */
export type DemoRefsProblemKey =
  | "explore.demo.beside.errors.present"
  | "explore.demo.beside.errors.empty"
  | "explore.demo.beside.errors.forbidden"
  | "explore.demo.errors.picturesFull"
  | "explore.demo.errors.language"
  | "shell.unknown.page"
  | "explore.demo.beside.errors.failed";

/**
 * The error note of a failed load: the refusal (`conflict` with `DemoRefsRefusedDetails`: the demo
 * is present, or the repository is empty), a missing role, a full picture store, or else `failed`.
 * No failure writes a ref: they come in one transaction.
 */
export function demoRefsProblem(error: unknown): DemoRefsProblemKey {
  if (!(error instanceof ApiRequestError)) return "explore.demo.beside.errors.failed";
  if (isOutcomeUnknown(error)) return "shell.unknown.page";
  if (error.code === "forbidden") return "explore.demo.beside.errors.forbidden";
  if (error.code === "picture_store_full") return "explore.demo.errors.picturesFull";
  if (error.code === "conflict") {
    const details = DemoRefsRefusedDetails.safeParse(error.details);
    if (details.success) {
      if (details.data.reason === "language") return "explore.demo.errors.language";
      return details.data.reason === "empty"
        ? "explore.demo.beside.errors.empty"
        : "explore.demo.beside.errors.present";
    }
  }
  return "explore.demo.beside.errors.failed";
}

/** The ref the dialog opens once the demo is loaded: the demo's as-is state. */
export const DEMO_MAIN = "demo/main";
