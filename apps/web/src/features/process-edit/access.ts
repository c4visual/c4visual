import { EditableRef, hasRole, ProposalRef, type Session } from "@c4visual/api-contract";
import type { Process } from "@c4visual/model";
import { fixedRefReason } from "../../lib/refs";

/**
 * Why the process editor opens read-only: the role (viewers, and keyusers of another department),
 * someone else's proposal (a keyuser adds commits only to their own, ADR-0023), an interview
 * proposal (Experts amend it, ADR-0017) or the ref (a snapshot or a commit id is a
 * fixed state). The role comes first: switching the ref would not help.
 */
export type ProcessReadOnlyReason =
  | "viewer"
  | "department"
  | "proposal"
  | "interview"
  | "snapshot"
  | "commit"
  | "demo";

export type ProcessEditAccess =
  | { readonly writable: true }
  | { readonly writable: false; readonly reason: ProcessReadOnlyReason };

/** What {@link processEditAccess} reads of a process: where it is declared and drawn. */
export type EditedProcess = Pick<Process, "department" | "provenance" | "bpmnFile">;

/** The files a process edit writes: the declaring `.c4v` (its step links) and its `.bpmn`. */
export function processEditPaths(process: EditedProcess): string[] {
  const paths = [process.provenance.file];
  if (process.bpmnFile !== undefined) paths.push(process.bpmnFile);
  return paths;
}

/**
 * Whether a keyuser with the department scopes `departments` (org keys, as `Session.departments`)
 * may change `path`: only files under `departments/<id>/` of their own departments, matched by
 * whole path segment (`departments/einkauf_alt/` is not `einkauf`). The client mirror of the
 * server's path rule (`authorizeChange`, ADR-0008, ADR-0021).
 */
export function keyuserMayChange(departments: readonly string[], path: string): boolean {
  return departments.some((department) => {
    if (!department.startsWith("org:")) return false;
    return path.startsWith(`departments/${department.slice("org:".length)}/`);
  });
}

/**
 * What the process editor allows for `process` at `ref` (ProcessEdit designs): experts and admins
 * edit every process, keyusers the processes whose files all lie in their own departments'
 * folders; viewers, users without a role (interview invitees) and keyusers of other departments
 * read. Edits go to `main`, `scenario/*` and open proposals (`EditableRef`: a closed proposal's
 * branch is gone, ADR-0023); a snapshot or a commit id reads. On `proposal/<n>` ADR-0023 lets a
 * keyuser add commits only to their own proposals: `proposalAuthor` is the user id of the open
 * proposal's author at `ref` (`useProposalAuthor`), and a keyuser who is not that author (or
 * whose author is not known: `null` or left out) reads, reason `proposal`. An interview proposal
 * (`interviewProposal`, `useProposalAuthor`), the keyuser's own or someone else's, has no keyuser
 * who adds to it (ADR-0017): it reads, reason `interview`. This only shapes the
 * UI: the journey shows its entry only when writable, and the server decides (invariant 8).
 */
export function processEditAccess(
  session: (Pick<Session, "role" | "departments"> & Partial<Pick<Session, "user">>) | undefined,
  ref: string,
  process: EditedProcess,
  proposalAuthor?: string | null,
  interviewProposal = false,
): ProcessEditAccess {
  const role = session?.role;
  if (role === null || role === undefined || !hasRole(role, "keyuser")) {
    return { writable: false, reason: "viewer" };
  }
  const expert = hasRole(role, "expert");
  if (
    !expert &&
    !processEditPaths(process).every((path) => keyuserMayChange(session?.departments ?? [], path))
  ) {
    return { writable: false, reason: "department" };
  }
  if (!EditableRef.safeParse(ref).success) {
    return { writable: false, reason: fixedRefReason(ref) };
  }
  if (!expert && ProposalRef.safeParse(ref).success) {
    if (interviewProposal) return { writable: false, reason: "interview" };
    if (
      proposalAuthor === undefined ||
      proposalAuthor === null ||
      proposalAuthor !== session?.user?.id
    ) {
      return { writable: false, reason: "proposal" };
    }
  }
  return { writable: true };
}
