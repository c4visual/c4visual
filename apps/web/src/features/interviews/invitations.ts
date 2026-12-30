import {
  type Audience,
  InterviewDocumentRefusal,
  type InterviewInvitation,
  InterviewProcessRefusal,
  OPEN_INTERVIEW_STATUSES,
  PendingInvitationConflict,
  ROUTES,
  roleAllows,
  type Session,
} from "@c4visual/api-contract";
import { ApiRequestError, isOutcomeUnknown } from "../../lib/api";
import { showsEditEntries } from "../../preferences/audience";

export const canManageInvitations = (session: Session | undefined): boolean =>
  roleAllows(ROUTES.createInterviewInvitation.role, session?.role);
export function canStartInterview(
  session: Session | undefined,
  department: string,
  ref: string,
  audience: Audience,
): boolean {
  return (
    session?.aiAvailable === true &&
    ref === "main" &&
    showsEditEntries(audience) &&
    roleAllows(ROUTES.startOwnInterview.role, session.role) &&
    session.departments.includes(department as `org:${string}`)
  );
}
const OPEN_STATUSES: ReadonlySet<InterviewInvitation["status"]> = new Set(OPEN_INTERVIEW_STATUSES);
/**
 * What an expiry cell shows, in the invitation table and in My Interviews. An invited row shows
 * its invitation's date. A begun open interview is ended by the installation's deadlines instead
 * (ADR-0017). An ended one (submitted, cancelled, expired, abandoned) has no running
 * deadline, whatever activity it recorded; its status chip says how it ended.
 */
export type InterviewExpiry = "date" | "installationPolicy" | "notApplicable";
export const interviewExpiry = (row: InterviewInvitation): InterviewExpiry =>
  !OPEN_STATUSES.has(row.status)
    ? "notApplicable"
    : row.status === "invited"
      ? "date"
      : "installationPolicy";
/**
 * The one action an own interview offers, by its state, wherever it is listed (Mein Bereich, My
 * Interviews): not begun → „Interview beginnen“, begun and open → „Interview fortsetzen“, sent with
 * a readable proposal → „Vorschlag ansehen“, else (ended) → „Ansehen“.
 */
export type InterviewNextStep = "begin" | "resume" | "viewProposal" | "view";
export function interviewNextStep(
  row: Pick<InterviewInvitation, "status" | "proposal">,
): InterviewNextStep {
  if (row.status === "invited") return "begin";
  if (OPEN_STATUSES.has(row.status)) return "resume";
  return row.status === "submitted" && row.proposal?.canRead === true ? "viewProposal" : "view";
}
export const canCancelInvitation = (row: InterviewInvitation): boolean =>
  ["invited", "active", "paused", "confirmed"].includes(row.status);
/**
 * Open and unexpired, so it can still be revoked. The server materializes expiry when it lists;
 * an unstarted invitation past its date is no longer counted before the next read either.
 */
export const isRevocableInvitation = (row: InterviewInvitation, now = Date.now()): boolean =>
  canCancelInvitation(row) && (row.status !== "invited" || Date.parse(row.expiresAt) > now);
export interface KnownAccount {
  readonly id: string;
  readonly displayName: string | null;
  /** The sign-in email or local user name (`InterviewKnownUsersResponse`); never the id. */
  readonly login?: string | null;
}
/**
 * A known account in words: its name, else its login, else `unnamed`. With `disambiguate` (the
 * picker) the login follows the name ("Markus Becker · m.becker@example.com"). The account id stays
 * internal: it is never shown, not even for an unnamed account.
 */
export function knownAccountLabel(
  user: KnownAccount,
  unnamed: string,
  disambiguate = false,
): string {
  const name = user.displayName?.trim();
  const login = user.login?.trim();
  if (!name) return login || unnamed;
  // A login that only repeats the name ("admin · admin") tells nothing apart.
  return disambiguate && login && login.toLowerCase() !== name.toLowerCase()
    ? `${name} · ${login}`
    : name;
}
/**
 * The picker's labels by account id: `knownAccountLabel` with the login, and where two accounts
 * still read the same (namesakes without a login), a running number in list order: "(2)", "(3)".
 */
export function knownAccountLabels(
  users: readonly KnownAccount[],
  unnamed: string,
): ReadonlyMap<string, string> {
  const seen = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const user of users) {
    const label = knownAccountLabel(user, unnamed, true);
    const count = (seen.get(label) ?? 0) + 1;
    seen.set(label, count);
    labels.set(user.id, count === 1 ? label : `${label} (${count})`);
  }
  return labels;
}
export function invitationProblem(error: unknown) {
  // Never kept by the server (#979): the answer names the invited person. So nobody can be asked.
  if (isOutcomeUnknown(error)) return "interview.invitations.error.unknown" as const;
  if (error instanceof ApiRequestError) {
    if (error.code === "conflict") return "interview.invitations.error.conflict" as const;
    if (error.code === "not_found") return "interview.invitations.error.notFound" as const;
    if (error.code === "forbidden") return "interview.invitations.error.forbidden" as const;
    if (error.code === "service_unavailable")
      return "interview.invitations.error.unavailable" as const;
    if (error.code === "bad_request") return "interview.invitations.error.invalid" as const;
  }
  return "interview.invitations.error.failed" as const;
}
/**
 * Why a pending invitation was refused with 409 (ADR-0017, update 2026-12-10): the address
 * belongs to a known account (`userId`: choose it instead), or one already waits for the address
 * and department. `null` for any other error.
 */
export function pendingConflictOf(
  error: unknown,
): { readonly reason: PendingInvitationConflict; readonly userId: string | null } | null {
  if (!(error instanceof ApiRequestError) || error.code !== "conflict") return null;
  const details = (error.details ?? {}) as { reason?: unknown; userId?: unknown };
  const reason = PendingInvitationConflict.safeParse(details.reason);
  if (!reason.success) return null;
  return {
    reason: reason.data,
    userId: typeof details.userId === "string" ? details.userId : null,
  };
}
/**
 * Why the invitation's process was refused (404 with `details.reason`, ADR-0017, 2026-12-12):
 * not a process of the department on main, or archived. `null` for any other error.
 */
export function processRefusalOf(error: unknown): InterviewProcessRefusal | null {
  if (!(error instanceof ApiRequestError) || error.code !== "not_found") return null;
  const reason = InterviewProcessRefusal.safeParse(
    (error.details as { reason?: unknown } | null | undefined)?.reason,
  );
  return reason.success ? reason.data : null;
}
/** Why the invitation's documents were refused (`INTERVIEW_DOCUMENT_REFUSALS`, #579); `null` for any other error. */
export function documentRefusalOf(error: unknown): InterviewDocumentRefusal | null {
  if (!(error instanceof ApiRequestError)) return null;
  const reason = InterviewDocumentRefusal.safeParse(
    (error.details as { reason?: unknown } | null | undefined)?.reason,
  );
  return reason.success ? reason.data : null;
}
/** The link an invitee opens: My Interviews on this installation. */
export const myInterviewsLink = (origin: string): string => `${origin}/interviews`;
