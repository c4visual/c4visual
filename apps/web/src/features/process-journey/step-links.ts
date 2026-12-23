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
import type { StepLinkValue } from "../process-edit/link-options";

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

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((key) => set.has(key));
}

/**
 * The form's picks as operations: one `linkStep` with only the fields that differ from the step
 * as loaded (lists whole; `null` removes the system, the role or the process), or none while nothing changed.
 * A list holding the same keys in another order is unchanged.
 */
export function stepLinkOperations(
  process: ProcessKey,
  step: string,
  before: StepLinkValue,
  after: StepLinkValue,
): LinkStep[] {
  const fields: Omit<LinkStep, "op" | "process" | "step"> = {
    ...(after.system === before.system ? {} : { system: after.system ?? null }),
    ...(after.manual === before.manual ? {} : { manual: after.manual }),
    ...(sameKeys(after.reads, before.reads) ? {} : { reads: [...after.reads] }),
    ...(sameKeys(after.writes, before.writes) ? {} : { writes: [...after.writes] }),
    ...(sameKeys(after.via, before.via) ? {} : { via: [...after.via] }),
    ...(after.performer === before.performer ? {} : { performer: after.performer ?? null }),
    ...(after.calls === before.calls ? {} : { calls: after.calls ?? null }),
  };
  if (Object.keys(fields).length === 0) return [];
  return [{ op: "linkStep", process, step, ...fields }];
}
