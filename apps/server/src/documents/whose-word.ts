import { type ProposalApproval, refKind } from "@c4visual/api-contract";
import type { ModelDocument, OrgKey } from "@c4visual/model";
import { hasRole, type Role } from "../auth/roles.ts";
import type { AuditActor } from "../write/audit.ts";

// Whose word approves a text (ADR-0049 §7): the one place that says it. The record of a write (`approvals.ts`), „Gilt weiterhin“
// (`confirmations.ts`) and what a proposal says beforehand about its merge ask here.

/** `main` and the scenarios: a text that reaches one of them has been let in by somebody. */
export function isApprovingRef(ref: string): boolean {
  const kind = refKind(ref);
  return kind === "main" || kind === "scenario";
}

export interface Speaker {
  readonly role: Role | null;
  /** Ids of the departments they are a KeyUser of. */
  readonly departments: readonly string[];
  /** Whether what they did can be anybody's word at all: {@link givesWord}, and what the caller knows besides. */
  readonly counts: boolean;
}

/**
 * Whether a text of `document`'s owner reads „Freigegeben“ when this person lets it in or confirms it: a KeyUser of the owning
 * department, for a document of the catalog an Expert. Otherwise it is taken over at most.
 */
export function speaksForOwner(
  { role, departments, counts }: Speaker,
  { department }: Pick<ModelDocument, "department">,
): boolean {
  if (!counts) return false;
  return department === undefined
    ? role !== null && hasRole(role, "expert")
    : departments.includes(department.slice("org:".length));
}

/**
 * Whether an act over this channel can be a person's word: from a login session, or by a git push, which is marked as one. Never
 * with an API token over REST, where a script or an AI may act in the person's name (ADR-0049, update 2026-12-27).
 */
export function givesWord({
  tokenId,
  transport,
}: Pick<AuditActor, "tokenId" | "transport">): boolean {
  return transport === "git" || (transport === "rest" && tokenId === null);
}

/** Whose texts a merge by this person records as „Freigegeben“, for the clients; those of all others as „Übernommen“. */
export function approvesOf(speaker: Speaker): NonNullable<ProposalApproval["approves"]> {
  return {
    departments: speaker.departments
      .map((id) => `org:${id}` as OrgKey)
      .filter((department) => speaksForOwner(speaker, { department })),
    catalog: speaksForOwner(speaker, {}),
  };
}
