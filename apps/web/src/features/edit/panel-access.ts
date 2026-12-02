/**
 * Who sees the edit panel "Änderung vorschlagen" of Mein Bereich and where (docs/design/README.md
 * "Editing in Mein Bereich", Who and where), pure: Key-Users of the shown department, Experts and
 * admins, on `main` and `scenario/*`, and on a proposal ref (the author's "Vorschlag ändern" adds
 * to the proposal; a Key-User only on their own), in Key-User and Expert mode. The
 * buttons follow the role (`editSubmitModes`). A presentation rule: the server decides
 * (invariant 8).
 */
import { type Audience, hasRole, refKind, type UserRole } from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { showsEditEntries } from "../../preferences/audience";
import { type EditSubmitModes, editSubmitModes } from "./submit";

export interface EditPanelAccessInput {
  readonly role: UserRole | null | undefined;
  /** The session's department scope (a Key-User's departments). */
  readonly scope: readonly OrgKey[];
  /** The department the page shows. */
  readonly department: OrgKey;
  readonly ref: string;
  readonly audience: Audience;
  /**
   * On a proposal ref: the session user created the open proposal there (`useProposalAuthor`).
   * Below the role `expert` only the author adds to a proposal (ADR-0023).
   */
  readonly ownProposal?: boolean;
}

/**
 * The footer's submit modes when the panel shows, else `undefined`: never in Management mode, on
 * a snapshot or a commit id, for a viewer, for a Key-User of another department, or for a
 * Key-User on a proposal ref that is not their own open proposal.
 */
export function editPanelAccess(input: EditPanelAccessInput): EditSubmitModes | undefined {
  if (!showsEditEntries(input.audience)) return undefined;
  const kind = refKind(input.ref);
  if (kind !== "main" && kind !== "scenario" && kind !== "proposal") return undefined;
  const modes = editSubmitModes(input.role, input.ref);
  if (modes === undefined) return undefined;
  const expert = input.role !== null && input.role !== undefined && hasRole(input.role, "expert");
  if (!expert && !input.scope.includes(input.department)) return undefined;
  if (kind === "proposal" && !expert && input.ownProposal !== true) return undefined;
  return modes;
}
