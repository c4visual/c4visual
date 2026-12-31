/**
 * "Beispielunternehmen laden": the rules of the empty
 * landscape's action, without React. The server decides (`POST /api/v1/admin/demo`): admins
 * only, refused once any ref exists or a push mirror is configured.
 */
import {
  DemoRefusedDetails,
  type RefInfo,
  ROUTES,
  roleAllows,
  type UserRole,
} from "@c4visual/api-contract";
import { ApiRequestError, isOutcomeUnknown } from "../../lib/api";

/**
 * True when the empty landscape offers the demo load: an admin (`loadDemo`'s route role) while the
 * ref list is known and empty ("while the repository has no refs"). Others see the empty
 * landscape's text unchanged. Only hides the action; the server enforces the role and refuses a
 * repository that is not empty or has a mirror (invariant 8).
 */
export function offersDemo(
  role: UserRole | null | undefined,
  refs: readonly RefInfo[] | undefined,
): boolean {
  return roleAllows(ROUTES.loadDemo.role, role) && refs !== undefined && refs.length === 0;
}

const REFUSED = {
  "mirror-configured": "mirrorConfigured",
  "not-empty": "notEmpty",
  language: "language",
} as const;

/** The i18n key of the dialog's error note for a failed load. */
export type DemoProblemKey =
  | "explore.demo.errors.notEmpty"
  | "explore.demo.errors.mirrorConfigured"
  | "explore.demo.errors.language"
  | "explore.demo.errors.forbidden"
  | "explore.demo.errors.picturesFull"
  | "shell.unknown.page"
  | "explore.demo.errors.failed";

/**
 * The error note of a failed load: the two refusals (`conflict` with `DemoRefusedDetails`, before
 * anything is written), a missing role, a full picture store (also before), or else `failed`: a
 * concurrent write stopped a step (`ref_changed`, `ref_not_found`) and the steps before it stay, or
 * the server did not answer.
 * `compile_errors`, `invalid_upload` and `payload_too_large` come before any write and
 * also map to `failed`, which holds there because nothing was loaded.
 */
export function demoProblem(error: unknown): DemoProblemKey {
  if (!(error instanceof ApiRequestError)) return "explore.demo.errors.failed";
  if (isOutcomeUnknown(error)) return "shell.unknown.page";
  if (error.code === "forbidden") return "explore.demo.errors.forbidden";
  if (error.code === "picture_store_full") return "explore.demo.errors.picturesFull";
  if (error.code === "conflict") {
    const details = DemoRefusedDetails.safeParse(error.details);
    if (details.success) {
      return `explore.demo.errors.${REFUSED[details.data.reason]}`;
    }
  }
  return "explore.demo.errors.failed";
}

/**
 * True when the failed load may have written something (a concurrent write stopped a step after
 * earlier steps landed, or no answer came): the views and the ref list are read again. A refusal
 * and a missing role write nothing; `compile_errors`, `invalid_upload` and `payload_too_large`
 * write nothing either, but are read again too, which costs little.
 */
export function demoMayHaveWritten(error: unknown): boolean {
  const key = demoProblem(error);
  return key === "explore.demo.errors.failed" || key === "shell.unknown.page";
}
