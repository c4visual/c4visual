import { ROUTES, roleAllows, type UserRole } from "@c4visual/api-contract";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useSession } from "../../lib/api";
import { showsEditEntries } from "../../preferences/audience";
import { useAudience } from "../../preferences/audience-provider";
import { useProposalAuthor } from "../process-edit/proposal-author";
import { useMissingNonMainRef } from "../views/compiled";
import { uploadMode } from "./propose";
import { UploadDialog } from "./upload-dialog";

/**
 * True if the role may upload at `ref` (`uploadMode`): KeyUsers and up on `main` and
 * `scenario/*`; on `proposal/*` Experts and admins, and a KeyUser on their own ordinary proposal
 * (`ownProposal`, ADR-0023); not snapshots or commit ids. The UI offers the upload only where the
 * mode shows edit entries as well (`showsEditEntries`: not in Management mode). Only
 * hides the action; the server enforces the role and the department scope (invariant 8).
 */
export function canUpload(
  role: UserRole | null | undefined,
  ref: string,
  ownProposal = false,
): boolean {
  return uploadMode(role, ref, ownProposal) !== undefined;
}

interface UploadContextValue {
  /** The upload is offered: `canUpload` at the current ref, and the mode shows edit entries. */
  readonly available: boolean;
  /**
   * The role may upload here (`canUpload`), but the mode hides the upload: Management mode.
   * Empty states then name the switch to Key-User or Expert mode.
   */
  readonly hiddenByMode: boolean;
  /** Opens the upload dialog; does nothing when the upload is not available. */
  readonly open: () => void;
}

const UploadContext = createContext<UploadContextValue>({
  available: false,
  hiddenByMode: false,
  open: () => {},
});

/**
 * Holds the upload dialog of the current ref, so the page header and the command palette open the
 * same dialog. Rendered by the `/r/$ref` layout around the shell.
 */
export function UploadProvider(props: {
  readonly currentRef: string;
  readonly children: ReactNode;
}) {
  const session = useSession();
  const { audience } = useAudience();
  // Upload is an edit entry: Management mode hides it like the others, whatever the role,
  // and no dialog is mounted.
  const role = session.data?.role;
  // On a proposal ref a keyuser adds files only to their own ordinary proposal (ADR-0023), not to
  // someone else's nor to an interview proposal (ADR-0017), as in the process editor.
  // The refusal texts stay for the server's answer to a stale list: an interview proposal's
  // names IT only.
  const proposal = useProposalAuthor(session.data, props.currentRef);
  const userId = session.data?.user.id;
  const ownProposal =
    proposal.author !== undefined && proposal.author !== null && proposal.author === userId;
  const allowed = uploadMode(role, props.currentRef, ownProposal);
  const mode = showsEditEntries(audience) ? allowed : undefined;
  const missing = useMissingNonMainRef(props.currentRef);
  const available = mode !== undefined && !missing;
  const hiddenByMode = allowed !== undefined && mode === undefined;
  // KeyUsers propose within their departments: the folder suggestions offer only those.
  const scope = roleAllows(ROUTES.commitUpload.role, role) ? undefined : session.data?.departments;
  const [open, setOpen] = useState(false);
  const value = useMemo(
    () => ({ available, hiddenByMode, open: () => setOpen(available) }),
    [available, hiddenByMode],
  );
  return (
    <UploadContext value={value}>
      {props.children}
      {mode !== undefined && (
        <UploadDialog
          open={open}
          onOpenChange={setOpen}
          currentRef={props.currentRef}
          mode={mode}
          scope={scope}
          interviewProposal={proposal.interview}
        />
      )}
    </UploadContext>
  );
}

export function useUpload(): UploadContextValue {
  return useContext(UploadContext);
}

/**
 * The page action "Hochladen" (primary; secondary where the design draws it so, as on "Prüfung");
 * renders nothing when the upload is not available.
 */
export function UploadButton({
  variant = "primary",
}: {
  readonly variant?: "primary" | "secondary";
} = {}) {
  const { t } = useTranslation();
  const { available, open } = useUpload();
  if (!available) return null;
  return (
    <Button variant={variant} onClick={open}>
      {t("review.upload.action")}
    </Button>
  );
}
