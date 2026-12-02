import {
  ProposalDescription,
  ProposalRef,
  ProposalTitle,
  type ProposeUploadRequest,
  ROUTES,
  roleAllows,
  type UploadPreview,
  type UserRole,
  WritableRef,
} from "@c4visual/api-contract";

/**
 * What the upload dialog sends at a ref (ADR-0021, ADR-0023):
 * - `branch` (`main`, `scenario/*`): a new proposal against it ("Vorschlag senden"); with `commit`
 *   (Experts and admins: `commitUpload`) also "Übernehmen", and the proposal becomes the secondary
 *   "Als Vorschlag senden".
 * - `proposal` (`proposal/*`): one more commit of that open proposal ("Zum Vorschlag
 *   hinzufügen"); its title and description stay.
 */
export type UploadMode =
  | { readonly kind: "branch"; readonly commit: boolean }
  | { readonly kind: "proposal" };

/**
 * The upload mode at `ref` for `role`, or `undefined` when the UI offers no upload there: the
 * role may stage (`stageUpload`: keyuser and up) and the ref takes uploads (`main`, `scenario/*`,
 * `proposal/*`; not snapshots or commit ids). On a proposal ref ADR-0023 lets a keyuser add
 * commits only to their own proposals: below `expert` the upload is offered only when
 * `ownProposal` (the session user wrote the open proposal there and it is no interview proposal,
 * `useProposalAuthor`, as the process editor's `processEditAccess` decides). Someone else's
 * proposal takes none, and neither does an interview proposal, the user's own included: Experts
 * amend it, its creator reads and comments only (ADR-0017). Experts and admins
 * upload onto every open proposal. Only hides actions; the server decides the role, the
 * department scope and, on a proposal ref, whether the caller is its author or a reviewer
 * (invariant 8).
 */
export function uploadMode(
  role: UserRole | null | undefined,
  ref: string,
  ownProposal = false,
): UploadMode | undefined {
  if (!roleAllows(ROUTES.stageUpload.role, role)) return undefined;
  if (WritableRef.safeParse(ref).success) {
    return { kind: "branch", commit: roleAllows(ROUTES.commitUpload.role, role) };
  }
  if (ProposalRef.safeParse(ref).success && roleAllows(ROUTES.proposeUpload.role, role)) {
    if (!ownProposal && !roleAllows("expert", role)) return undefined;
    return { kind: "proposal" };
  }
  return undefined;
}

/** The proposal fields of the preview step: "Titel des Vorschlags", "Beschreibung (optional)". */
export interface ProposalFields {
  readonly title: string;
  readonly description: string;
  /** The commit message ("Beschreibung der Änderung"), where the dialog shows it. */
  readonly message: string;
}

/** The title is one the server takes (`ProposalTitle`: 1 to 120 characters after trimming). */
export function isProposalTitle(title: string): boolean {
  return ProposalTitle.safeParse(title).success;
}

/**
 * True if the preview can go out as a proposal (or a commit of one): the gate passes and the
 * upload changes something (`canCommit`), and the branch has a commit to propose on (the first
 * upload into an empty `main` is an Expert commit, `ref_not_found` otherwise).
 */
export function canProposeUpload(
  preview: Pick<UploadPreview, "canCommit" | "baseCommit">,
): boolean {
  return preview.canCommit && preview.baseCommit !== null;
}

/**
 * The body of `proposeUpload`: onto a branch the title (trimmed), the description (left out when
 * empty) and the message (left out when empty, so the server writes its default); onto a proposal
 * ref only the message, since the proposal keeps its title and description (`bad_request`
 * otherwise).
 */
export function proposeUploadRequest(
  mode: UploadMode,
  fields: ProposalFields,
): ProposeUploadRequest {
  const message = fields.message.trim();
  const withMessage = message === "" ? {} : { message };
  if (mode.kind === "proposal") return withMessage;
  const description = fields.description.trim();
  return {
    title: ProposalTitle.parse(fields.title),
    ...(description === "" ? {} : { description: ProposalDescription.parse(description) }),
    ...withMessage,
  };
}
