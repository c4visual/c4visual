/**
 * Proposals about documents without React (#570, ADR-0051): which documents one changes, who approves it, and whether taking it
 * over reads „Freigeben“ or „Übernehmen“ for the viewer. This only shapes the UI; the server decides (invariant 8), and it
 * says beforehand whose texts it will record as approved (`approval.approves`, ADR-0049 §7).
 */
import {
  type Audience,
  hasRole,
  type ProposalApproval,
  type ProposalDetail,
  type ProposalReview,
  type UserRole,
} from "@c4visual/api-contract";
import {
  type ChangedElement,
  type CompanyModel,
  type DiffEntry,
  type DocumentKey,
  elementsOfKind,
  isElementKey,
  type ModelDiff,
  type OrgKey,
} from "@c4visual/model";
import { showsEditEntries } from "../../preferences/audience";
import { mergeCommit } from "./proposal-review";

/** Who looks at the proposal. `departments`: those the person is a KeyUser of, also an Expert who is one. */
export interface ApprovalViewer {
  readonly role: UserRole | null | undefined;
  readonly departments: readonly OrgKey[];
  readonly audience: Audience;
}

export type DocumentChange =
  | { readonly change: "added" | "removed"; readonly entry: DiffEntry }
  | { readonly change: "changed"; readonly entry: ChangedElement };

/** The documents the diff names: new ones, changed ones, removed ones. */
export function documentChanges(
  diff: Pick<ModelDiff, "added" | "changed" | "removed">,
): DocumentChange[] {
  const isDocument = ({ kind }: DiffEntry) => kind === "document";
  return [
    ...diff.added.filter(isDocument).map((entry) => ({ change: "added" as const, entry })),
    ...diff.changed.filter(isDocument).map((entry) => ({ change: "changed" as const, entry })),
    ...diff.removed.filter(isDocument).map((entry) => ({ change: "removed" as const, entry })),
  ];
}

/** The diff without its documents: what „Änderungen am Modell“ still shows. */
export function withoutDocuments(diff: ModelDiff): ModelDiff {
  const isOther = ({ kind }: DiffEntry) => kind !== "document";
  return {
    ...diff,
    added: diff.added.filter(isOther),
    changed: diff.changed.filter(isOther),
    removed: diff.removed.filter(isOther),
  };
}

/** Whether the diff names nothing but documents (and at least one). */
export function changesOnlyDocuments(diff: ModelDiff): boolean {
  const all = [...diff.added, ...diff.changed, ...diff.removed];
  return (
    all.length > 0 &&
    all.every(({ kind }) => kind === "document") &&
    diff.propertyScales === undefined &&
    diff.workspaceSettings === undefined
  );
}

/** Where a changed document's text is read on each side; `undefined` on the side that does not have it. */
export function textPlaces(
  { change, entry }: DocumentChange,
  review: Pick<ProposalReview, "compared" | "head" | "from">,
  proposal: Pick<ProposalDetail, "events">,
  /** The model at the proposal's head, where the target may have renamed the document since. */
  own?: CompanyModel,
): {
  readonly before: { readonly commit: string; readonly key: DocumentKey } | undefined;
  readonly after: { readonly commit: string; readonly key: DocumentKey } | undefined;
} {
  const key = entry.key as DocumentKey;
  // Texts are never merged line by line here (ADR-0049 §5): the proposal's own is what a merge brings. Of a merge made
  // outside the app the proposal does not name the commit; its own text is then the nearest that can be shown.
  const merge = review.compared === "merged" ? mergeCommit(proposal) : undefined;
  const to = merge ?? review.head;
  return {
    before:
      change === "added" || review.from === null
        ? undefined
        : { commit: review.from, key: change === "changed" ? formerKey(entry) : key },
    after:
      change === "removed" || to === undefined
        ? undefined
        : { commit: to, key: merge === undefined ? ownKey(change, entry, own) : key },
  };
}

/** The document's key in the proposal itself: the diff names it as the merge result does. */
function ownKey(
  change: DocumentChange["change"],
  entry: DiffEntry | ChangedElement,
  own: CompanyModel | undefined,
): DocumentKey {
  const key = entry.key as DocumentKey;
  if (own === undefined || Object.hasOwn(own.elements, key) || change !== "changed") return key;
  const field = (entry as ChangedElement).fields.find(({ path }) => path[0] === "content");
  const content = field?.type === "value" ? field.after : undefined;
  const same = elementsOfKind(own, "document").find((document) => document.content === content);
  return content === undefined ? key : (same?.key ?? key);
}

/** The key the document had before the proposal renamed it. */
function formerKey(entry: ChangedElement): DocumentKey {
  const renamed = entry.fields.find(({ path }) => path.length === 1 && path[0] === "key");
  const before = renamed?.type === "value" ? renamed.before : undefined;
  return typeof before === "string" && isElementKey(before, "document")
    ? before
    : (entry.key as DocumentKey);
}

/** Fields the text itself shows, or that name files: no line of their own. */
const TEXT_FIELDS: ReadonlySet<unknown> = new Set(["content", "file"]);

/** Whether there is a text to read: a new, another or a removed one, not only another name, step or address. */
export function changesText(
  change: DocumentChange,
  review: Pick<ProposalReview, "addedElements">,
): boolean {
  return change.change === "removed" || bringsText(change, review);
}

/** Whether a text comes in, which is what the server records an approval for: not a link to another system, not a moved file. */
function bringsText(
  { change, entry }: DocumentChange,
  review: Pick<ProposalReview, "addedElements">,
): boolean {
  if (change === "removed") return false;
  if (change === "changed") {
    return entry.fields.some(
      (field) => field.path[0] === "content" && field.type === "value" && field.after !== undefined,
    );
  }
  const added = review.addedElements?.items.find(({ key }) => key === entry.key);
  return added === undefined || added.fields.some(({ path }) => TEXT_FIELDS.has(path[0]));
}

export function isTextField({ path }: { readonly path: readonly unknown[] }): boolean {
  return TEXT_FIELDS.has(path[0]);
}

/**
 * Whether the viewer may let the proposal in as a KeyUser of the one department whose documents it changes: then
 * „Freigeben“, „Ablehnen“ and „Rückfrage“ show in Key-User mode too, the one exception to „actions in Expert mode only“.
 */
export function approvesAsKeyUser(
  approval: ProposalApproval | undefined,
  viewer: ApprovalViewer,
): boolean {
  return (
    approval?.by === "department" &&
    approval.allowed &&
    showsEditEntries(viewer.audience) &&
    viewer.departments.includes(approval.department)
  );
}

/**
 * How taking the proposal over reads: „Freigeben“ (`approve`) when the server will record that for every document and nothing
 * else changes, else „Übernehmen“ (`merge`), also while the server does not say.
 */
export function mergeWord(
  proposal: Pick<ProposalDetail, "approval">,
  review: Pick<ProposalReview, "diff"> | undefined,
): "approve" | "merge" {
  const { approval } = proposal;
  if (approval?.by === "department" && isApproved(approval, approval.department)) return "approve";
  if (review === undefined || !changesOnlyDocuments(review.diff)) return "merge";
  // Something no model shows changes along: the answer for the present heads knows.
  if (
    approval?.by === "experts" &&
    ["file", "content", "text", "scenario"].includes(approval.reason)
  )
    return "merge";
  return documentChanges(review.diff).every(({ entry }) => isApproved(approval, entry.department))
    ? "approve"
    : "merge";
}

/** Whether the server will record a text of `department` (none: the catalog) as approved when the viewer lets it in. */
function isApproved(
  approval: ProposalApproval | undefined,
  department: OrgKey | undefined,
): boolean {
  const approves = approval?.approves;
  if (approves === undefined) return false;
  return department === undefined ? approves.catalog : approves.departments.includes(department);
}

/** Those of `departments` whose texts will read „Übernommen“; none while the server does not say. */
export function notApproved(
  approval: ProposalApproval | undefined,
  departments: readonly OrgKey[],
): OrgKey[] {
  if (approval?.approves === undefined) return [];
  return departments.filter((department) => !isApproved(approval, department));
}

/** The departments whose texts will read „Übernommen von …“ when the viewer lets the proposal in, sorted. */
export function takenOverFrom(
  proposal: Pick<ProposalDetail, "origin" | "approval">,
  review: Pick<ProposalReview, "diff" | "addedElements"> | undefined,
): OrgKey[] {
  // A text approved in a scenario keeps that approval on its way to `main`, and which ones are is not known here.
  if (review === undefined || proposal.origin === "scenario") return [];
  const departments = documentChanges(review.diff).flatMap((change) => {
    const { department } = change.entry;
    return bringsText(change, review) && department !== undefined ? [department] : [];
  });
  return notApproved(proposal.approval, [...new Set(departments)].sort());
}

/** The line that says who approves an open proposal about documents; `undefined` where nothing is to be said. */
export type ApproverLine =
  | { readonly key: "department"; readonly department: OrgKey }
  | { readonly key: "checking" }
  /** Its department could, but the author is the only KeyUser there: the Experts are asked. */
  | { readonly key: "asksExperts" }
  /** Somebody who may approve it, in Management mode. */
  | { readonly key: "switchMode" }
  | {
      readonly key: "scenario" | "catalog" | "file" | "departments" | "content" | "text";
    };

export function approverLine(
  proposal: Pick<ProposalDetail, "status" | "approval">,
  review: Pick<ProposalReview, "diff"> | undefined,
  viewer: ApprovalViewer,
): ApproverLine | undefined {
  const { approval } = proposal;
  if (proposal.status !== "open" || approval === undefined) return undefined;
  if (approvesAsKeyUser(approval, { ...viewer, audience: "keyuser" })) {
    if (!showsEditEntries(viewer.audience)) return { key: "switchMode" };
  }
  if (approval.by === "department" && approval.asksExperts === true) {
    // Also beside the author's „Freigeben“: it does not wait for them. An Expert reads it at the button.
    return viewer.role != null && hasRole(viewer.role, "expert")
      ? undefined
      : { key: "asksExperts" };
  }
  if (approval.by === "department") {
    return approvesAsKeyUser(approval, viewer)
      ? undefined
      : { key: "department", department: approval.department };
  }
  // Every other proposal is IT's anyway.
  if (review === undefined || documentChanges(review.diff).length === 0) return undefined;
  if (approval.by === "checking") return { key: "checking" };
  // An Expert reads it at the button; a conflict has its own note, and without a target or a change nobody approves.
  if (viewer.role != null && hasRole(viewer.role, "expert")) return undefined;
  switch (approval.reason) {
    case "conflict":
    case "target":
    case "nothing":
      return undefined;
    default:
      return { key: approval.reason };
  }
}
