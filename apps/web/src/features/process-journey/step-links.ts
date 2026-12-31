/**
 * The journey's step links for a process without BPMN (docs/design/README.md
 * "Process editor", Entries; the `ProcessEntry` and `EditSections` designs), pure: who gets
 * "Verknüpfung bearbeiten" and what it does (a form in the step details, or for a BPMN task a deep
 * link into the process editor) and the one `linkStep` a form's picks make. The journey links
 * steps only for processes without BPMN; BPMN processes are linked
 * on the process editor page.
 */
import type { Audience, Session } from "@c4visual/api-contract";
import type { LinkStep, Process, ProcessKey } from "@c4visual/model";
import { showsEditEntries } from "../../preferences/audience";
import { type EditSubmitModes, editSubmitModes } from "../edit/submit";
import { type ProcessEditAccess, processEditAccess } from "../process-edit/access";
import {
  linksFrom,
  STEP_LINK_FIELD_NAMES,
  STEP_LINK_FIELDS,
  type StepLinkField,
  type StepLinkValue,
  sameLinkField,
} from "../process-edit/link-options";
import type { StepLinkChange } from "../process-edit/step-link-form";

/**
 * What "Verknüpfung bearbeiten" does in a step's details: `editor`, a link to the process editor
 * with the BPMN task selected; `form`, the step-link form with the footer's submit modes.
 */
export type StepLinkEntry =
  { readonly kind: "editor" } | { readonly kind: "form"; readonly modes: EditSubmitModes };

export interface StepLinkEntryInput {
  readonly session:
    | (Pick<Session, "role" | "departments"> & Partial<Pick<Session, "user">>)
    | undefined;
  readonly ref: string;
  readonly audience: Audience;
  readonly process: Pick<Process, "department" | "provenance" | "bpmnFile">;
  /** The open proposal's author at `ref` (`useProposalAuthor`), for a keyuser on a proposal ref. */
  readonly proposalAuthor?: string | null;
  /**
   * The open proposal at `ref` is an interview proposal (`useProposalAuthor`'s `interview`): a
   * keyuser reads it, reason `interview` (ADR-0017).
   */
  readonly interviewProposal?: boolean;
}

/**
 * What `processEditAccess` allows for the step links of `input.process` at `input.ref`, with the
 * proposal's author and interview flag: the access {@link stepLinkEntry} follows.
 */
export function stepLinkAccess(input: StepLinkEntryInput): ProcessEditAccess {
  return processEditAccess(
    input.session,
    input.ref,
    input.process,
    input.proposalAuthor,
    input.interviewProposal,
  );
}

/**
 * The entry of a step's details, or `undefined` when there is none. As the journey header's
 * "BPMN bearbeiten" (`processEditAccess`): Key-Users of the owning department, Experts and admins,
 * on `main`, `scenario/*` and open proposals, never in Management mode. A process with BPMN links
 * its tasks on the editor page; one without BPMN gets the form with `editSubmitModes` (on a
 * proposal ref an Expert's "Speichern", the author Key-User's "Zum Vorschlag hinzufügen"). A
 * presentation rule: the server decides (invariant 8).
 */
export function stepLinkEntry(input: StepLinkEntryInput): StepLinkEntry | undefined {
  if (!showsEditEntries(input.audience)) return undefined;
  if (!stepLinkAccess(input).writable) return undefined;
  if (input.process.bpmnFile !== undefined) return { kind: "editor" };
  const modes = editSubmitModes(input.session?.role, input.ref);
  return modes === undefined ? undefined : { kind: "form", modes };
}

/** „System“ and „ohne IT“ are one answer: who picks one of them has answered both. */
const PAIR: readonly StepLinkField[] = ["system", "manual"];

/** The fields a person has picked something in, whatever they say now. */
export type TouchedLinks = ReadonlySet<StepLinkField>;

/**
 * A list with what a person added to `before` and took away from it, on the list as it is `now`: what somebody else added stays, what they took away does not come back, and nobody's order
 * is changed.
 */
export function mergedList<T extends string>(
  before: readonly T[],
  after: readonly T[],
  now: readonly T[],
): readonly T[] {
  const added = after.filter((key) => !before.includes(key) && !now.includes(key));
  return [...now.filter((key) => !before.includes(key) || after.includes(key)), ...added];
}

/** What the step links once the picks are on it as it is `now`. */
function mergedLinks(
  before: StepLinkValue,
  after: StepLinkValue,
  now: StepLinkValue,
  touched: TouchedLinks,
): StepLinkValue {
  const isPicked = (field: StepLinkField) =>
    touched.has(field) || (PAIR.includes(field) && PAIR.some((one) => touched.has(one)));
  return linksFrom((field) => {
    const [old, mine, there] = [before[field], after[field], now[field]];
    if (Array.isArray(old) && Array.isArray(mine) && Array.isArray(there))
      return mergedList<string>(old, mine, there);
    return isPicked(field) ? mine : there;
  });
}

/** The answers both have changed, to something else: the ones the save takes back. Lists are merged, so none is. */
export function replacedLinks(
  before: StepLinkValue,
  after: StepLinkValue,
  now: StepLinkValue,
  touched: TouchedLinks,
): StepLinkField[] {
  const merged = mergedLinks(before, after, now, touched);
  const isReplaced = (field: StepLinkField) =>
    STEP_LINK_FIELDS[field] !== "list" &&
    !sameLinkField(field, before, now) &&
    !sameLinkField(field, now, merged);
  const fields = STEP_LINK_FIELD_NAMES.filter(isReplaced);
  // One line for the two.
  return fields.includes("system") ? fields.filter((field) => field !== "manual") : fields;
}

/**
 * The form's picks as operations: one `linkStep` with only the fields that differ from the step
 * as it is `now` (lists whole, `mergedList`; `null` removes the system, the role or the process), or none while nothing changed.
 * A list holding the same keys in another order is unchanged.
 */
export function stepLinkOperations(
  process: ProcessKey,
  step: string,
  before: StepLinkValue,
  after: StepLinkValue,
  now: StepLinkValue = before,
  touched: TouchedLinks = new Set(
    STEP_LINK_FIELD_NAMES.filter((field) => !sameLinkField(field, before, after)),
  ),
): LinkStep[] {
  const merged = mergedLinks(before, after, now, touched);
  const fields = Object.fromEntries(
    STEP_LINK_FIELD_NAMES.filter((field) => !sameLinkField(field, now, merged)).map((field) => {
      const value = merged[field];
      return [field, Array.isArray(value) ? [...value] : (value ?? null)];
    }),
  ) as StepLinkChange;
  if (Object.keys(fields).length === 0) return [];
  return [{ op: "linkStep", process, step, ...fields }];
}
