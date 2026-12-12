/**
 * A process's review status on the web (#402, ADR-0046), pure: who may set it here, its words,
 * its Standard colour, and the process list's status filter. The server decides (invariant 8):
 * this only hides what it would refuse.
 *
 * - **Who:** Experts and admins, and the KeyUsers of the process's department, on `main` or a
 *   scenario (a direct commit, never a proposal), in Key-User and Expert mode
 *   (`showsEditEntries`), never on an archived process. Viewers, the public demo's visitors and
 *   KeyUsers of another department see the chip without its menu.
 */
import { type Audience, hasRole, refKind, type UserRole } from "@c4visual/api-contract";
import {
  type CompanyModel,
  isArchivedProcess,
  isReviewStatus,
  type OrgKey,
  type Process,
  processReviewStatus,
  REVIEW_STATUSES,
  type ReviewStatus,
} from "@c4visual/model";
import { STANDARD_PROPERTY_COLOURS } from "@c4visual/views/export";
import type { TFunction } from "i18next";
import { showsEditEntries } from "../../preferences/audience";

export interface ReviewStatusAccessInput {
  readonly role: UserRole | null | undefined;
  /** The session's department scope (a KeyUser's departments, `org:<id>`). */
  readonly scope: readonly OrgKey[];
  readonly ref: string;
  readonly audience: Audience;
  readonly model: Pick<CompanyModel, "propertyScales">;
  readonly process: Process;
}

/** Whether the chip offers to set the status here (a direct commit, ADR-0046). */
export function mayReviewStatus(input: ReviewStatusAccessInput): boolean {
  if (!showsEditEntries(input.audience)) return false;
  const kind = refKind(input.ref);
  if (kind !== "main" && kind !== "scenario") return false;
  if (input.role === null || input.role === undefined || !hasRole(input.role, "keyuser"))
    return false;
  if (isArchivedProcess(input.model, input.process)) return false;
  return hasRole(input.role, "expert") || input.scope.includes(input.process.department);
}

/** A status in words: a built-in value's label, an own value as written, „ohne Status“. */
export function reviewStatusText(t: TFunction, status: string | null | undefined): string {
  if (status === null || status === undefined) return t("explore.reviewStatus.none");
  return isReviewStatus(status) ? t(`review_status.${status}`, { ns: "enums" }) : status;
}

/** Standard's palette colour of a status (ADR-0039 defaults); none for „ohne Status“ or own words. */
export function reviewStatusColour(status: string | null | undefined) {
  return status !== null && status !== undefined && isReviewStatus(status)
    ? STANDARD_PROPERTY_COLOURS.review_status[status]
    : undefined;
}

/** The process list's status filter: every status and „ohne Status“ (`none`). */
export const REVIEW_STATUS_FILTERS = [...REVIEW_STATUSES, "none"] as const;
export type ReviewStatusFilter = (typeof REVIEW_STATUS_FILTERS)[number];

export function isReviewStatusFilter(value: unknown): value is ReviewStatusFilter {
  return typeof value === "string" && (REVIEW_STATUS_FILTERS as readonly string[]).includes(value);
}

/**
 * Whether `process` passes the status filter: its built-in status equals `filter`; `none` a
 * process without one. An own value (a workspace's scale) passes no status but `undefined`.
 */
export function matchesReviewStatus(
  model: Pick<CompanyModel, "propertyScales">,
  process: Process,
  filter: ReviewStatusFilter | undefined,
): boolean {
  if (filter === undefined) return true;
  const status = processReviewStatus(model, process);
  return filter === "none" ? status === undefined : status === filter;
}

/** The status of a process if it is one of the four built-in ones. */
export function builtInReviewStatus(
  model: Pick<CompanyModel, "propertyScales">,
  process: Process,
): ReviewStatus | undefined {
  const status = processReviewStatus(model, process);
  return isReviewStatus(status) ? status : undefined;
}
