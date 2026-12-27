/**
 * How the user may change documents at a ref: a department's as every guided form (`editPanelAccess`), those of the
 * catalog as an Expert or admin (ADR-0049 §4). It only decides what the pages offer; the server decides (invariant 8).
 */
import { type Audience, hasRole, type Session } from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { useCallback } from "react";
import { useSession } from "../../lib/api";
import { showsEditEntries } from "../../preferences/audience";
import { useAudience } from "../../preferences/audience-provider";
import { editPanelAccess } from "../edit/panel-access";
import { type EditSubmitModes, editSubmitModes } from "../edit/submit";
import { useProposalAuthor } from "../process-edit/proposal-author";

export interface DocumentAccess {
  /** The submit modes for the documents of a department or the catalog; `undefined`: none may be changed here. */
  readonly access: (place: OrgKey | "catalog") => EditSubmitModes | undefined;
  /** Whose proposal this is, is still being asked. */
  readonly pending: boolean;
}

/**
 * `held`: a page that keeps its work passes the session it holds and follows the role in every mode; else the entries
 * show in the modes that edit.
 */
export function useDocumentAccess(
  currentRef: string,
  held?: { readonly session: Session | undefined },
): DocumentAccess {
  const current = useSession().data;
  const mode = useAudience().audience;
  const session = held === undefined ? current : held.session;
  const audience: Audience = held === undefined ? mode : "expert";
  const { author, interview, pending } = useProposalAuthor(session, currentRef);
  const access = useCallback(
    (place: OrgKey | "catalog") => {
      if (interview) return undefined;
      const role = session?.role;
      if (place === "catalog") {
        const expert = role != null && hasRole(role, "expert");
        return expert && showsEditEntries(audience) ? editSubmitModes(role, currentRef) : undefined;
      }
      return editPanelAccess({
        role,
        scope: session?.departments ?? [],
        department: place,
        ref: currentRef,
        audience,
        ownProposal: author !== undefined && author === session?.user.id,
      });
    },
    [interview, author, session, currentRef, audience],
  );
  return { access, pending };
}
